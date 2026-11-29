#!/usr/bin/env bun
import { detectNetfilter, netfilterMode } from "@wave/client/netfilter";
import { type DnsServer, startDnsServer } from "@wave/dns";
import { DaemonClient, DEFAULT_SOCKET_PATH, type ProfileStatus } from "@wave/ipc";
import { type EgressTable, egressResolver, egressTable, egressZone, startEgress } from "./egress.ts";
import { type Forwarder, forwarderFor } from "./forward.ts";
import { type ConnectorRules, DEFAULT_PORTS, GUARD_ALL, guardedInterfaces, nftRuleset } from "./rules.ts";
import { clusterWarning, runStaticServices, staticServicesFromEnv } from "./static-services.ts";

/**
 * The wave connector: a cluster's one membership in a wave (D11).
 *
 * It runs beside `wave daemon` in the same pod, shuts forwarding from the tunnel
 * at once, waits until the tunnel carries addresses, and installs the forwarding
 * rules. That is all it does -- the
 * addresses come from the netmap, and which of them exist is the operator's
 * business, not this program's -- except where there is no operator and the
 * names are configuration (static-services.ts).
 *
 * Deliberately not a second tunnel: a connector is one node with one identity,
 * and the services are addresses routed to it. Twenty ingresses as twenty nodes
 * would be twenty WireGuard peers in one pod.
 */

export interface ConnectorOptions {
  socketPath: string;
  /** The internal ingress controller, as a ClusterIP. Never a LoadBalancer. */
  backend: { ipv4: string; ipv6?: string };
  ports: number[];
  /** Which wave, when the pod is in more than one. */
  controlUrl?: string;
  /** What the guard covers besides the tunnel in use (`WAVE_INTERFACE`). */
  guard?: string;
  /** The rules as text; nft's own document unless another backend renders them. */
  render?: (rules: ConnectorRules) => string;
  apply: (ruleset: string, rules: ConnectorRules) => Promise<void>;
  log?: (message: string) => void;
  sleep?: (ms: number) => Promise<void>;
  /**
   * From the cluster into the wave, by name (egress.ts). Off unless asked
   * for: a connector that only exposes this cluster's services opens no port.
   */
  egress?: EgressConfig;
}

export interface EgressConfig {
  /** The pod's own address, where all three listen. */
  host: string;
  tlsPort: number;
  httpPort: number;
  dnsPort: number;
  /** The fixed ClusterIP of `wave-egress`: what every name resolves to. */
  address: string;
}

const MTU_FALLBACK = 1280;

/**
 * The node's *own* addresses, or nothing while the tunnel is coming up.
 *
 * Deliberately not `profile.addresses`: that is everything the interface
 * wears, and since D11 it includes one address per service this connector
 * answers for -- the server puts them in `self.addresses` so they land on
 * `wave0`. Treating those as ours is exactly backwards, because they are the
 * ones that have to be forwarded: the ruleset exempts our own addresses and
 * sends the rest to the backend, so every service got a `return` and the
 * cluster answered nothing. Seen on the first real cluster, 21.09.2026.
 */
export function ownAddressesOf(status: ProfileStatus[], controlUrl?: string): string[] {
  const profile = controlUrl
    ? status.find((entry) => entry.controlUrl === controlUrl)
    : (status.find((entry) => entry.state === "up") ?? status[0]);
  if (profile?.state !== "up" || !profile.self) return [];
  return [profile.self.ipv4, profile.self.ipv6].filter((entry) => entry.length > 0);
}

/**
 * Watches the tunnel and keeps the rules in step with it.
 *
 * Reapplied whenever the set of addresses changes, because that set is exactly
 * what the rules exempt: the node's own addresses are the ones *not* forwarded,
 * and every other address on the interface belongs to a service. A wave that is
 * renumbered therefore repairs itself without a restart.
 */
