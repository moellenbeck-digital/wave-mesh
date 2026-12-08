import { networkInterfaces } from "node:os";
import { isWithinZone, normalizeName } from "@wave/dns";
import type { Netmap } from "@wave/proto";

/** A network this machine sits on directly: what a LAN looks like from here. */
export interface LocalNetwork {
  /** Its base address, as the system prints it. */
  address: string;
  prefix: number;
}

/**
 * Interfaces that are tunnels themselves -- ours and other VPNs'. Their
 * addresses are not a LAN somebody could be lured away from, and our own
 * interface carries exactly the addresses a netmap is about to name.
 */
const TUNNEL_INTERFACE = /^(wave|utun|tun|tap|wg|tailscale|zt|ipsec|ppp)/i;

/**
 * The networks this machine is attached to, tunnels left out.
 *
 * Only real networks: a /32 or /128 is one address, not a network, and a mask
 * wider than /16 (IPv6: /48) is left out on purpose. A wave is a /16 out of
 * 10.64.0.0/10, and somebody whose office is one flat 10.0.0.0/8 would
 * otherwise lose every peer; the price is that such a network is not protected
 * by {@link isWaveRoute}.
 */
export function localNetworks(interfaces = networkInterfaces()): LocalNetwork[] {
  const networks: LocalNetwork[] = [];
  for (const [name, entries] of Object.entries(interfaces)) {
    if (TUNNEL_INTERFACE.test(name)) continue;
    for (const entry of entries ?? []) {
      if (entry.internal || !entry.cidr) continue;
      const prefix = Number(entry.cidr.slice(entry.cidr.lastIndexOf("/") + 1));
      const v6 = entry.family === "IPv6";
      if (!Number.isInteger(prefix)) continue;
      if (v6 ? prefix < 48 || prefix >= 128 : prefix < 16 || prefix >= 32) continue;
      networks.push({ address: entry.address.replace(/%.*$/, ""), prefix });
    }
  }
  return networks;
}

/** An address as bits, most significant first: 32 for IPv4, 128 for IPv6. */
function addressBits(address: string): bigint | null {
  if (address.includes(":")) {
    const groups = expandIpv6(address.toLowerCase());
    return groups ? groups.reduce((bits, group) => (bits << 16n) | BigInt(group), 0n) : null;
  }
  const octets = address.split(".").map(Number);
  if (octets.length !== 4 || octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255))
    return null;
  return octets.reduce((bits, octet) => (bits << 8n) | BigInt(octet), 0n);
}

function isWithin(address: string, network: LocalNetwork): boolean {
  const v6 = address.includes(":");
  if (v6 !== network.address.includes(":")) return false;
  const a = addressBits(address);
  const b = addressBits(network.address);
  if (a === null || b === null) return false;
  const shift = BigInt((v6 ? 128 : 32) - network.prefix);
  return a >> shift === b >> shift;
}

/**
 * Whether an entry of a peer's `allowedIps` may become a route on this device.
 *
 * A wave is made of single addresses: every device has one per family, and so
 * has every service. That is all the control server ever puts into a netmap,
 * and it is all this device takes from one. Anything wider is not a wave
 * address but a claim on somebody else's network -- `0.0.0.0/0` sends every
 * packet of this machine to a peer, `192.168.0.0/16` the whole office -- and
 * a signature does not make it less of one: the server that signs is exactly
 * what must not be able to do that. Addresses that are never a host elsewhere
 * are refused for the same reason: a route for loopback or link-local has no
 * honest use.
 *
 * A single address can be a claim as well. `1.1.1.1/32` takes this machine's
 * DNS to a peer the server names, `192.168.1.1/32` its router. So an address
 * has to be private space (a wave is numbered out of it, D5) and must not sit
 * in a network this machine is attached to (`lan`): a host route there is more
 * specific than the LAN's own and would win.
 */
export function isWaveRoute(cidr: string, lan: LocalNetwork[] = []): boolean {
  const slash = cidr.lastIndexOf("/");
  const address = cidr.slice(0, slash).toLowerCase();
  const length = cidr.slice(slash + 1);

  if (address.includes(":")) {
    if (length !== "128") return false;
    const groups = expandIpv6(address);
    if (!groups) return false;
    // Unique local (fc00::/7) and nothing else: that leaves out unspecified,
    // loopback, link-local, multicast and every address of the internet.
    if (((groups[0] ?? 0) & 0xfe00) !== 0xfc00) return false;
    return !lan.some((network) => isWithin(address, network));
  }

  if (length !== "32") return false;
  const octets = address.split(".").map(Number);
  if (octets.length !== 4 || octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255))
    return false;
  const [first = 0, second = 0] = octets;
  // RFC 1918 and the shared space of RFC 6598 -- waves numbered before
  // 14.09.2026 live in the latter.
  const privateSpace =
    first === 10 ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168) ||
    (first === 100 && second >= 64 && second <= 127);
  if (!privateSpace) return false;
  return !lan.some((network) => isWithin(address, network));
}

