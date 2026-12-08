import { connect, createServer, type Server, type Socket } from "node:net";
import type { ResolverConfig } from "@wave/dns";
import type { ProfileStatus } from "@wave/ipc";
import { clientHelloProgress, hostFromHttp, normalise, sniFromClientHello } from "@wave/sni";

// What reads the name off the start of a connection lives in @wave/sni, which the
// pier uses as well; these stay importable from here for what already does.
export { hostFromHttp, MAX_SNIFF, type Sniffed, sniFromClientHello } from "@wave/sni";

/**
 * The connector's other direction: from the cluster into the wave.
 *
 * A pod in this cluster calls `https://plausible.wave.example.com`. CoreDNS
 * forwards the wave's suffix to the connector's own resolver, which answers
 * every name in the netmap with the fixed ClusterIP of the `wave-egress`
 * Service, which points here, and every other name with NXDOMAIN. This reads
 * the name the client
 * asked for -- SNI for TLS, the Host header for plain HTTP -- looks it up in
 * the wave's netmap and passes the connection on, byte for byte, to that
 * device or service. TLS is never opened: the pod checks the certificate of
 * the thing it called, and nothing in between sees the request.
 *
 * Three rules hold it in place:
 *
 * - **Only names from the netmap.** Anything else is refused, or this would be
 *   an open proxy into the internet for every pod in the cluster.
 * - **It listens on the pod's own address, never on `0.0.0.0`.** The pod
 *   shares its network with `wave0`; bound everywhere, the proxy would answer
 *   on the connector's wave address too, and every peer in the wave could use
 *   it as a hop to every other.
 * - **The connector's own services go straight to the local ingress.** Traffic
 *   that starts here leaves through OUTPUT, not PREROUTING, so the DNAT that
 *   forwards arriving packets would never see it.
 *
 * Names only, so HTTP and HTTPS only: SMB, SSH or a database carry no name to
 * read. Those would need a port per destination -- a different design.
 */

/** Where a name in the wave leads, as this connector reaches it. */
export interface Destination {
  ipv4: string;
  /** One of this connector's own services: reached through the local ingress. */
  local: boolean;
}

export type EgressTable = Map<string, Destination>;

/**
 * The names this connector may forward to, from the daemon's status: every
 * peer and every service a peer fronts, and the connector's own services.
 * Built from the netmap, so the ACL already decided what is in it -- a device
 * the policy keeps from this connector is not a peer and not a name here.
 */
export function egressTable(status: ProfileStatus[], controlUrl?: string): EgressTable {
  const table: EgressTable = new Map();
  const profile = profileOf(status, controlUrl);
  if (profile?.state !== "up") return table;
  for (const peer of profile.peers) {
    if (peer.dnsName && peer.ipv4) table.set(normalise(peer.dnsName), { ipv4: peer.ipv4, local: false });
    for (const service of peer.services) {
      table.set(normalise(service.dnsName), { ipv4: service.ipv4, local: false });
    }
  }
  for (const service of profile.self?.services ?? []) {
    table.set(normalise(service.dnsName), { ipv4: service.ipv4, local: true });
  }
  return table;
}

function profileOf(status: ProfileStatus[], controlUrl?: string): ProfileStatus | undefined {
  return controlUrl
    ? status.find((entry) => entry.controlUrl === controlUrl)
    : (status.find((entry) => entry.state === "up") ?? status[0]);
}

/**
 * The wave's zone: our own name without our hostname. Read from the netmap
 * like everything else here, so a wave that moves to another domain takes the
 * resolver with it -- only the CoreDNS block has to follow by hand.
 */
export function egressZone(status: ProfileStatus[], controlUrl?: string): string | undefined {
  const self = profileOf(status, controlUrl)?.self;
  if (!self?.dnsName.startsWith(`${self.hostname}.`)) return undefined;
  return normalise(self.dnsName.slice(self.hostname.length + 1)) || undefined;
}

/**
 * What the connector's resolver answers: every name in the table with the one
 * address all of them share -- the Service in front of this pod -- and, being
 * a zone of its own, NXDOMAIN for every other name in it. That is the point of
 * answering here rather than rewriting in CoreDNS: a pod asking for a name the
 * wave does not have learns it from DNS, not from a refused connection.
 *
 * No AAAA: the Service is IPv4, and a known name without one answers empty
 * rather than "no such name", so a client asking both falls back at once.
 */
export function egressResolver(table: EgressTable, zone: string, address: string): ResolverConfig {
  return {
    zone,
    records: [...table.keys()].map((name) => ({ name, ipv4: address })),
    routes: [],
  };
}

/** A fatal TLS alert, unrecognized_name: the client is told why instead of a bare reset. */
const UNRECOGNIZED_NAME = Uint8Array.from([0x15, 0x03, 0x03, 0x00, 0x02, 0x02, 0x70]);

export interface EgressOptions {
  /** The pod's own address. Never 0.0.0.0 -- see the comment at the top. */
  host: string;
  tlsPort: number;
  httpPort: number;
  /** Read for every connection, so the table can change underneath. */
  table: () => EgressTable;
  /** The cluster's internal ingress, for this connector's own services. */
  backend: string;
  /** Where wave destinations listen; only the tests say otherwise. */
  upstreamPorts?: { tls: number; http: number };
  log?: (message: string) => void;
  /**
   * How long a client may take to say which name it wants -- in total, from
   * the first byte, not between bytes: a client sending one byte every few
   * seconds would otherwise hold a slot for hours.
   */
  sniffTimeoutMs?: number;
  /** How long a destination may take to accept the connection. */
  connectTimeoutMs?: number;
  maxConnections?: number;
}

