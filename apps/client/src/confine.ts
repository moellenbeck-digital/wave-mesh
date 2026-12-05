import type { Netmap } from "@wave/proto";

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
 */
export function isWaveRoute(cidr: string): boolean {
  const slash = cidr.lastIndexOf("/");
  const address = cidr.slice(0, slash).toLowerCase();
  const length = cidr.slice(slash + 1);

  if (address.includes(":")) {
    if (length !== "128") return false;
    const groups = expandIpv6(address);
    if (!groups) return false;
    const first = groups[0] ?? 0;
    // Unspecified and loopback, link-local (fe80::/10), multicast (ff00::/8).
    if (groups.slice(0, 7).every((group) => group === 0) && (groups[7] ?? 0) <= 1) return false;
    if ((first & 0xffc0) === 0xfe80) return false;
    return (first & 0xff00) !== 0xff00;
  }

  if (length !== "32") return false;
  const octets = address.split(".").map(Number);
  const first = octets[0] ?? 0;
  // "This network", loopback, link-local, and multicast with everything above.
  if (first === 0 || first === 127 || first >= 224) return false;
  return !(first === 169 && octets[1] === 254);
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
 */
export function confineNetmap(netmap: Netmap): { netmap: Netmap; refused: string[] } {
  const refused: string[] = [];
  const peers: Netmap["peers"] = [];
  for (const peer of netmap.peers) {
    const allowedIps = peer.allowedIps.filter((cidr) => {
      if (isWaveRoute(cidr)) return true;
      refused.push(`${cidr} (${peer.hostname})`);
      return false;
    });
    if (allowedIps.length === peer.allowedIps.length) peers.push(peer);
    else if (allowedIps.length > 0) peers.push({ ...peer, allowedIps });
  }
  return refused.length === 0 ? { netmap, refused } : { netmap: { ...netmap, peers }, refused };
}
