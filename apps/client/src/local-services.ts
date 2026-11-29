import { lookup } from "node:dns";
import { BlockList, connect, createServer, isIP, type Server, type Socket } from "node:net";
import { connect as tlsConnect } from "node:tls";
import type { Netmap } from "@wave/proto";
import { type LocalTarget, parseLocalUrl } from "./expose.ts";

export interface LocalServiceMapping {
  name: string;
  localUrl: string;
}
export interface LocalServiceState {
  name: string;
  localUrl: string;
  url: string | null;
  ipv4: string | null;
  ipv6: string | null;
  state: "listening" | "not-advertised" | "failed" | "tunnel-down";
  detail: string | null;
}

const canonical = (ip: string): string => (ip.startsWith("::ffff:") && ip.includes(".") ? ip.slice(7) : ip);
function contains(address: string, cidrs: string[]): boolean {
  const ip = canonical(address);
  if (!isIP(ip)) return false;
  const family = isIP(ip) === 6 ? "ipv6" : "ipv4";
  const list = new BlockList();
  for (const cidr of cidrs) {
    const [base = "", bits] = cidr.split("/");
    if (isIP(base) !== isIP(ip)) continue;
    try {
      if (bits === undefined) list.addAddress(base, family);
      else list.addSubnet(base, Number(bits), family);
    } catch {
      /* Invalid signed rules fail closed. */
    }
  }
  return list.check(ip, family);
}

/** Only loopback backends in the first private-service contract. */
export function localServiceTarget(url: string): LocalTarget | null {
  const target = parseLocalUrl(url);
  if (!target) return null;
  return target.host === "localhost" || contains(target.host, ["127.0.0.0/8", "::1/128"]) ? target : null;
}

/** Enforce the signed destination/port policy even on hosts without a kernel filter. */
export function localServiceAllowed(
  netmap: Netmap | undefined,
  source: string,
  destination: string,
  port = 80,
): boolean {
  if (!netmap || !isIP(canonical(source))) return false;
  if (contains(source, netmap.self.allowedIps)) return true;
  if (!netmap.peers.some((peer) => contains(source, peer.allowedIps))) return false;
  if (netmap.packetFilter === undefined) return true;
  return netmap.packetFilter.some(
    (rule) =>
      contains(source, rule.src) &&
      contains(destination, rule.dst) &&
      rule.ports.some((range) => range.proto !== "udp" && range.from <= port && range.to >= port),
  );
}

interface Connection {
  client: Socket;
  upstream?: Socket;
  destination: string;
  name: string;
}
interface Listener {
  server: Server;
  address: string;
  name: string;
  target: LocalTarget;
}

/** One HTTP listener per service address, with the tunnel policy checked before connecting locally. */
export class LocalServiceListeners {
  private readonly listeners = new Map<string, Listener>();
  private readonly connections = new Set<Connection>();
  private netmap?: Netmap;
  private mappings: LocalServiceMapping[] = [];
  private queue: Promise<unknown> = Promise.resolve();
  private stopped = false;
  states: LocalServiceState[] = [];

  constructor(
    private readonly log: (message: string) => void = () => {},
    private readonly port = 80,
  ) {}

  private accepts(name: string, source: string, destination: string): boolean {
    const owned = this.netmap?.services?.some(
      (service) =>
        service.name === name &&
        service.viaNodeId === this.netmap?.self.id &&
        [service.ipv4, service.ipv6].includes(destination),
    );
    return !!owned && localServiceAllowed(this.netmap, source, destination, this.port);
  }

  /** Called synchronously before a new netmap changes any interface or routes. */
  policy(netmap: Netmap): void {
    this.netmap = netmap;
    for (const connection of this.connections) {
      const service = netmap.services?.find(
        (s) => s.name === connection.name && s.viaNodeId === netmap.self.id,
      );
      if (
        !service ||
        ![service.ipv4, service.ipv6].includes(connection.destination) ||
        !localServiceAllowed(netmap, connection.client.remoteAddress ?? "", connection.destination, this.port)
      ) {
        connection.client.destroy();
        connection.upstream?.destroy();
      }
    }
  }

  reconcile(mappings: LocalServiceMapping[], netmap: Netmap): Promise<void> {
    this.mappings = mappings.map((entry) => ({ ...entry }));
    this.policy(netmap);
    const run = this.queue.then(() => this.apply());
    this.queue = run.catch(() => {});
    return run;
  }