export interface Egress {
  close(): Promise<void>;
  ports: { tls: number; http: number };
}

/** How often a refusal is written down at most, so one looping pod cannot fill the log. */
const REFUSAL_LOG_EVERY_MS = 30_000;
/** A ClientHello or a request head arrives in a handful of segments; hundreds is someone trickling. */
const MAX_CHUNKS = 128;

export async function startEgress(options: EgressOptions): Promise<Egress> {
  const log = options.log ?? console.log;
  const upstream = options.upstreamPorts ?? { tls: 443, http: 80 };
  const sniffTimeout = options.sniffTimeoutMs ?? 10_000;
  const connectTimeout = options.connectTimeoutMs ?? 10_000;
  let open = 0;

  const serve = (kind: "tls" | "http") =>
    createServer((client: Socket) => {
      if (open >= (options.maxConnections ?? 512)) {
        client.destroy();
        return;
      }
      open++;
      client.on("close", () => open--);
      client.on("error", () => client.destroy());
      // The same defences as the pier's (apps/pier/src/proxy.ts), for the same
      // reason: every pod in the cluster can reach this port, and the slots are
      // shared. A deadline, not an idle timer -- it does not start over with
      // every byte.
      const deadline = setTimeout(() => drop(client, "no name within the time allowed"), sniffTimeout);
      client.on("close", () => clearTimeout(deadline));

      const chunks: Buffer[] = [];
      let size = 0;
      let buffered: Buffer = Buffer.alloc(0);
      const onData = (chunk: Buffer) => {
        chunks.push(chunk);
        size += chunk.length;
        if (chunks.length > MAX_CHUNKS) return drop(client, "the first bytes came in too many pieces");
        const head = chunks.length === 1 ? chunk : Buffer.concat(chunks, size);
        let sniffed: ReturnType<typeof sniFromClientHello>;
        if (kind === "tls") {
          // Looked at only once the record headers say the whole ClientHello
          // can be there: parsing on every chunk is quadratic in a client that
          // sends a byte at a time.
          const progress = clientHelloProgress(head);
          if (progress === "more") return;
          sniffed = progress === "none" ? "none" : sniFromClientHello(head);
        } else {
          // A request head has no length to wait for; the piece limit above is
          // what bounds the work here.
          sniffed = hostFromHttp(head);
        }
        if (sniffed === "more") return;
        buffered = head;
        client.off("data", onData);
        client.pause();
        // The name is known; from here the time that counts is the target's.
        clearTimeout(deadline);
        const destination = sniffed === "none" ? undefined : options.table().get(sniffed.name);
        if (!destination) {
          refuse(client, kind, sniffed === "none" ? "no name" : sniffed.name);
          return;
        }
        // The connector's own services are behind the local ingress; every
        // other name is a wave address, reached through wave0.
        const target = destination.local ? options.backend : destination.ipv4;
        const port = kind === "tls" ? upstream.tls : upstream.http;
        const server = connect({ host: target, port }, () => {
          server.setTimeout(0);
          server.write(buffered);
          buffered = Buffer.alloc(0);
          client.pipe(server);
          server.pipe(client);
          client.resume();
        });
        // The deadline above is spent; without one of its own, a destination
        // that never answers would hold the slot for as long as the kernel tries.
        server.setTimeout(connectTimeout, () => server.destroy(new Error("no answer")));
        server.on("error", (error) => {
          log(`egress: ${sniffed === "none" ? "?" : sniffed.name} -> ${target}:${port}: ${error.message}`);
          if (kind === "http" && !client.destroyed) {
            client.end("HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
          } else client.destroy();
        });
        client.on("close", () => server.destroy());
        server.on("close", () => client.destroy());
      };
      client.on("data", onData);
    });

  // One line per window, with a count: a pod retrying a name that is not in the
  // wave does so in a loop, and a line per attempt buries everything else.
  let refused = 0;
  let lastLogged = 0;
  const note = (reason: string) => {
    refused++;
    const now = Date.now();
    if (now - lastLogged < REFUSAL_LOG_EVERY_MS) return;
    log(`egress: refused ${refused} connection${refused === 1 ? "" : "s"} (this one: ${reason})`);
    lastLogged = now;
    refused = 0;
  };

  /** A client that never got as far as naming anything: closed, nothing to answer. */
  function drop(client: Socket, reason: string) {
    note(reason);
    client.destroy();
  }

  function refuse(client: Socket, kind: "tls" | "http", name: string) {
    // Said in the log: a pod calling a name that is not in the wave is either
    // a typo or a policy keeping it out, and both are worth seeing.
    note(`${name} is not a name in this wave`);
    if (kind === "tls") client.end(UNRECOGNIZED_NAME);
    else {
      const body = `${name} is not a name in this wave\n`;
      client.end(
        `HTTP/1.1 421 Misdirected Request\r\nContent-Type: text/plain\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n${body}`,
      );
    }
  }

  const listen = (server: Server, port: number) =>
    new Promise<number>((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, options.host, () => {
        const address = server.address();
        resolve(typeof address === "object" && address ? address.port : port);
      });
    });

  const tls = serve("tls");
  const http = serve("http");
  const ports = { tls: await listen(tls, options.tlsPort), http: await listen(http, options.httpPort) };
  log(`egress: listening on ${options.host}:${ports.tls} (TLS) and :${ports.http} (HTTP)`);
  return {
    ports,
    close: () =>
      Promise.all([
        new Promise<void>((resolve) => tls.close(() => resolve())),
        new Promise<void>((resolve) => http.close(() => resolve())),
      ]).then(() => {}),
  };
}
