import { isIPv4, isIPv6 } from "node:net";
import type { ChainSpec } from "@wave/client/netfilter";

/**
 * The forwarding rules of a wave connector (D11).
 *
 * The connector is the whole cluster's membership in the wave: one node, one
 * tunnel, and every exposed service is an address routed to it. What it does
 * with those packets is the one rule below.
 *
 * **It needs no list of services.** What arrives on `wave0`, is not addressed
 * to this node and asks for a service port is sent to the backend, whatever its
 * destination was -- a rule that keeps working while services come and go,
 * without a reload and without a watcher.
 *
 * **Nothing about the destination is guaranteed on arrival.** Cryptokey routing
 * checks the *source* of an incoming packet against the sender's key, not where
 * it is going: a peer that routes any address into its tunnel gets it here, and
 * a kernel that forwards would pass it on. So forwarding from the tunnel is
 * shut except for the paths to the backend, from the connector's start on and
 * after it stops (the guard, forward.ts).
 *
 * The destination is the internal ingress controller's ClusterIP, and the host
 * header and SNI are left alone: the controller picks the ingress rule and the
 * certificate by name, so the wave name has to be the ingress host. A proxy
 * that rewrote it would have to terminate TLS, and there would be a second
 * place where routing lives.
 */

export interface ConnectorRules {
  /** The tunnel interface packets arrive on. */
  interfaceName: string;
  /** This node's own addresses in the wave, which are *not* forwarded. */
  ownAddresses: string[];
  /** Where the cluster's internal ingress controller listens. */
  backend: { ipv4: string; ipv6?: string };
  /**
   * Ports to forward. Everything else is dropped rather than passed on: a
   * connector is a door to named services, not a route into the cluster.
   */
  ports: number[];
  /** The tunnel MTU, for the clamp. */
  mtu: number;
  /**
   * Interfaces besides `interfaceName` from which nothing is forwarded, in
   * iptables' spelling: a name, or a prefix with `+`.
   */
  guard?: string;
}

export const DEFAULT_PORTS = [80, 443];

/** Every wave interface: what the guard covers unless `WAVE_INTERFACE` names one. */
export const GUARD_ALL = "wave+";

const INTERFACE = /^[\w.-]{1,15}$/;
const PATTERN = /^[\w.-]{1,15}\+?$/;

/** What the guard has to cover: the configured name or prefix, and the tunnel in use if that misses it. */
export function guardedInterfaces(guard: string, iface?: string): string[] {
  if (!PATTERN.test(guard)) throw new Error(`not an interface name: ${JSON.stringify(guard)}`);
  const covered =
    iface === undefined || iface === guard || (guard.endsWith("+") && iface.startsWith(guard.slice(0, -1)));
  return covered ? [guard] : [guard, iface];
}

const nftName = (pattern: string): string => `"${pattern.replace(/\+$/, "*")}"`;

const nftOpening = [
  // Create-then-delete is the idempotent opening: the first line makes the
  // table if it is not there, the second takes it away with whatever it held.
  // A connector that restarts cannot know what it left behind, and two
  // generations of rules in one table forward to two different backends.
  "table inet wave-connector {}",
  "delete table inet wave-connector",
];

/**
 * The table without any way through: what holds from the connector's start until
 * its first ruleset, and again after it stops.
 */
export function nftGuardRuleset(interfaces: string[]): string {
  const lines = [
    ...nftOpening,
    "table inet wave-connector {",
    "  chain forward {",
    "    type filter hook forward priority filter; policy accept;",
    ...interfaces.map((entry) => `    iifname ${nftName(entry)} drop`),
    "  }",
    "}",
  ];
  return `${lines.join("\n")}\n`;
}

const address = (cidr: string): string => cidr.split("/")[0] ?? cidr;

/**
 * The whole ruleset, in one `nft -f -` document.
 *
 * Written as a complete table that is flushed first, so applying it twice is
 * the same as applying it once -- a connector that restarts must not end up
 * with two generations of rules, and it cannot know what it left behind.
 */