  private async apply(): Promise<void> {
    if (this.stopped || !this.netmap) return;
    const netmap = this.netmap;
    const wanted = new Map<string, { name: string; address: string; target: LocalTarget }>();
    this.states = this.mappings.map((entry) => {
      const service = netmap.services?.find((s) => s.viaNodeId === netmap.self.id && s.name === entry.name);
      const target = localServiceTarget(entry.localUrl);
      if (service && target)
        for (const address of [service.ipv4, service.ipv6].filter(Boolean))
          wanted.set(address, { name: entry.name, address, target });
      return {
        ...entry,
        url: service?.url ?? null,
        ipv4: service?.ipv4 ?? null,
        ipv6: service?.ipv6 ?? null,
        state: !target ? "failed" : service ? "listening" : "not-advertised",
        detail: !target ? "invalid loopback target" : null,
      };
    });
    for (const [address, listener] of this.listeners) {
      const next = wanted.get(address);
      if (next?.name === listener.name && next.target.url === listener.target.url) continue;
      this.listeners.delete(address);
      for (const connection of this.connections)
        if (connection.destination === address) {
          connection.client.destroy();
          connection.upstream?.destroy();
        }
      await new Promise<void>((resolve) => listener.server.close(() => resolve()));
    }
    for (const [address, target] of wanted) {
      if (this.stopped) return;
      if (this.listeners.has(address)) continue;
      try {
        const listener = await this.bind(target);
        this.listeners.set(address, listener);
      } catch (error) {
        const state = this.states.find((s) => s.name === target.name);
        if (state) {
          state.state = "failed";
          state.detail = error instanceof Error ? error.message : String(error);
        }
      }
    }
  }

  private bind(target: { name: string; address: string; target: LocalTarget }): Promise<Listener> {
    const server = createServer((client) => {
      if (
        this.stopped ||
        this.connections.size >= 128 ||
        !this.accepts(target.name, client.remoteAddress ?? "", target.address)
      )
        return void client.destroy();
      const connection: Connection = { client, name: target.name, destination: target.address };
      this.connections.add(connection);
      client.on("close", () => {
        this.connections.delete(connection);
        connection.upstream?.destroy();
      });
      client.on("error", () => client.destroy());
      client.setTimeout(120_000, () => client.destroy());
      const { host, port, secure } = target.target;
      const options = {
        host,
        port,
        lookup: ((
          name: string,
          query: { all?: boolean },
          callback: (
            error: Error | null,
            address: string | Array<{ address: string; family: number }>,
            family?: number,
          ) => void,
        ) => {
          lookup(name, { all: true }, (error, addresses) => {
            if (error || addresses.some(({ address }) => !contains(address, ["127.0.0.0/8", "::1/128"])))
              return callback(error ?? new Error("target is not loopback"), []);
            const first = addresses[0];
            if (query.all) callback(null, addresses);
            else if (first) callback(null, first.address, first.family);
            else callback(new Error("target has no address"), []);
          });
        }) as typeof lookup,
      };
      const upstream = secure
        ? tlsConnect({ ...options, servername: isIP(host) ? undefined : host })
        : connect(options);
      connection.upstream = upstream;
      upstream.setTimeout(10_000, () => upstream.destroy());
      upstream.once(secure ? "secureConnect" : "connect", () => {
        // Policy may have changed during DNS/TLS establishment.
        if (!this.accepts(target.name, client.remoteAddress ?? "", target.address))
          return void upstream.destroy();
        upstream.setTimeout(120_000, () => upstream.destroy());
        client.pipe(upstream);
        upstream.pipe(client);
      });
      upstream.on("error", (error) => {
        this.log(`local service ${target.name}: ${error.message}`);
        client.destroy();
      });
      upstream.on("close", () => client.destroy());
    });
    return new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen({ host: target.address, port: this.port, ipv6Only: true }, () => {
        server.removeListener("error", reject);
        server.on("error", (error) => this.log(`local service ${target.name}: ${error.message}`));
        resolve({ server, ...target });
      });
    });
  }

  async close(): Promise<void> {
    this.stopped = true;
    await this.queue;
    for (const connection of this.connections) {
      connection.client.destroy();
      connection.upstream?.destroy();
    }
    await Promise.all(
      [...this.listeners.values()].map(
        ({ server }) => new Promise<void>((resolve) => server.close(() => resolve())),
      ),
    );
    this.listeners.clear();
    this.states = [];
  }
}
