import { type Candidate, formatEndpoint, type Netmap, type Peer } from "@wave/proto";
import { canonicalAddress } from "./link.ts";
import type { DesiredPeer, SetDeviceRequest, WgDeviceState } from "./wgctl.ts";

/**
 * No persistent keepalive -- written out as 0, because a set only changes what
 * it names and a running device would keep its old 25.
 *
 * It used to keep NAT state alive on idle paths, and on a phone it did the
 * opposite of what anyone wanted: a packet every 25 seconds from every desktop
 * holds the radio in its high-power state, and the phone's WireGuard answering
 * the handshakes those keepalives drive made the mobile core count the desktop
 * as active and probe it in turn. A quiet path needs nothing kept alive: the
 * first packet after a pause is sprayed to every candidate and the relay,
 * which reaches the peer whatever its NAT has forgotten, and its answer starts
 * the punch from both sides (see ACTIVE_TIMEOUT_MS in @wave/magicsock).
 */
export const KEEPALIVE_SECONDS = 0;

/**
 * M2 uses whatever address a peer published, preferring one learned from STUN
 * because it is the only one routable from outside the peer's LAN. Choosing
 * between several candidates by probing them is M3's job.
 */
function pickEndpoint(peer: Peer): string | undefined {
  const order: Candidate["kind"][] = ["stun", "portmap", "local", "learned"];
  for (const kind of order) {
    const candidate = peer.candidates.find((c) => c.kind === kind);
    if (candidate) return formatEndpoint(candidate);
  }
  return undefined;
}

/**
 * Decides which address WireGuard should send a peer's packets to. With
 * magicsock in place this is always a loopback address, because magicsock does
 * the real routing; without it, the peer's published address is used directly.
 */
export type EndpointResolver = (peer: Peer) => string | undefined;

export const directEndpoint: EndpointResolver = (peer) => pickEndpoint(peer);

/**
 * The peers WireGuard should have. `hybridCapable` is whether the running
 * wireguard-go took `hybrid=` (D17): only then is the line written, and then
 * for every peer -- `false` included, because the server decides per pair and
 * a pair it takes back must not stay hybrid on this end.
 */
export function desiredPeers(
  netmap: Netmap,
  resolve: EndpointResolver = directEndpoint,
  hybridCapable = false,
): DesiredPeer[] {
  return netmap.peers.map((peer) => ({
    publicKey: peer.nodeKey,
    endpoint: resolve(peer),
    allowedIps: peer.allowedIps,
    persistentKeepalive: KEEPALIVE_SECONDS,
    ...(hybridCapable ? { hybrid: peer.hybrid === true } : {}),
  }));
}

/** wireguard-go and the netmap may spell one IPv6 address two ways. */
const addressSet = (addresses: string[]): string => addresses.map(canonicalAddress).sort().join(",");

const sameAllowedIps = (a: string[], b: string[]): boolean =>
  a.length === b.length && addressSet(a) === addressSet(b);

const peerNeedsUpdate = (
  current: WgDeviceState["peers"][number] | undefined,
  desired: DesiredPeer,
): boolean => {
  if (!current) return true;
  if (desired.endpoint && current.endpoint !== desired.endpoint) return true;
  if (current.persistentKeepalive !== desired.persistentKeepalive) return true;
  if (desired.hybrid !== undefined && current.hybrid !== desired.hybrid) return true;
  return !sameAllowedIps(current.allowedIps, desired.allowedIps);
};

/**
 * Computes the difference between what WireGuard currently has and what the
 * netmap says it should have. Always a diff against observed state, never a
 * replay of remembered commands -- that way a restart, a missed update or an
 * externally modified device all converge on the same result.
 */
export function planDeviceUpdate(
  current: WgDeviceState,
  netmap: Netmap,
  local: { privateKey: string; listenPort: number },
  resolve: EndpointResolver = directEndpoint,
  hybridCapable = false,
): SetDeviceRequest {
  const desired = desiredPeers(netmap, resolve, hybridCapable);
  const byKey = new Map(current.peers.map((peer) => [peer.publicKey, peer]));

  const request: SetDeviceRequest = {
    upsert: desired.filter((peer) => peerNeedsUpdate(byKey.get(peer.publicKey), peer)),
    remove: current.peers
      .map((peer) => peer.publicKey)
      .filter((key) => !desired.some((peer) => peer.publicKey === key)),
  };

  if (current.privateKey !== local.privateKey) request.privateKey = local.privateKey;
  if (current.listenPort !== local.listenPort) request.listenPort = local.listenPort;
  return request;
}

/**
 * The part of a netmap that only takes away: peers it no longer names, and
 * addresses a peer it keeps may no longer send from. It grants nothing, so it
 * can be written before the filter, which opens forwarding for this netmap.
 * Null where there is nothing to take.
 */
export function planTakeaway(current: WgDeviceState, netmap: Netmap): SetDeviceRequest | null {
  const wanted = new Map<string, Set<string>>(
    netmap.peers.map((peer) => [peer.nodeKey, new Set(peer.allowedIps.map(canonicalAddress))]),
  );
  const request: SetDeviceRequest = { upsert: [], remove: [] };
  for (const peer of current.peers) {
    const stays = wanted.get(peer.publicKey);
    if (!stays) {
      request.remove.push(peer.publicKey);
      continue;
    }
    const allowedIps = peer.allowedIps.filter((address) => stays.has(canonicalAddress(address)));
    if (allowedIps.length === peer.allowedIps.length) continue;
    const { publicKey, persistentKeepalive } = peer;
    request.upsert.push({ publicKey, allowedIps, persistentKeepalive });
  }
  return request.upsert.length > 0 || request.remove.length > 0 ? request : null;
}

/** Addresses to configure on the tunnel interface. */
export const desiredAddresses = (netmap: Netmap): string[] => netmap.self.addresses;

/** Routes that must point into the tunnel: every address of every peer. */
export const desiredRoutes = (netmap: Netmap): string[] => netmap.peers.flatMap((peer) => peer.allowedIps);