export function nftRuleset(rules: ConnectorRules): string {
  const own = rules.ownAddresses.map(address);
  const ownV4 = own.filter((entry) => !entry.includes(":"));
  const ownV6 = own.filter((entry) => entry.includes(":"));
  const ports = rules.ports.length > 0 ? rules.ports : DEFAULT_PORTS;
  const portSet = `{ ${ports.join(", ")} }`;
  const iif = `iifname "${rules.interfaceName}"`;
  const others = rules.guard
    ? guardedInterfaces(rules.guard, rules.interfaceName).filter((entry) => entry !== rules.interfaceName)
    : [];

  const lines = [
    ...nftOpening,
    "table inet wave-connector {",
    "  chain prerouting {",
    "    type nat hook prerouting priority dstnat; policy accept;",
    // Our own address is us: the daemon's resolver and anything else the node
    // itself serves have to keep working.
    ...ownV4.map((entry) => `    ${iif} ip daddr ${entry} return`),
    ...ownV6.map((entry) => `    ${iif} ip6 daddr ${entry} return`),
    `    ${iif} tcp dport ${portSet} dnat ip to ${rules.backend.ipv4}`,
    ...(rules.backend.ipv6
      ? [`    ${iif} tcp dport ${portSet} dnat ip6 to ${rules.backend.ipv6}`]
      : // Without an IPv6 backend the v6 half of a service address has nowhere
        // to go, and saying so beats a timeout.
        [`    ${iif} meta nfproto ipv6 tcp dport ${portSet} reject`]),
    "  }",
    "  chain forward {",
    "    type filter hook forward priority filter; policy accept;",
    // 1280 bytes of tunnel behind a 1500-byte cluster network: without the
    // clamp this is a connection that works until the first large answer.
    `    ${iif} tcp flags syn tcp option maxseg size set ${rules.mtu - 40}`,
    `    oifname "${rules.interfaceName}" tcp flags syn tcp option maxseg size set ${rules.mtu - 40}`,
    // Anything not on a service port is not a service. Dropped here rather
    // than left to the cluster network, where it would be a way in.
    `    ${iif} tcp dport != ${portSet} drop`,
    `    ${iif} meta l4proto != tcp drop`,
    // And what does not go to the backend was not rewritten on the way in: a
    // packet no nat chain saw must not find its own way on.
    `    ${iif} ip daddr != ${rules.backend.ipv4} drop`,
    rules.backend.ipv6
      ? `    ${iif} ip6 daddr != ${rules.backend.ipv6} drop`
      : `    ${iif} meta nfproto ipv6 drop`,
    // Any other tunnel the guard covers keeps its drop.
    ...others.map((entry) => `    iifname != "${rules.interfaceName}" iifname ${nftName(entry)} drop`),
    "  }",
    "  chain postrouting {",
    "    type nat hook postrouting priority srcnat; policy accept;",
    // The cluster has no route back into the wave, so the reply has to come
    // back through us. The price is that the backend sees our pod address and
    // not the caller's -- the PROXY protocol would be the way out of that, and
    // then this stops being plain DNAT (see D11's open questions).
    `    ip daddr ${rules.backend.ipv4} masquerade`,
    ...(rules.backend.ipv6 ? [`    ip6 daddr ${rules.backend.ipv6} masquerade`] : []),
    "  }",
    "}",
  ];
  return `${lines.join("\n")}\n`;
}

/**
 * The same ruleset for a kernel without nftables, as chains of our own in the
 * filter and nat tables (forward.ts writes them).
 *
 * One difference in shape, none in effect: iptables cannot reject from a nat
 * chain, so without an IPv6 backend the v6 service ports are refused in INPUT
 * and FORWARD, which is where such a packet goes when nothing rewrote it. And
 * what passes leaves with RETURN, so the machine's own firewall still has its
 * say -- as it has next to an nft table. The forward chain outlives the
 * connector, holding nothing but its drop.
 */
