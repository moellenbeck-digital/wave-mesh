import { describe, expect, test } from "bun:test";
import { ClientMessage, MAX_CANDIDATES, ServerMessage, ServiceSyncResponse } from "./control.ts";
import { DISCO_MAGIC, isDiscoPacket } from "./disco.ts";
import { NodeKey, PublicKey32 } from "./keys.ts";
import { formatEndpoint, parseEndpoint } from "./net.ts";
import { DnsConfig, Netmap } from "./netmap.ts";

const key = (c: string) => c.repeat(43) + "=";

const peer = {
  id: "n_1",
  nodeKey: key("A"),
  discoKey: key("B"),
  hostname: "laptop",
  dnsName: "laptop.wave.example.com",
  ipv4: "100.64.0.2",
  ipv6: "fd7a:1::2",
  allowedIps: ["100.64.0.2/32", "fd7a:1::2/128"],
  candidates: [{ kind: "stun", ip: "203.0.113.7", port: 41641 }],
  online: true,
  keyExpiresAt: "2026-12-01T00:00:00.000Z",
};

const netmap = {
  version: 1,
  waveId: "w_1",
  self: { ...peer, id: "n_0", ipv4: "100.64.0.1", ipv6: "fd7a:1::1", addresses: ["100.64.0.1/32"] },
  peers: [peer],
  dns: { suffix: "wave.example.com", routes: [] },
  relays: [{ id: "r_fsn", region: "fsn", url: "https://relay.example.com" }],
  issuedAt: "2026-09-13T12:00:00.000Z",
};

describe("keys", () => {
  test("accepts a base64-encoded 32-byte key", () => {
    expect(PublicKey32.parse(key("A"))).toBe(key("A"));
  });

  test("rejects keys of the wrong length", () => {
    expect(NodeKey.safeParse("too-short").success).toBe(false);
    expect(NodeKey.safeParse(key("A").slice(0, -1)).success).toBe(false);
  });
});

describe("endpoints", () => {
  test("round-trips IPv4", () => {
    const e = { ip: "203.0.113.7", port: 41641 };
    expect(parseEndpoint(formatEndpoint(e))).toEqual(e);
  });

  test("round-trips IPv6 with brackets", () => {
    const e = { ip: "fd7a:1::2", port: 41641 };
    expect(formatEndpoint(e)).toBe("[fd7a:1::2]:41641");
    expect(parseEndpoint("[fd7a:1::2]:41641")).toEqual(e);
  });

  test("rejects junk instead of throwing", () => {
    expect(parseEndpoint("not-an-endpoint")).toBeNull();
    expect(parseEndpoint("203.0.113.7:99999")).toBeNull();
  });
});

describe("netmap", () => {
  test("parses a complete netmap", () => {
    const parsed = Netmap.parse(netmap);
    expect(parsed.peers[0]?.dnsName).toBe("laptop.wave.example.com");
  });

  // Nothing inside a netmap may have a default. The signature covers the
  // canonical encoding of what the server sent, so inventing a field the server
  // left out would canonicalise something else and report a good netmap as
  // forged -- the same failure, from the other direction, that made every
  // schema below Netmap a looseObject.
  test("invents no resolver address when the server sent none", () => {
    const parsed = DnsConfig.parse({ suffix: "wave.example.com", routes: [] });
    expect(parsed.resolverAddress).toBeUndefined();
    expect("resolverAddress" in parsed).toBe(false);
  });

  // Stated as "the same keys came back", because that is what canonicalisation
  // sees. Comparing the encodings themselves would mean depending on
  // @wave/crypto from here, and the contract has no business depending on the
  // thing that signs it.
  test("parsing a netmap adds no field the server did not send", () => {
    const sent = { ...netmap, dns: { suffix: "wave.example.com", routes: [] } };
    const parsed = Netmap.parse(sent);
    expect(Object.keys(parsed.dns).sort()).toEqual(Object.keys(sent.dns).sort());
    expect(Object.keys(parsed).sort()).toEqual(Object.keys(sent).sort());
  });

  // D17: absent is the classical handshake, and it must stay absent -- a
  // `false` invented on the way in would change what was signed.
  test("invents no hybrid flag on a peer, and keeps one that was sent", () => {
    const parsed = Netmap.parse(netmap);
    expect(parsed.peers[0] && "hybrid" in parsed.peers[0]).toBe(false);
    const hybrid = Netmap.parse({ ...netmap, peers: [{ ...peer, hybrid: true }] });
    expect(hybrid.peers[0]?.hybrid).toBe(true);
    expect(Netmap.safeParse({ ...netmap, peers: [{ ...peer, hybrid: "yes" }] }).success).toBe(false);
  });

  const pier = {
    name: "app",
    dnsName: "app.pier.wave.example.com",
    nodeId: "n_1",
    ipv4: "100.64.0.2",
    ipv6: "fd7a:1::2",
    port: 8443,
  };

  // An older server never sends `piers`: the netmap must come back with the
  // keys it went in with, or its signature would no longer match.
  test("a netmap without piers comes back without piers", () => {
    const parsed = Netmap.parse(netmap);
    expect("piers" in parsed).toBe(false);
    expect(parsed.piers).toBeUndefined();
  });

  test("a netmap with piers keeps them, and a pier keeps fields it does not know", () => {
    const sent = { ...netmap, piers: [{ ...pier, futureField: "kept" }] };
    const parsed = Netmap.parse(sent);
    expect(parsed.piers?.[0]?.dnsName).toBe("app.pier.wave.example.com");
    expect(Object.keys(parsed).sort()).toEqual(Object.keys(sent).sort());
    expect(JSON.stringify(parsed.piers?.[0])).toBe(JSON.stringify(sent.piers[0]));
  });

  test("the pier zone is absent until there is a pier, and kept as sent when there is", () => {
    expect("pier" in Netmap.parse(netmap)).toBe(false);
    const sent = { ...netmap, pier: { nodeId: "n_9", zone: "pier.wave.example.com", futureField: 1 } };
    const parsed = Netmap.parse(sent);
    expect(JSON.stringify(parsed.pier)).toBe(JSON.stringify(sent.pier));
    expect(Netmap.safeParse({ ...netmap, pier: { nodeId: "n_9", zone: "" } }).success).toBe(false);
  });

  // The other direction: an empty list is not the same document as no list.
  test("an empty piers list stays an empty list", () => {
    expect(Netmap.parse({ ...netmap, piers: [] }).piers).toEqual([]);
  });

  test("rejects a pier with a port out of range or an address that is none", () => {
    expect(Netmap.safeParse({ ...netmap, piers: [{ ...pier, port: 0 }] }).success).toBe(false);
    expect(Netmap.safeParse({ ...netmap, piers: [{ ...pier, port: 70000 }] }).success).toBe(false);
    expect(Netmap.safeParse({ ...netmap, piers: [{ ...pier, ipv4: "100.64.0.300" }] }).success).toBe(false);
  });

  test("rejects a peer without allowed IPs", () => {
    const broken = { ...netmap, peers: [{ ...peer, allowedIps: [] }] };
    expect(Netmap.safeParse(broken).success).toBe(false);
  });

  test("rejects a malformed address", () => {
    const broken = { ...netmap, peers: [{ ...peer, ipv4: "100.64.0.300" }] };
    expect(Netmap.safeParse(broken).success).toBe(false);
  });
});

