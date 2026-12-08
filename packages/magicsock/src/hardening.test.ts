import { afterEach, describe, expect, test } from "bun:test";
import { generateKeyPair } from "@wave/crypto";
import { decodeDisco, type Endpoint, encodeDisco, newTxid, seal, sharedKey } from "@wave/disco";
import {
  LEARNED_UNCONFIRMED_MS,
  MAX_PEER_PATHS,
  MAX_UNCONFIRMED_LEARNED,
  MagicSock,
  REFLEXIVE_CONFIRM_MS,
} from "./magicsock.ts";
import { plausibleRelayToken, RelayClient } from "./relay-client.ts";
import { buildBindingResponse, isBindingRequest, parseBindingResponse } from "./stun.ts";

/**
 * What somebody who is not a well-behaved peer can do to this layer: replay,
 * lie in a message that is properly sealed, or send bytes that are not a
 * message at all.
 */

const cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const fn of cleanup.splice(0)) await fn();
});

async function waitFor<T>(predicate: () => T | undefined | false, timeoutMs = 4000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = predicate();
    if (value) return value;
    if (Date.now() > deadline) throw new Error("timed out waiting for condition");
    await Bun.sleep(20);
  }
}

type Keys = { publicKey: string; privateKey: string };

/** A MagicSock with a clock the test moves, and its log. */
async function makeSock(options: { stunServers?: Endpoint[] } = {}) {
  const clock = { now: 1_000_000 };
  const disco = generateKeyPair("x25519");
  const lines: string[] = [];
  const wireguard = await Bun.udpSocket({ hostname: "127.0.0.1", port: 0, socket: { data: () => {} } });
  cleanup.push(() => wireguard.close());
  const sock = new MagicSock({
    listenPort: 0,
    discoPrivateKey: disco.privateKey,
    discoPublicKey: disco.publicKey,
    wireguardPort: wireguard.port,
    stunServers: options.stunServers,
    log: (line) => void lines.push(line),
    now: () => clock.now,
  });
  await sock.start();
  cleanup.push(() => sock.close());
  /** WireGuard sends this peer something, which is what makes it probed. */
  const talk = (nodeKey: string) => {
    const to = sock.endpointForWireguard(nodeKey) as Endpoint;
    wireguard.send(Uint8Array.from([1, 0, 0, 0]), to.port, to.ip);
  };
  return { sock, disco, lines, clock, talk };
}

/**
 * A peer made of a bare socket and a key: it answers pings, and says in its
 * pong whatever the test tells it to have seen.
 */
async function fakePeer(victim: Keys, observed: () => Endpoint | undefined) {
  const disco = generateKeyPair("x25519");
  const node = generateKeyPair("x25519");
  const shared = sharedKey(disco.privateKey, victim.publicKey);
  let pings = 0;
  const socket = await Bun.udpSocket({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      data(self, data, port, address) {
        const decoded = decodeDisco(data, () => shared);
        if (decoded?.message.type !== "ping") return;
        pings++;
        const saw = observed();
        if (!saw) return;
        self.send(
          encodeDisco({
            senderDiscoKey: disco.publicKey,
            sharedKey: shared,
            message: { type: "pong", txid: decoded.message.txid, observed: saw },
          }),
          port,
          address,
        );
      },
    },
  });
  cleanup.push(() => socket.close());
  return {
    socket,
    shared,
    disco,
    pings: () => pings,
    config: {
      nodeKey: node.publicKey,
      discoKey: disco.publicKey,
      candidates: [{ ip: "127.0.0.1", port: socket.port }],
    },
  };
}

const bareSocket = async () => {
  const socket = await Bun.udpSocket({ hostname: "127.0.0.1", port: 0, socket: { data: () => {} } });
  cleanup.push(() => socket.close());
  return socket;
};

