import { describe, expect, test } from "bun:test";
import type { FilterRule, Netmap } from "@wave/proto";
import { holdUntilShut, Tunnel } from "../src/engine.ts";
import type { FilterResult, LinkBackend } from "../src/link.ts";
import type { Profile } from "../src/state.ts";
import type { SetDeviceRequest } from "../src/wgctl.ts";

/** The engine's side of failing closed: order, peers and retries. */

const rules = (port: number): FilterRule[] => [
  { src: ["10.64.0.2/32"], dst: ["10.64.0.1/32"], ports: [{ proto: "tcp", from: port, to: port }] },
];

const netmapWith = (packetFilter: FilterRule[] | undefined, version = 1): Netmap =>
  ({
    version,
    self: {
      ipv4: "10.64.0.1",
      ipv6: "fd7a::1",
      dnsName: "nas.w.internal",
      addresses: ["10.64.0.1/32"],
      candidates: [],
    },
    peers: [{ id: "n2", nodeKey: "peer-key", discoKey: "d", candidates: [], allowedIps: ["10.64.0.2/32"] }],
    relays: [],
    dns: { suffix: "w.internal", routes: [] },
    packetFilter,
  }) as unknown as Netmap;

function harness(
  answers: () => FilterResult | Promise<FilterResult>,
  retryMs = 5,
  setPeers: () => Promise<void> = async () => {},
  options: { hold?: () => string | null; stopWaitMs?: number; write?: () => void } = {},
) {
  const events: string[] = [];
  const logged: string[] = [];
  const peers = new Set<string>();
  const link = {
    syncFilter: async (_iface: string, wanted: FilterRule[] | null) => {
      const answer = await answers();
      events.push(`filter ${wanted?.[0]?.ports[0]?.from ?? "none"} ${answer.enforced}`);
      return answer;
    },
    holdForwarding: async () => {
      events.push("hold");
      return options.hold?.() ?? null;
    },
    setUp: async () => {},
    syncAddresses: async () => ({ added: [], removed: [] }),
    syncRoutes: async () => ({ added: [], removed: [] }),
  } as unknown as LinkBackend;
  const wg = {
    getDevice: async () => ({
      privateKey: "key",
      listenPort: 1,
      peers: [...peers].map((publicKey) => ({
        publicKey,
        allowedIps: ["10.64.0.2/32"],
        persistentKeepalive: 0,
        lastHandshakeSeconds: 0,
      })),
    }),
    setDevice: async (update: SetDeviceRequest) => {
      options.write?.();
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
    close: async () => {},
  };
  const tunnel = new Tunnel(
    { interfaceName: "wave0", nodeKey: { privateKey: "key" } } as unknown as Profile,
    wg as never,
    magic as never,
    1,
    1280,
    (message) => void logged.push(message),
    [],
    undefined,
    "wave0",
    link,
    false,
    retryMs,
    options.stopWaitMs,
  );
  return { tunnel, events, logged, peers };
}

const until = async (condition: () => boolean) => {
  for (let i = 0; i < 200 && !condition(); i++) await Bun.sleep(5);
  expect(condition()).toBe(true);
};

describe("a netmap and the forwarding gate", () => {
  test("the filter is in before WireGuard learns a peer", async () => {
    const { tunnel, events } = harness(() => ({ enforced: true }));
    await tunnel.apply(netmapWith(rules(80)));
    expect(events).toEqual(["filter 80 true", "peers 1"]);
  });

  test("a filter that holds forwarding is tried again without a new netmap", async () => {
    let calls = 0;
    const { tunnel, events, logged } = harness(() =>
      ++calls < 3 ? { enforced: false, reason: "lock", forwarding: "held" } : { enforced: true },
    );
    await tunnel.apply(netmapWith(rules(80)));
    await until(() => events.includes("filter 80 true"));
    await Bun.sleep(30);
    expect(events.filter((event) => event.startsWith("filter"))).toHaveLength(3);
    expect(logged.some((line) => line.includes("is not forwarded from the tunnel"))).toBe(true);
    await tunnel.stop();
  });

  test("where forwarding cannot be shut either, WireGuard gets no peer until the filter is in", async () => {
    let good = true;
    const { tunnel, peers, logged, events } = harness(() =>
      good ? { enforced: true } : { enforced: false, reason: "lock", forwarding: "open" },
    );
    await tunnel.apply(netmapWith(rules(80)));
    expect(peers.size).toBe(1);
    good = false;
    const result = await tunnel.apply(netmapWith(rules(443), 2));
    expect(result.peers).toBe(0);
    expect(peers.size).toBe(0);
    expect(logged.some((line) => line.startsWith("no peers are configured"))).toBe(true);
    good = true;
    await until(() => peers.size === 1);
    expect(events.at(-2)).toBe("filter 443 true");
    await tunnel.stop();
  });

  // The failure shut the gate, so the policy from before it has to be written again.
  test("going back to the last good policy applies it again", async () => {
    let good = true;
    const { tunnel, events } = harness(
      () => (good ? { enforced: true } : { enforced: false, reason: "x", forwarding: "held" }),
      60_000,
    );
    await tunnel.apply(netmapWith(rules(80)));
    await tunnel.apply(netmapWith(rules(80), 2));
    good = false;
    await tunnel.apply(netmapWith(rules(443), 3));
    good = true;
    await tunnel.apply(netmapWith(rules(80), 4));
    expect(events.filter((event) => event.startsWith("filter"))).toEqual([
      "filter 80 true",
      "filter 443 false",
      "filter 80 true",
    ]);
    await tunnel.stop();
  });

  test("netmaps are written in order: a slow one cannot put an older policy back", async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let calls = 0;
    const { tunnel, events } = harness(async () => {
      if (++calls === 1) await gate;
      return { enforced: true };
    });
    const first = tunnel.apply(netmapWith(rules(80)));
    await Bun.sleep(5);
    const second = tunnel.apply(netmapWith(rules(443), 2));
    await Bun.sleep(5);
    expect(events).toEqual([]);
    release();
    await Promise.all([first, second]);
    expect(events.filter((event) => event.startsWith("filter"))).toEqual([
      "filter 80 true",
      "filter 443 true",
    ]);
    await tunnel.stop();
  });

  test("a new policy that fails before the filter is reached shuts the gate, then is retried", async () => {
    let broken = false;
    const { tunnel, events } = harness(
      () => ({ enforced: true }),
      5,
      async () => {
        if (broken) throw new Error("no socket");
      },
    );
    await tunnel.apply(netmapWith(rules(80)));
    broken = true;
    // The same policy again: what is in force is what was asked for.
    await expect(tunnel.apply(netmapWith(rules(80), 2))).rejects.toThrow("no socket");
    expect(events).not.toContain("hold");
    await expect(tunnel.apply(netmapWith(rules(443), 3))).rejects.toThrow("no socket");
    expect(events.at(-1)).toBe("hold");
    await until(() => events.includes("filter 443 true"));
    await tunnel.stop();
  });

  test("where such a netmap's gate cannot be shut, the peers are removed until the policy is in", async () => {
    let broken = false;
    const { tunnel, peers, logged } = harness(
      () => ({ enforced: true }),
      30,
      async () => {
        if (broken) throw new Error("no socket");
      },
      { hold: () => (broken ? "xtables lock" : null) },
    );
    await tunnel.apply(netmapWith(rules(80)));
    expect(peers.size).toBe(1);
    broken = true;
    await expect(tunnel.apply(netmapWith(rules(443), 2))).rejects.toThrow("no socket");
    expect(peers.size).toBe(0);
    expect(logged).toContain(
      "forwarding from wave0 could not be shut (xtables lock) and the new policy is not in; removing all peers",
    );
    // The retry brings them back once the policy holds.
    await until(() => peers.size === 1);
    broken = false;
    await tunnel.stop();
  });

  test("where it can be shut, the peers stay, and that is logged", async () => {
    let broken = false;
    const { tunnel, events, logged } = harness(
      () => ({ enforced: true }),
      60_000,
      async () => {
        if (broken) throw new Error("no socket");
      },
    );
    await tunnel.apply(netmapWith(rules(80)));
    broken = true;
    await expect(tunnel.apply(netmapWith(rules(443), 2))).rejects.toThrow("no socket");
    expect(events.at(-1)).toBe("hold");
    expect(events).not.toContain("peers 0");
    expect(logged).toContain("the new policy was not applied; nothing is forwarded from wave0 until it is");
    await tunnel.stop();
  });

  /**
   * The filter is in and the gate with it open, but WireGuard still has the
   * peers of before -- one this netmap takes away among them.
   */
  test("peers that cannot be written shut the gate again, until a retry gets them in", async () => {
    let failures = 0;
    const { tunnel, events, logged } = harness(() => ({ enforced: true }), 5, undefined, {
      write: () => {
        if (failures-- > 0) throw new Error("wireguard-go hung up");
      },
    });
    await tunnel.apply(netmapWith(rules(80)));
    failures = 3;
    await expect(tunnel.apply(netmapWith(rules(443), 2))).rejects.toThrow("hung up");
    expect(events.slice(-2)).toEqual(["filter 443 true", "hold"]);
    expect(logged).toContain("the peers were not written; nothing is forwarded from wave0 until it is");
    await until(() => failures < 0 && events.at(-1) === "peers 1");
    // The filter is written again each time: that is what opens the gate.
    expect(events.slice(2)).toEqual([
      "filter 443 true",
      "hold",
      "filter 443 true",
      "hold",
      "filter 443 true",
      "hold",
      "filter 443 true",
      "peers 1",
    ]);
    expect(logged.filter((line) => line.startsWith("policy retry failed"))).toHaveLength(2);
    const count = events.length;
    await Bun.sleep(60);
    expect(events).toHaveLength(count);
    await tunnel.stop();
  });

  test("where the gate cannot be shut either, the peers are removed", async () => {
    let failures = 0;
    const { tunnel, peers, logged } = harness(() => ({ enforced: true }), 60_000, undefined, {
      hold: () => "xtables lock",
      write: () => {
        if (failures-- > 0) throw new Error("wireguard-go hung up");
      },
    });
    await tunnel.apply(netmapWith(rules(80)));
    failures = 1;
    await expect(tunnel.apply(netmapWith(rules(443), 2))).rejects.toThrow("hung up");
    expect(peers.size).toBe(0);
    expect(logged).toContain(
      "forwarding from wave0 could not be shut (xtables lock) and the peers are not written; removing all peers",
    );
    await tunnel.stop();
  });

  /** A filter that is still being written when asked to stop. */
  function slow(stopWaitMs?: number) {
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let asked = false;
    const made = harness(
      async () => {
        asked = true;
        await gate;
        return { enforced: true };
      },
      5,
      undefined,
      { stopWaitMs },
    );
    return { ...made, release: () => release(), asked: () => asked };
  }

  test("stop waits for the netmap being written, and shuts the gate after it", async () => {
    const { tunnel, events, release, asked } = slow();
    const applying = tunnel.apply(netmapWith(rules(80)));
    await until(asked);
    let stopped = false;
    const stopping = tunnel.stop().then(() => {
      stopped = true;
    });
    await Bun.sleep(30);
    expect(stopped).toBe(false);
    expect(events).toEqual([]);
    release();
    await Promise.all([applying, stopping]);
    expect(events).toEqual(["filter 80 true", "peers 1", "hold"]);
  });

  test("stop does not wait without end, and shuts again should the netmap finish after all", async () => {
    const { tunnel, events, logged, release, asked } = slow(20);
    const applying = tunnel.apply(netmapWith(rules(80)));
    await until(asked);
    await tunnel.stop();
    expect(events).toEqual(["hold"]);
    expect(logged.some((line) => line.startsWith("a netmap is still being written after 20 ms"))).toBe(true);
    release();
    await applying;
    await until(() => events.length === 4);
    expect(events).toEqual(["hold", "filter 80 true", "peers 1", "hold"]);
  });

  test("stopping shuts the gate after the last netmap, and no retry follows", async () => {
    const { tunnel, events } = harness(() => ({ enforced: false, reason: "x", forwarding: "held" }));
    await tunnel.apply(netmapWith(rules(80)));
    await tunnel.stop();
    expect(events.at(-1)).toBe("hold");
    const count = events.length;
    await Bun.sleep(40);
    expect(events).toHaveLength(count);
  });

  test("a netmap arriving after the stop does not open the gate again", async () => {
    const { tunnel, events } = harness(() => ({ enforced: true }));
    await tunnel.apply(netmapWith(rules(80)));
    await tunnel.stop();
    await tunnel.apply(netmapWith(rules(443), 2));
    expect(events.at(-1)).toBe("hold");
  });
});

describe("shutting before a tunnel is made", () => {
  test("goes on only once the gate holds, and says it waits", async () => {
    let left = 2;
    const waits: (string | null)[] = [];
    const logged: string[] = [];
    await holdUntilShut(
      { holdForwarding: async () => (left-- > 0 ? "lock" : null) } as unknown as LinkBackend,
      "wave0",
      (line) => logged.push(line),
      { minBackoffMs: 1, onForwardingWait: (reason) => waits.push(reason) },
    );
    expect(waits).toEqual(["lock", "lock", null]);
    expect(logged).toHaveLength(1);
  });

  test("stops waiting when told to, and never goes on", async () => {
    const cancel = new AbortController();
    const waiting = holdUntilShut(
      { holdForwarding: async () => "lock" } as unknown as LinkBackend,
      "wave0",
      () => {},
      { signal: cancel.signal, minBackoffMs: 1 },
    );
    setTimeout(() => cancel.abort(), 10);
    await expect(waiting).rejects.toThrow();
  });

  test("a platform that forwards nothing has nothing to shut", async () => {
    await holdUntilShut({} as LinkBackend, "utun3", () => {});
  });
});
