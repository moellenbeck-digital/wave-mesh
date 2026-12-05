import { describe, expect, test } from "bun:test";
import { generateKeyPair } from "@wave/crypto";
import { Netmap, Peer } from "@wave/proto";
import { confineNetmap, isWaveRoute } from "../src/confine.ts";
import { desiredRoutes } from "../src/reconcile.ts";

/** Fixtures go through the real schemas, so they cannot drift from the wire format. */
const peer = (over: Record<string, unknown> = {}): Peer =>
  Peer.parse({
    id: "n_1",
    nodeKey: generateKeyPair("x25519").publicKey,
    discoKey: generateKeyPair("x25519").publicKey,
    hostname: "phone",
    dnsName: "phone.robin.wave.internal",
    ipv4: "100.64.0.2",
    ipv6: "fd7a:1:2::2",
    allowedIps: ["100.64.0.2/32", "fd7a:1:2::2/128"],
    candidates: [],
    online: true,
    keyExpiresAt: null,
    ...over,
  });

const netmap = (peers: Peer[]): Netmap =>
  Netmap.parse({
    version: 1,
    waveId: "w_1",
    self: { ...peer({ id: "n_0", ipv4: "100.64.0.1" }), addresses: ["100.64.0.1/32", "fd7a:1:2::1/128"] },
    peers,
    dns: { suffix: "robin.wave.internal", routes: [] },
    relays: [],
    issuedAt: new Date().toISOString(),
  });

describe("what a netmap may route into the tunnel", () => {
  test.each([
    ["10.77.0.2/32", true],
    ["100.64.3.9/32", true],
    ["fd7a:1:2::2/128", true],
    ["fd7a:1:2:0:0:0:0:2/128", true],
    // Everything this machine sends, and whole networks that are not the wave's.
    ["0.0.0.0/0", false],
    ["::/0", false],
    ["192.168.0.0/16", false],
    ["10.77.0.0/24", false],
    ["fd7a:1:2::/64", false],
    // Single addresses that are never a host somewhere else.
    ["0.0.0.0/32", false],
    ["127.0.0.1/32", false],
    ["169.254.169.254/32", false],
    ["224.0.0.251/32", false],
    ["255.255.255.255/32", false],
    ["::/128", false],
    ["::1/128", false],
    ["fe80::1/128", false],
    ["FF02::1/128", false],
  ])("%s -> %p", (cidr, expected) => {
    expect(isWaveRoute(cidr)).toBe(expected);
  });

  test("a netmap of single addresses passes through untouched", () => {
    const given = netmap([peer(), peer({ id: "n_2", allowedIps: ["100.64.0.3/32"] })]);
    const { netmap: confined, refused } = confineNetmap(given);

    expect(confined).toBe(given);
    expect(refused).toEqual([]);
  });

  test("a default route in a peer's addresses never reaches the routing table", () => {
    // What a control server that turned on its wave would send: signed, and
    // still not a wave address.
    const given = netmap([
      peer({ allowedIps: ["100.64.0.2/32", "0.0.0.0/0", "::/0"] }),
      peer({ id: "n_2", hostname: "greedy", allowedIps: ["192.168.0.0/16"] }),
    ]);
    const { netmap: confined, refused } = confineNetmap(given);

    expect(desiredRoutes(confined)).toEqual(["100.64.0.2/32"]);
    // A peer with nothing left can neither be reached nor send: it is no peer.
    expect(confined.peers.map((p) => p.hostname)).toEqual(["phone"]);
    expect(refused).toEqual(["0.0.0.0/0 (phone)", "::/0 (phone)", "192.168.0.0/16 (greedy)"]);
    // The one handed in is still whole.
    expect(given.peers).toHaveLength(2);
  });
});
