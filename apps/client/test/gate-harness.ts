import { expect } from "bun:test";
import type { FilterRule, Netmap } from "@wave/proto";
import { Tunnel } from "../src/engine.ts";
import type { FilterResult, LinkBackend } from "../src/link.ts";
import type { Profile } from "../src/state.ts";
import type { SetDeviceRequest } from "../src/wgctl.ts";

/** The engine's side of failing closed: a Tunnel on stand-ins, and what they were asked. */

export const rules = (port: number): FilterRule[] => [
  { src: ["10.64.0.2/32"], dst: ["10.64.0.1/32"], ports: [{ proto: "tcp", from: port, to: port }] },
];

export const peerWith = (nodeKey: string) => ({
  id: nodeKey,
  nodeKey,
  discoKey: "d",
  candidates: [],
  hostname: "laptop",
  dnsName: "laptop.w.internal",
  ipv4: "10.64.0.2",
  ipv6: "fd7a::2",
  allowedIps: ["10.64.0.2/32"],
});

export const netmapWith = (
  packetFilter: FilterRule[] | undefined,
  version = 1,
  peerKeys: string[] = ["peer-key"],
): Netmap =>
  ({
    version,
    self: {
      ipv4: "10.64.0.1",
      ipv6: "fd7a::1",
      dnsName: "nas.w.internal",
      addresses: ["10.64.0.1/32"],
      candidates: [],
    },
    peers: peerKeys.map(peerWith),
    relays: [],
    dns: { suffix: "w.internal", routes: [] },
    packetFilter,
  }) as unknown as Netmap;

export function harness(
  answers: () => FilterResult | Promise<FilterResult>,
  retryMs = 5,
  setPeers: () => Promise<void> = async () => {},
  options: {
    hold?: () => string | null | Promise<string | null>;
    read?: () => void | Promise<void>;
    stopWaitMs?: number;
    peerWriteMs?: number;
    /** How long a stop stays at it, and how soon it tries again; short here. */
    stopDeadlineMs?: number;
    stopRetryMs?: number;
    write?: () => void | Promise<void>;
    /** Awaited before the link answers; a call that hangs here is one still under way. */
    setUp?: () => void | Promise<void>;
    addresses?: () => void | Promise<void>;
    routes?: () => void | Promise<void>;
    configureDns?: () => void | Promise<void>;
    /** Whether the tunnel looks after name resolution; off unless asked. */
    dns?: boolean;
    /** How often the tunnel looks whether its gate is still open; never unless given. */
    gateCheckMs?: number;
    /** Instead of the link of this harness, whose gate and events then stay empty. */
    link?: LinkBackend;
  } = {},
) {
  const events: string[] = [];
  const logged: string[] = [];
  const peers = new Set<string>();
  /** What the link was asked for besides the gate and the filter. */
  const linked: string[] = [];
  /** The interfaces the link was told to remove. */
  const removed: string[] = [];
  /** What the link has done to the gate last: a filter that holds opens it, a hold or a refusal shuts it. */
  const gate = { open: false, opened: 0 };
  const fake = {
    syncFilter: async (_iface: string, wanted: FilterRule[] | null, how?: { keepShut?: boolean }) => {
      const answer = await answers();
      const kept = how?.keepShut ? " kept shut" : "";
      events.push(`filter ${wanted?.[0]?.ports[0]?.from ?? "none"} ${answer.enforced}${kept}`);
      // Written with the gate left as it is, a filter that holds opens nothing.
      if (!(how?.keepShut && answer.enforced)) gate.open = answer.enforced;
      if (gate.open && !how?.keepShut) gate.opened++;
      return answer;
    },
    holdForwarding: async () => {
      events.push("hold");
      const problem = (await options.hold?.()) ?? null;
      if (!problem) gate.open = false;
      return problem;
    },
    forwardingHeld: async () => !gate.open,
    setUp: async () => {
      await options.setUp?.();
      linked.push("up");
    },
    syncAddresses: async () => {
      await options.addresses?.();
      linked.push("addresses");
      return { added: [], removed: [] };
    },
    syncRoutes: async () => {
      await options.routes?.();
      linked.push("routes");
      return { added: [], removed: [] };
    },
    resolverEndpoint: () => ({ address: "127.0.0.1", port: 0 }),
    configureDns: async () => {
      await options.configureDns?.();
      linked.push("dns");
      return { routed: true, searched: true };
    },
    revertDns: async () => void linked.push("revert dns"),
    remove: async (name: string) => void removed.push(name),
  } as unknown as LinkBackend;
  const link = options.link ?? fake;
  const wg = {
    getDevice: async () => {
      await options.read?.();
      return {
        privateKey: "key",
        listenPort: 1,
        peers: [...peers].map((publicKey) => ({
          publicKey,
          allowedIps: ["10.64.0.2/32"],
          persistentKeepalive: 0,
          lastHandshakeSeconds: 0,
        })),
      };
    },
    setDevice: async (update: SetDeviceRequest) => {
      await options.write?.();
      for (const peer of update.upsert) peers.add(peer.publicKey);
      for (const key of update.remove) peers.delete(key);
      events.push(`peers ${peers.size}`);
    },
  };
  const magic = {
    setPeers,
    setStunServers: () => {},
    setRelay: () => {},
    enableProbing: () => {},
    endpointForWireguard: () => undefined,
    status: () => [],
    close: async () => {},
  };
  /** Another tunnel for the same interface, as `down` and `up` make one. */
  const make = () =>
    new Tunnel(
      { interfaceName: "wave0", nodeKey: { privateKey: "key" }, localServices: [] } as unknown as Profile,
      wg as never,
      magic as never,
      1,
      1280,
      (message) => void logged.push(message),
      [],
      undefined,
      "wave0",
      link,
      options.dns ?? false,
      retryMs,
      options.stopWaitMs,
      options.peerWriteMs,
      options.stopDeadlineMs ?? 60,
      options.stopRetryMs ?? 5,
      options.gateCheckMs ?? 0,
    );
  return { tunnel: make(), make, link, events, logged, linked, removed, peers, gate };
}

export const until = async (condition: () => boolean) => {
  for (let i = 0; i < 200 && !condition(); i++) await Bun.sleep(5);
  expect(condition()).toBe(true);
};

/** Something that waits until it is let go. */
export function latch() {
  let release = () => {};
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { waiting, release };
}