export async function runConnector(options: ConnectorOptions): Promise<void> {
  const log = options.log ?? console.log;
  const sleep = options.sleep ?? ((ms: number) => Bun.sleep(ms));
  let applied = "";
  // Refreshed with every status below; the egress reads it per connection,
  // so a service that appears in the netmap is reachable within seconds.
  let table: EgressTable = new Map();
  let dns: DnsServer | undefined;
  const egress = options.egress;
  if (egress) {
    await startEgress({
      host: egress.host,
      tlsPort: egress.tlsPort,
      httpPort: egress.httpPort,
      backend: options.backend.ipv4,
      table: () => table,
      log,
    });
  }
  // The resolver starts once the zone is known, not before: until then
  // CoreDNS gets a refused port and says SERVFAIL at once, where a resolver
  // without a zone would leave it waiting for its timeout.
  const syncDns = async (profiles: ProfileStatus[]) => {
    const zone = egress && egressZone(profiles, options.controlUrl);
    if (!egress || !zone) return;
    const config = egressResolver(table, zone, egress.address);
    if (dns) dns.update(config);
    else dns = await startDnsServer({ address: egress.host, port: egress.dnsPort, config, log });
  };

  for (;;) {
    const attempt = await DaemonClient.open(options.socketPath);
    if (!attempt.ok) {
      log(`waiting for the wave daemon at ${options.socketPath} (${attempt.reason})`);
      await sleep(2000);
      continue;
    }

    const client = attempt.client;
    try {
      const response = await client.request({ command: "status" });
      if (response.type !== "status") throw new Error("the daemon did not answer with a status");

      table = egressTable(response.status.profiles, options.controlUrl);
      await syncDns(response.status.profiles);
      const addresses = ownAddressesOf(response.status.profiles, options.controlUrl);
      if (addresses.length === 0) {
        log("the tunnel has no addresses yet");
        await sleep(2000);
        continue;
      }

      const rules: ConnectorRules = {
        interfaceName:
          response.status.profiles.find((entry) => entry.state === "up")?.interfaceName ?? "wave0",
        ownAddresses: addresses,
        backend: options.backend,
        ports: options.ports.length > 0 ? options.ports : DEFAULT_PORTS,
        mtu: MTU_FALLBACK,
        guard: options.guard,
      };
      const ruleset = (options.render ?? nftRuleset)(rules);

      // Only on a change: nft is cheap, but a log line every two seconds is
      // how a pod's output stops being worth reading.
      if (ruleset !== applied) {
        await options.apply(ruleset, rules);
        applied = ruleset;
        log(
          `forwarding ${rules.interfaceName} to ${rules.backend.ipv4}, own addresses ${addresses.join(", ")}`,
        );
      }
    } catch (error) {
      log(`connector: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      client.close();
    }
    await sleep(5000);
  }
}

/**
 * WAVE_EGRESS=1 turns the other direction on. It needs the pod's own address
 * (WAVE_POD_IP, from the downward API) because binding everywhere would
 * answer on the wave side as well -- refused rather than guessed. And it
 * needs the fixed ClusterIP of its Service (WAVE_EGRESS_ADDRESS), because
 * that is the answer to every name; a pod cannot look it up reliably, the
 * service environment variables exist only for Services older than the pod.
 */
export function egressFromEnv(env: Record<string, string | undefined>): EgressConfig | undefined {
  if (env.WAVE_EGRESS !== "1" && env.WAVE_EGRESS !== "true") return undefined;
  const host = env.WAVE_POD_IP?.trim();
  if (!host || host === "0.0.0.0" || host === "::") {
    throw new Error("WAVE_EGRESS needs WAVE_POD_IP, the pod's own address (status.podIP), never 0.0.0.0");
  }
  const address = env.WAVE_EGRESS_ADDRESS?.trim() ?? "";
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(address)) {
    throw new Error(
      "WAVE_EGRESS needs WAVE_EGRESS_ADDRESS, the fixed IPv4 ClusterIP of the wave-egress Service",
    );
  }
  return {
    host,
    address,
    tlsPort: Number(env.WAVE_EGRESS_TLS_PORT ?? 8443),
    httpPort: Number(env.WAVE_EGRESS_HTTP_PORT ?? 8080),
    dnsPort: Number(env.WAVE_EGRESS_DNS_PORT ?? 8053),
  };
}

/**
 * What the guard covers: `WAVE_INTERFACE`, or every wave interface. A value that
 * is no interface name is a problem to report -- after shutting the wider set.
 */
export function guardFromEnv(env: Record<string, string | undefined>): { guard: string; problem?: string } {
  const value = env.WAVE_INTERFACE?.trim();
  if (!value) return { guard: GUARD_ALL };
  try {
    guardedInterfaces(value);
    return { guard: value };
  } catch (error) {
    return {
      guard: GUARD_ALL,
      problem: `WAVE_INTERFACE: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

/**
 * The guard, before anything else: until it holds, the kernel passes on whatever
 * a peer routes into the tunnel. Tried again for as long as it takes -- going on
 * without it is not an option, and neither is ending.
 */
export async function guardFirst(
  forwarder: Forwarder,
  log: (message: string) => void = console.log,
  sleep: (ms: number) => Promise<void> = (ms) => Bun.sleep(ms),
): Promise<void> {
  for (;;) {
    try {
      await forwarder.guard();
      return;
    } catch (error) {
      log(
        `connector: the drop for the tunnel is not in place, trying again: ${error instanceof Error ? error.message : error}`,
      );
      await sleep(2000);
    }
  }
}

/**
 * Takes the way through out again on the way down. The drop for the tunnel
 * stays: without a connector nothing is forwarded.
 */
export function clearOnStop(
  forwarder: Forwarder,
  on: (signal: "SIGINT" | "SIGTERM", handler: () => void) => void = (signal, handler) => {
    process.once(signal, handler);
  },
  exit: (code: number) => void = (code) => process.exit(code),
  log: (message: string) => void = console.log,
): void {
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    on(signal, () => {
      forwarder.clear().then(
        () => {
          log("forwarding rules removed, the drop for the tunnel stays");
          exit(0);
        },
        (error) => {
          log(`could not remove the forwarding rules: ${error instanceof Error ? error.message : error}`);
          exit(1);
        },
      );
    });
  }
}

if (import.meta.main) {
  const { guard, problem } = guardFromEnv(process.env);
  let forwarder: Forwarder;
  try {
    const mode = netfilterMode();
    forwarder = forwarderFor(await detectNetfilter(mode), {
      guard,
      redetect: () => detectNetfilter(mode),
    });
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  // `wave-connector guard`: only the drop, and only where there is none, then
  // exit. For whoever has to shut a fresh network namespace before the tunnel
  // exists (deploy/synology starts the daemon behind it).
  if (process.argv[2] === "guard") {
    await guardFirst({ ...forwarder, guard: forwarder.ensureGuard });
    console.log(`forwarding with ${forwarder.name}: the drop for ${guard} is in place`);
    if (problem) console.error(problem);
    process.exit(problem ? 1 : 0);
  }
  clearOnStop(forwarder);
  // Before the configuration is even read: a connector that refuses to start
  // must not leave the way open either.
  await guardFirst(forwarder);
  console.log(`forwarding with ${forwarder.name}, everything else from ${guard} is dropped`);

  const backendV4 = process.env.WAVE_BACKEND_IPV4;
  if (problem || !backendV4) {
    console.error(
      problem ??
        "WAVE_BACKEND_IPV4 is required: where to forward to -- in a cluster, the ClusterIP of the internal ingress controller",
    );
    process.exit(1);
  }
  let services: ReturnType<typeof staticServicesFromEnv>;
  try {
    services = staticServicesFromEnv(process.env);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  const warning = clusterWarning(process.env, services);
  if (warning) console.warn(warning);
  // Beside the loop below, not part of it: the rules do not wait for the
  // control server, and the names do not wait for the tunnel.
  if (services) {
    void runStaticServices({
      services,
      statePath: process.env.WAVE_STATE,
      controlUrl: process.env.WAVE_CONTROL_URL,
    });
  }
  await runConnector({
    socketPath: process.env.WAVE_SOCKET ?? DEFAULT_SOCKET_PATH,
    backend: { ipv4: backendV4, ipv6: process.env.WAVE_BACKEND_IPV6 },
    ports: (process.env.WAVE_BACKEND_PORTS ?? "")
      .split(",")
      .map((port) => Number(port.trim()))
      .filter((port) => Number.isInteger(port) && port > 0),
    controlUrl: process.env.WAVE_CONTROL_URL,
    guard,
    render: forwarder.render,
    apply: forwarder.apply,
    egress: egressFromEnv(process.env),
  });
}
