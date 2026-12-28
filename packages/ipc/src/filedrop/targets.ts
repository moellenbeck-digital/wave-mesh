import { profileName, type Status } from "../protocol.ts";
import type { ReceiveContext } from "./receive.ts";

/** A device the person can send a file to. */
export interface SendTarget {
  /** The wave it is in; a device in two waves is listed once per wave. */
  profileId: string;
  waveLabel: string;
  hostname: string;
  dnsName: string;
  /** Where to connect: its wave address. */
  address: string;
  /** What the control server last said; false is a warning, not a bar. */
  online: boolean;
  /** Sender-side hint for ordering only; the receiver decides for itself. */
  sameUser: boolean;
}

/**
 * Who can be chosen. Exactly the peers of this device's netmaps of waves that
 * are up: a device the wave's policy does not let this one see is not in the
 * netmap and so is not here -- "not reachable by the ACL" means it cannot be
 * picked. Peers that front services and nothing else are no one's laptop, but
 * the netmap does not say, so they are listed and fail like any device without
 * a receiver.
 */
export function sendTargets(status: Status | null): SendTarget[] {
  const targets: SendTarget[] = [];
  for (const profile of status?.profiles ?? []) {
    if (profile.state !== "up" || !profile.self) continue;
    const id = profile.id ?? profile.controlUrl;
    for (const peer of profile.peers) {
      if (!peer.ipv4) continue;
      targets.push({
        profileId: id,
        waveLabel: profileName(profile),
        hostname: peer.hostname,
        dnsName: peer.dnsName,
        address: peer.ipv4,
        online: peer.online !== false,
        sameUser: !!profile.self.userId && profile.self.userId === peer.userId,
      });
    }
  }
  return targets.sort((a, b) => Number(b.online) - Number(a.online) || a.hostname.localeCompare(b.hostname));
}

/**
 * The receiver's answer to "who is this connection from?": the tunnel whose
 * wave address it arrived at, and the peer of that tunnel's netmap that owns
 * the address it came from. Both sides are exact matches on addresses the
 * netmap itself lists -- never a name or a claim the sender made.
 */
export function receiveContextFor(
  status: Status | null,
  localAddress: string,
  remoteAddress: string,
): ReceiveContext | null {
  const local = plain(localAddress);
  const remote = plain(remoteAddress);
  for (const profile of status?.profiles ?? []) {
    const self = profile.self;
    if (!self || profile.state !== "up") continue;
    if (local !== self.ipv4 && local !== self.ipv6) continue;
    const owners = profile.peers.filter(
      (peer) => peer.ipv4 === remote || (peer.ipv6 !== "" && peer.ipv6 === remote),
    );
    // Two peers on one address would be a netmap that is wrong; nobody to name.
    if (owners.length !== 1) return null;
    const [peer] = owners;
    return {
      peer: { hostname: peer?.hostname ?? "", ...(peer?.userId ? { userId: peer.userId } : {}) },
      self: self.userId ? { userId: self.userId } : {},
    };
  }
  return null;
}

/** `::ffff:10.0.0.1` is `10.0.0.1`. */
const plain = (address: string): string =>
  address.startsWith("::ffff:") && address.includes(".") ? address.slice(7) : address;

/** The wave addresses to listen on: one per tunnel that is up. */
export function listenAddresses(status: Status | null): string[] {
  return [
    ...new Set(
      (status?.profiles ?? []).flatMap((profile) =>
        profile.state === "up" && profile.self?.ipv4 ? [profile.self.ipv4] : [],
      ),
    ),
  ];
}