describe("a replayed disco packet", () => {
  test("does not leave a path behind, however many addresses it comes from", async () => {
    const victim = await makeSock();
    const peer = await fakePeer(victim.disco, () => undefined);
    await victim.sock.setPeers([{ ...peer.config, candidates: [] }]);

    // One ping the peer really sent, captured, and sent again from elsewhere.
    const captured = encodeDisco({
      senderDiscoKey: peer.disco.publicKey,
      sharedKey: peer.shared,
      message: { type: "ping", txid: newTxid() },
    });
    const sources = await Promise.all(Array.from({ length: MAX_UNCONFIRMED_LEARNED + 6 }, bareSocket));
    for (const source of sources) {
      source.send(captured, victim.sock.port, "127.0.0.1");
      await Bun.sleep(5);
    }
    const learned = () => victim.sock.status()[0]?.paths.filter((path) => path.learned) ?? [];
    await waitFor(() => learned().some((path) => path.endpoint?.port === sources.at(-1)?.port));

    // Capped, the oldest gone first, and not a line in the log about any.
    expect(learned()).toHaveLength(MAX_UNCONFIRMED_LEARNED);
    expect(learned().some((path) => path.endpoint?.port === sources[0]?.port)).toBe(false);
    expect(victim.lines.filter((line) => line.includes("learned"))).toEqual([]);

    // None of them answers a ping of ours, so none of them stays.
    victim.clock.now += LEARNED_UNCONFIRMED_MS + 1;
    await waitFor(() => learned().length === 0);
  });

  test("a path the peer answers from is kept and said once", async () => {
    const victim = await makeSock();
    // Announced nowhere: the victim only knows the peer from its packets.
    const peer = await fakePeer(victim.disco, () => ({ ip: "127.0.0.1", port: 1 }));
    await victim.sock.setPeers([{ ...peer.config, candidates: [] }]);
    victim.sock.enableProbing();

    peer.socket.send(
      encodeDisco({
        senderDiscoKey: peer.disco.publicKey,
        sharedKey: peer.shared,
        message: { type: "ping", txid: newTxid() },
      }),
      victim.sock.port,
      "127.0.0.1",
    );
    await waitFor(() => victim.sock.status()[0]?.paths.some((path) => path.learned));
    victim.talk(peer.config.nodeKey);
    await waitFor(() => victim.sock.status()[0]?.best);

    victim.clock.now += LEARNED_UNCONFIRMED_MS - 1000;
    await Bun.sleep(600);
    const path = victim.sock.status()[0]?.paths.find((entry) => entry.learned);
    expect(path?.endpoint?.port).toBe(peer.socket.port);
    expect(path?.unconfirmedSince).toBeUndefined();
    expect(victim.lines.filter((line) => line.startsWith("learned "))).toHaveLength(1);
  });
});

describe("call-me-maybe", () => {
  test("cannot name more addresses to probe than a netmap would", async () => {
    const victim = await makeSock();
    const peer = await fakePeer(victim.disco, () => undefined);
    await victim.sock.setPeers([peer.config]);

    // Several messages, each with its own long list.
    for (let round = 0; round < 5; round++) {
      const endpoints = Array.from({ length: 200 }, (_, index) => ({
        ip: `198.51.${round}.${index}`,
        port: 40_000 + index,
      }));
      peer.socket.send(
        encodeDisco({
          senderDiscoKey: peer.disco.publicKey,
          sharedKey: peer.shared,
          message: { type: "call-me-maybe", endpoints },
        }),
        victim.sock.port,
        "127.0.0.1",
      );
    }
    await waitFor(() => (victim.sock.status()[0]?.paths.length ?? 0) > 2);
    await Bun.sleep(200);
    const direct = victim.sock.status()[0]?.paths.filter((path) => !path.learned && !path.viaRelay) ?? [];
    expect(direct.length).toBeLessThanOrEqual(MAX_PEER_PATHS);
    // What the netmap named is not what gave way.
    expect(direct.some((path) => path.endpoint?.port === peer.socket.port)).toBe(true);
  });
});