export const IPTABLES_CHAINS = {
  prerouting: "WAVE-CONN-PRE",
  postrouting: "WAVE-CONN-POST",
  forward: "WAVE-CONN-FWD",
  reject: "WAVE-CONN-REJ",
} as const;

/** What a kernel may lack: the MSS target, and REJECT (a drop refuses too, only slower). */
export interface IptablesFeatures {
  clampMss: boolean;
  reject: boolean;
}

export interface ConnectorTables {
  filter: ChainSpec[];
  nat: ChainSpec[];
}

/**
 * The FORWARD chain: what may pass first, then the drop for the tunnel. With
 * nothing in front of it, it is the guard -- the state before the first ruleset
 * and after the stop.
 */
export function forwardChain(interfaces: string[], allowed: string[] = []): ChainSpec {
  return {
    chain: IPTABLES_CHAINS.forward,
    hooks: [{ from: "FORWARD" }],
    rules: [...allowed, ...interfaces.map((entry) => `-i ${entry} -j DROP`)],
  };
}

export function iptablesTables(
  rules: ConnectorRules,
  fam: "ip" | "ip6",
  features: IptablesFeatures = { clampMss: true, reject: true },
): ConnectorTables {
  const iface = rules.interfaceName;
  if (!INTERFACE.test(iface)) throw new Error(`not an interface name: ${JSON.stringify(iface)}`);
  const isFamily = fam === "ip" ? isIPv4 : isIPv6;
  const own = rules.ownAddresses.map(address).filter((entry) => isFamily(entry));
  const backend = fam === "ip" ? rules.backend.ipv4 : rules.backend.ipv6;
  if (backend !== undefined && backend !== "" && !isFamily(backend)) {
    throw new Error(`the backend ${JSON.stringify(backend)} is not an ${fam} address`);
  }
  const ports = rules.ports.length > 0 ? rules.ports : DEFAULT_PORTS;
  const host = fam === "ip" ? 32 : 128;
  const iif = `-i ${iface}`;
  const toPort = (port: number) => `${iif} -p tcp -m tcp --dport ${port}`;
  const notForUs = own.map((entry) => `${iif} -d ${entry}/${host} -j RETURN`);
  const clamp = (match: string) =>
    `${match} -p tcp -m tcp --tcp-flags SYN,RST SYN -j TCPMSS --set-mss ${rules.mtu - 40}`;

  const forward = forwardChain(guardedInterfaces(rules.guard ?? iface, iface), [
    ...(features.clampMss ? [clamp(iif), clamp(`-o ${iface}`)] : []),
    // Only the way the DNAT leads: a service port to anywhere else stays shut,
    // also while the nat chains are not (or no longer) there.
    ...(backend ? ports.map((port) => `${toPort(port)} -d ${backend}/${host} -j RETURN`) : []),
  ]);
  const reject: ChainSpec = {
    chain: IPTABLES_CHAINS.reject,
    hooks: [{ from: "INPUT" }, { from: "FORWARD" }],
    // Only the v6 half without a backend has anything to refuse.
    rules:
      fam === "ip6" && !backend
        ? [...notForUs, ...ports.map((port) => `${toPort(port)} -j ${features.reject ? "REJECT" : "DROP"}`)]
        : null,
  };
  return {
    filter: [forward, reject],
    nat: [
      {
        chain: IPTABLES_CHAINS.prerouting,
        hooks: [{ from: "PREROUTING" }],
        rules: backend
          ? [...notForUs, ...ports.map((port) => `${toPort(port)} -j DNAT --to-destination ${backend}`)]
          : null,
      },
      {
        chain: IPTABLES_CHAINS.postrouting,
        hooks: [{ from: "POSTROUTING" }],
        rules: backend ? [`-d ${backend}/${host} -j MASQUERADE`] : null,
      },
    ],
  };
}