/** The eight groups of an IPv6 address, or null where it is not one. */
function expandIpv6(address: string): number[] | null {
  const halves = address.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves[1] ? halves[1].split(":") : [];
  const gap = halves.length === 2 ? 8 - head.length - tail.length : 0;
  if (gap < 0 || head.length + gap + tail.length !== 8) return null;
  const groups = [...head, ...Array<string>(gap).fill("0"), ...tail].map((group) =>
    Number.parseInt(group, 16),
  );
  return groups.some((group) => Number.isNaN(group) || group > 0xffff) ? null : groups;
}

/**
 * A netmap with nothing in it but wave addresses, and what was taken out.
 *
 * Done once, before anything reads the netmap: WireGuard's allowed addresses,
 * the routing table and the packet filter are all written from
 * `peers[].allowedIps`, and each would otherwise need the same check. A peer
 * left with no address is left out altogether -- it could neither be reached
 * nor send.
 *
 * This device's own addresses pass the same test: they go to the interface as
 * they come, and `128.0.0.1/1` there is half the internet as a connected route.
 *
 * And a delegated DNS suffix has to lie inside the wave's zone. The netmap can
 * hand a suffix to a nameserver of the server's choosing; outside the zone that
 * is `com` going to whoever signs netmaps. No server of ours sends one today.
 */
export function confineNetmap(
  netmap: Netmap,
  lan: LocalNetwork[] = localNetworks(),
): { netmap: Netmap; refused: string[] } {
  const refused: string[] = [];
  const peers: Netmap["peers"] = [];
  for (const peer of netmap.peers) {
    const allowedIps = peer.allowedIps.filter((cidr) => {
      if (isWaveRoute(cidr, lan)) return true;
      refused.push(`${cidr} (${peer.hostname})`);
      return false;
    });
    if (allowedIps.length === peer.allowedIps.length) peers.push(peer);
    else if (allowedIps.length > 0) peers.push({ ...peer, allowedIps });
  }
  const addresses = netmap.self.addresses.filter((cidr) => {
    if (isWaveRoute(cidr, lan)) return true;
    refused.push(`${cidr} (own address)`);
    return false;
  });
  const routes = netmap.dns.routes.filter((route) => {
    const suffix = normalizeName(route.suffix);
    if (isWithinZone(suffix, netmap.dns.suffix)) return true;
    refused.push(`${route.suffix} (delegated DNS suffix)`);
    return false;
  });
  if (refused.length === 0) return { netmap, refused };
  return {
    netmap: { ...netmap, self: { ...netmap.self, addresses }, peers, dns: { ...netmap.dns, routes } },
    refused,
  };
}

/**
 * Whether the resolver may answer `name` with these addresses.
 *
 * The answer has to be an address of the netmap -- this device's or a peer's,
 * which is where every device, service and pier name of a wave points. A
 * record is otherwise a way to send `nas.wave.example.com` to any host at all.
 * And the name has to be the wave's: under its zone, or, for a name put out
 * through a pier, exactly one label under the pier zone the netmap names (the
 * shared pier's zone is the server's, not the wave's; D12a). A peer from
 * another wave -- the shared pier itself -- has a name in neither and gets no
 * record.
 */
export function waveRecords(netmap: Netmap): { name: string; ipv4: string; ipv6: string }[] {
  const known = new Set(
    [...netmap.self.addresses, ...netmap.peers.flatMap((peer) => peer.allowedIps)].map((cidr) =>
      canonical(cidr.slice(0, cidr.lastIndexOf("/"))),
    ),
  );
  const zone = netmap.dns.suffix;
  const pierZone = netmap.pier?.zone ? normalizeName(netmap.pier.zone) : undefined;
  const underPier = (name: string): boolean => {
    if (!pierZone?.includes(".")) return false;
    const normal = normalizeName(name);
    if (!normal.endsWith(`.${pierZone}`)) return false;
    return !normal.slice(0, -pierZone.length - 1).includes(".");
  };
  const records: { name: string; ipv4: string; ipv6: string }[] = [];
  const take = (entry: { dnsName: string; ipv4: string; ipv6: string }, pier: boolean) => {
    if (!isWithinZone(normalizeName(entry.dnsName), zone) && !(pier && underPier(entry.dnsName))) return;
    if (!known.has(canonical(entry.ipv4)) || !known.has(canonical(entry.ipv6))) return;
    records.push({ name: entry.dnsName, ipv4: entry.ipv4, ipv6: entry.ipv6 });
  };
  for (const entry of [netmap.self, ...netmap.peers, ...(netmap.services ?? [])]) take(entry, false);
  for (const entry of netmap.piers ?? []) take(entry, true);
  return records;
}

/** One spelling per address, so `fd7a:1:0::2` and `fd7a:1::2` compare equal. */
function canonical(address: string): string {
  const bits = addressBits(address);
  return bits === null ? address.toLowerCase() : `${address.includes(":") ? 6 : 4}:${bits.toString(16)}`;
}
