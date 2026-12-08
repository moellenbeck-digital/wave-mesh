import { describe, expect, test } from "bun:test";
import { generateKeyPair } from "@wave/crypto";
import { Netmap, Peer } from "@wave/proto";
import { confineNetmap, isWaveRoute, localNetworks, waveRecords } from "../src/confine.ts";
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
    // Single addresses of the internet: a resolver, a bank.
    ["1.1.1.1/32", false],
    ["172.32.0.1/32", false],
    ["2606:4700:4700::1111/128", false],
    ["10.0.0.256/32", false],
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

describe("what a malicious control server cannot take", () => {
  const lan = [
    { address: "192.168.178.28", prefix: 24 },
    { address: "fd97:8229:5039::1", prefix: 64 },
  ];

  test("a host route into the network this machine sits on is refused", () => {
    // More specific than the LAN's own route, it would win: the router's
    // address, sent to a peer the server names.
    expect(isWaveRoute("192.168.178.1/32", lan)).toBe(false);
    expect(isWaveRoute("fd97:8229:5039::53/128", lan)).toBe(false);
    expect(isWaveRoute("192.168.179.1/32", lan)).toBe(true);
    expect(isWaveRoute("10.64.0.2/32", lan)).toBe(true);
  });

  test("tunnels, single addresses and very wide networks are not a LAN", () => {
    const nets = localNetworks({
      wave0: [{ address: "10.64.0.1", cidr: "10.64.0.1/32", family: "IPv4", internal: false }],
      utun4: [{ address: "10.65.0.1", cidr: "10.65.0.1/24", family: "IPv4", internal: false }],
      lo: [{ address: "127.0.0.1", cidr: "127.0.0.1/8", family: "IPv4", internal: true }],
      eth0: [
        { address: "192.168.1.7", cidr: "192.168.1.7/24", family: "IPv4", internal: false },
        { address: "fe80::1", cidr: "fe80::1/64", family: "IPv6", internal: false },
      ],
      // One flat /8: a wave lives inside it, and refusing would cost every peer.
      eth1: [{ address: "10.1.2.3", cidr: "10.1.2.3/8", family: "IPv4", internal: false }],
    } as unknown as ReturnType<typeof import("node:os").networkInterfaces>);
    expect(nets).toEqual([
      { address: "192.168.1.7", prefix: 24 },
      { address: "fe80::1", prefix: 64 },
    ]);
  });

  test("own addresses pass the same test as a peer's", () => {
    const given = netmap([peer()]);
    const wide = {
      ...given,
      self: { ...given.self, addresses: ["100.64.0.1/32", "128.0.0.1/1", "1.2.3.4/32"] },
    };
    const { netmap: confined, refused } = confineNetmap(wide, []);
    expect(confined.self.addresses).toEqual(["100.64.0.1/32"]);
    expect(refused).toEqual(["128.0.0.1/1 (own address)", "1.2.3.4/32 (own address)"]);
  });

  test("a delegated suffix outside the wave's zone is refused", () => {
    const given = netmap([peer()]);
    const routed = {
      ...given,
      dns: {
        ...given.dns,
        routes: [
          { suffix: "com", nameservers: ["100.64.0.2"] },
          { suffix: "corp.robin.wave.internal", nameservers: ["100.64.0.2"] },
        ],
      },
    };
    const { netmap: confined, refused } = confineNetmap(routed, []);
    expect(confined.dns.routes.map((route) => route.suffix)).toEqual(["corp.robin.wave.internal"]);
    expect(refused).toEqual(["com (delegated DNS suffix)"]);
  });

  test("the resolver answers wave names with wave addresses, and nothing else", () => {
    const given = netmap([
      peer(),
      // A name that is not the wave's, and one that points out of the wave.
      peer({
        id: "n_2",
        dnsName: "login.example.org",
        ipv4: "100.64.0.3",
        allowedIps: ["100.64.0.3/32", "fd7a:1:2::2/128"],
      }),
      peer({
        id: "n_3",
        dnsName: "nas.robin.wave.internal",
        ipv4: "100.64.0.9",
        allowedIps: ["100.64.0.4/32", "fd7a:1:2::2/128"],
      }),
    ]);
    const withPier = {
      ...given,
      self: { ...given.self, dnsName: "laptop.robin.wave.internal", ipv6: "fd7a:1:2::1" },
      pier: { nodeId: "n_9", zone: "brave-teal-otter.wavepier.net" },
      piers: [
        {
          name: "app",
          dnsName: "app.brave-teal-otter.wavepier.net",
          ipv4: "100.64.0.2",
          ipv6: "fd7a:1:2:0::2",
          port: 443,
        },
        { name: "x", dnsName: "login.bank.example", ipv4: "100.64.0.2", ipv6: "fd7a:1:2::2", port: 443 },
        {
          name: "y",
          dnsName: "a.b.brave-teal-otter.wavepier.net",
          ipv4: "100.64.0.2",
          ipv6: "fd7a:1:2::2",
          port: 443,
        },
      ],
    } as unknown as Netmap;
    expect(waveRecords(withPier).map((record) => record.name)).toEqual([
      "laptop.robin.wave.internal",
      "phone.robin.wave.internal",
      "app.brave-teal-otter.wavepier.net",
    ]);
  });
});