describe("STUN", () => {
  const response = (attribute: number[]) => {
    const packet = new Uint8Array(20 + attribute.length);
    const view = new DataView(packet.buffer);
    view.setUint16(0, 0x0101);
    view.setUint16(2, attribute.length);
    view.setUint32(4, 0x2112a442);
    packet.set(attribute, 20);
    return packet;
  };
  // XOR-MAPPED-ADDRESS, IPv4, cut off after the port.
  const short = response([0x00, 0x20, 0x00, 0x04, 0x00, 0x01, 0x12, 0x34]);

  test("an attribute too short for an address is not read", () => {
    expect(parseBindingResponse(short)).toBeNull();
    // And one that claims more than the packet holds.
    expect(parseBindingResponse(response([0x00, 0x20, 0x00, 0x08, 0x00, 0x01, 0x12, 0x34]))).toBeNull();
  });

  test("no truncation of a real answer throws", () => {
    const request = new Uint8Array(20);
    const whole = buildBindingResponse(request, { ip: "203.0.113.7", port: 4242 });
    for (let length = 0; length <= whole.length; length++) {
      const cut = whole.slice(0, length);
      expect(() => parseBindingResponse(cut)).not.toThrow();
      // The header still claims the full length.
      if (length < whole.length) expect(parseBindingResponse(cut)).toBeNull();
    }
  });

  test("a malformed packet on the wire is ignored and the socket lives on", async () => {
    const victim = await makeSock();
    const peer = await fakePeer(victim.disco, () => ({ ip: "127.0.0.1", port: 1 }));
    const attacker = await bareSocket();
    attacker.send(short, victim.sock.port, "127.0.0.1");
    await Bun.sleep(50);

    await victim.sock.setPeers([peer.config]);
    victim.sock.enableProbing();
    victim.talk(peer.config.nodeKey);
    await waitFor(() => victim.sock.status()[0]?.best);
  });
});

describe("what a peer says it saw us as", () => {
  /** A STUN server that reports whatever address it is told to. */
  async function stunServer(reported: Endpoint) {
    const server = await Bun.udpSocket({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        data(socket, data, port, address) {
          if (isBindingRequest(data)) socket.send(buildBindingResponse(data, reported), port, address);
        },
      },
    });
    cleanup.push(() => server.close());
    return { ip: "127.0.0.1", port: server.port };
  }

  test("is not published on that peer's word alone", async () => {
    const victim = await makeSock();
    const claim = { ip: "198.51.100.66", port: 7 };
    const liar = await fakePeer(victim.disco, () => claim);
    await victim.sock.setPeers([liar.config]);
    victim.sock.enableProbing();
    victim.talk(liar.config.nodeKey);
    await waitFor(() => victim.sock.status()[0]?.best);

    expect(victim.sock.reflexiveCandidates()).toEqual([]);
    // Nor by repeating it for long enough.
    victim.clock.now += REFLEXIVE_CONFIRM_MS + 1000;
    victim.talk(liar.config.nodeKey);
    const before = liar.pings();
    await waitFor(() => liar.pings() > before);
    await Bun.sleep(50);
    expect(victim.sock.reflexiveCandidates()).toEqual([]);
  });

  test("adds a port to an address a STUN server reported, one per peer", async () => {
    const mine = { ip: "203.0.113.7", port: 20_000 };
    const victim = await makeSock({ stunServers: [await stunServer(mine)] });
    await victim.sock.discoverReflexive();

    let claim = { ip: mine.ip, port: 30_000 };
    const peer = await fakePeer(victim.disco, () => claim);
    await victim.sock.setPeers([peer.config]);
    victim.sock.enableProbing();
    victim.talk(peer.config.nodeKey);
    await waitFor(() => victim.sock.status()[0]?.best);

    // Seen over time, as a NAT that maps per destination would show it.
    const again = async () => {
      victim.clock.now += REFLEXIVE_CONFIRM_MS + 1000;
      victim.talk(peer.config.nodeKey);
      const before = peer.pings();
      await waitFor(() => peer.pings() > before);
      await Bun.sleep(50);
    };
    await again();
    await victim.sock.discoverReflexive();
    expect(new Set(victim.sock.reflexiveCandidates().map((m) => m.port))).toEqual(new Set([20_000, 30_000]));

    // A peer that keeps naming new ports has one say, not eight: it cannot
    // push the address STUN reported off the list.
    for (let port = 30_001; port < 30_012; port++) {
      claim = { ip: mine.ip, port };
      await again();
    }
    await victim.sock.discoverReflexive();
    const published = victim.sock.reflexiveCandidates();
    expect(published).toContainEqual(mine);
    expect(published.length).toBeLessThanOrEqual(2);
  }, 20_000);

  test("is taken when a second peer names the very same address", async () => {
    const victim = await makeSock();
    const claim = { ip: "203.0.113.9", port: 41_641 };
    const first = await fakePeer(victim.disco, () => claim);
    const second = await fakePeer(victim.disco, () => claim);
    await victim.sock.setPeers([first.config, second.config]);
    victim.sock.enableProbing();
    victim.talk(first.config.nodeKey);
    victim.talk(second.config.nodeKey);
    await waitFor(() => victim.sock.reflexiveCandidates().length === 1);
    expect(victim.sock.reflexiveCandidates()).toEqual([claim]);
  });
});