describe("control messages", () => {
  test("parses a hello", () => {
    const msg = {
      type: "hello",
      version: "0.1.0",
      platform: "linux-amd64",
      channel: "insiders",
      autoUpdate: true,
    };
    expect(ClientMessage.parse(msg).type).toBe("hello");
    // The channel is optional -- leaving it to the servers is the default --
    // but not free text: a typo must not reach the server as a wish.
    expect(ClientMessage.safeParse({ ...msg, channel: undefined }).success).toBe(true);
    expect(ClientMessage.safeParse({ ...msg, channel: "beta" }).success).toBe(false);
  });

  test("parses what a device says its tunnel can do", () => {
    expect(ClientMessage.parse({ type: "capabilities", hybridHandshake: true })).toEqual({
      type: "capabilities",
      hybridHandshake: true,
    });
    expect(ClientMessage.safeParse({ type: "capabilities" }).success).toBe(false);
  });

  test("rejects an unknown message type", () => {
    expect(ClientMessage.safeParse({ type: "nope" }).success).toBe(false);
  });

  test("parses a disco hint", () => {
    const msg = {
      type: "disco-hint",
      nodeId: "n_1",
      candidates: [{ kind: "learned", ip: "203.0.113.7", port: 1024 }],
    };
    expect(ServerMessage.parse(msg).type).toBe("disco-hint");
  });
});

describe("bounds on what a node may send", () => {
  const candidates = (count: number) =>
    Array.from({ length: count }, (_, i) => ({ kind: "stun", ip: "203.0.113.1", port: 1024 + i }));

  test("a list of candidates has an end", () => {
    expect(
      ClientMessage.safeParse({ type: "endpoints", candidates: candidates(MAX_CANDIDATES) }).success,
    ).toBe(true);
    expect(
      ClientMessage.safeParse({ type: "endpoints", candidates: candidates(MAX_CANDIDATES + 1) }).success,
    ).toBe(false);
  });

  test("a service answer reads with and without conflicts", () => {
    // An older server never sends the field, and nothing may invent it.
    expect(ServiceSyncResponse.parse({ services: [] })).toEqual({ services: [] });
    const conflicts = [{ name: "grafana.wave.example.com", reason: "is a device in this wave" }];
    expect(ServiceSyncResponse.parse({ services: [], conflicts }).conflicts).toEqual(conflicts);
  });
});

describe("disco framing", () => {
  test("recognises its own packets", () => {
    expect(isDiscoPacket(new Uint8Array([...DISCO_MAGIC, 1, 1]))).toBe(true);
  });

  test("never claims a WireGuard packet", () => {
    // WireGuard message types 1..4 in the first byte, zero-padded header.
    for (const type of [1, 2, 3, 4]) {
      expect(isDiscoPacket(new Uint8Array([type, 0, 0, 0, 0, 0, 0, 0]))).toBe(false);
    }
  });
});