describe("a relay's challenge", () => {
  /** A relay that answers a hello with whatever challenge the test wrote. */
  function rogueRelay(challenge: (clientKey: string) => object) {
    const received: string[] = [];
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: (request, self) => (self.upgrade(request) ? undefined : new Response("no", { status: 400 })),
      websocket: {
        message(ws, raw) {
          const message = JSON.parse(String(raw));
          received.push(message.t);
          if (message.t === "hello") ws.send(JSON.stringify(challenge(message.discoKey)));
        },
      },
    });
    cleanup.push(() => server.stop(true));
    return { url: `ws://127.0.0.1:${server.port}/relay`, received };
  }

  function clientFor(url: string, disco: Keys, peers: string[]) {
    const lines: string[] = [];
    const client = new RelayClient({
      url,
      discoPublicKey: disco.publicKey,
      discoPrivateKey: disco.privateKey,
      onPacket: () => {},
      log: (line) => void lines.push(line),
      minBackoffMs: 60_000,
    });
    client.setPeerKeys(peers);
    client.connect();
    cleanup.push(() => client.close());
    return lines;
  }

  const me = generateKeyPair("x25519");
  const peer = generateKeyPair("x25519");
  // A disco packet the peer sent us, as a relay carrying it would have it.
  const captured = seal(
    sharedKey(peer.privateKey, me.publicKey),
    Uint8Array.from([2, 1, 2, 3, 4, 5, 6, 7, 8, 4, 203, 0, 113, 7, 0x10, 0x92]),
  );
  const asChallenge = (relayKey: string, box = captured) => ({
    t: "challenge",
    relayKey,
    nonce: Buffer.from(box.nonce).toString("base64"),
    box: Buffer.from(box.ciphertext).toString("base64"),
  });

  test("is refused when the relay's key is a peer's", async () => {
    const relay = rogueRelay(() => asChallenge(peer.publicKey));
    const lines = clientFor(relay.url, me, [peer.publicKey]);
    await waitFor(() => lines.some((line) => line.includes("peer's disco key")));
    await Bun.sleep(50);
    expect(relay.received).toEqual(["hello"]);
  });

  test("is refused for the same key spelt differently", async () => {
    // The curve ignores the top bit of the last byte.
    const bytes = Buffer.from(peer.publicKey, "base64");
    bytes[31] = (bytes[31] ?? 0) | 0x80;
    const relay = rogueRelay(() => asChallenge(bytes.toString("base64")));
    const lines = clientFor(relay.url, me, [peer.publicKey]);
    await waitFor(() => lines.some((line) => line.includes("peer's disco key")));
    expect(relay.received).toEqual(["hello"]);
  });

  test("is not answered with the inside of a disco packet, whoever's key it is", async () => {
    // A peer the client has not been told about yet: the plaintext is the
    // second line of defence.
    const relay = rogueRelay(() => asChallenge(peer.publicKey));
    const lines = clientFor(relay.url, me, []);
    await waitFor(() => lines.some((line) => line.includes("does not hold a token")));
    await Bun.sleep(50);
    expect(relay.received).toEqual(["hello"]);
  });

  test("tells a token from a disco message", () => {
    const token = Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64");
    expect(plausibleRelayToken(new TextEncoder().encode(token))).toBe(true);
    expect(plausibleRelayToken(Uint8Array.from([1, 1, 2, 3, 4, 5, 6, 7, 8]))).toBe(false);
    expect(plausibleRelayToken(new Uint8Array(32))).toBe(false);
    expect(plausibleRelayToken(new TextEncoder().encode("short"))).toBe(false);
  });
});
