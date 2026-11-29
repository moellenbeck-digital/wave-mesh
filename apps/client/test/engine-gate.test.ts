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
  options: {
    hold?: () => string | null;
    stopWaitMs?: number;
    peerWriteMs?: number;
    write?: () => void | Promise<void>;
  } = {},
) {
  const events: string[] = [];
  const logged: string[] = [];
  const peers = new Set<string>();
  /** What the link has done to the gate last: a filter that holds opens it, a hold or a refusal shuts it. */
  const gate = { open: false, opened: 0 };
  const link = {
    syncFilter: async (_iface: string, wanted: FilterRule[] | null) => {
      const answer = await answers();
      events.push(`filter ${wanted?.[0]?.ports[0]?.from ?? "none"} ${answer.enforced}`);
      gate.open = answer.enforced;
      if (gate.open) gate.opened++;
      return answer;
    },
    holdForwarding: async () => {
      events.push("hold");
      const problem = options.hold?.() ?? null;
      if (!problem) gate.open = false;
      return problem;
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
      false,
      retryMs,
      options.stopWaitMs,
      options.peerWriteMs,
    );
  return { tunnel: make(), make, events, logged, peers, gate };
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
    await until(() => failures < 0 && events.at(-1) === "filter 443 true");
    // After the first failure the peers go in first, and the filter -- which
    // opens the gate -- only once they are: the retries leave the gate shut.
    expect(events.slice(2)).toEqual([
      "filter 443 true",
      "hold",
      "hold",
      "hold",
      "peers 1",
      "filter 443 true",
    ]);
    expect(logged.filter((line) => line.startsWith("policy retry failed"))).toHaveLength(2);
    const count = events.length;
    await Bun.sleep(60);
    expect(events).toHaveLength(count);
    await tunnel.stop();
  });

  /** @t172 N1: after a failed write the gate is not opened before a write has gone through. */
  describe("@t172 peers that cannot be written", () => {
    /** A first write that fails, then `then` for the ones that follow. */
    const failing = (then: () => void | Promise<void>, options: { peerWriteMs?: number } = {}) => {
      let first = true;
      return harness(() => ({ enforced: true }), 5, undefined, {
        ...options,
        write: () => {
          if (!first) return then();
          first = false;
          throw new Error("wireguard-go hung up");
        },
      });
    };

    test("never open over many retries while no peer is written", async () => {
      let writes = 0;
      const { tunnel, events, gate } = failing(() => {
        writes++;
        throw new Error("wireguard-go hung up");
      });
      await expect(tunnel.apply(netmapWith(rules(80)))).rejects.toThrow("hung up");
      // The first attempt opened the gate before it knew; from here on it stays shut.
      expect(gate.open).toBe(false);
      const opened = gate.opened;
      let seen = 0;
      while (writes < 6 && seen++ < 400) {
        expect(gate.open).toBe(false);
        await Bun.sleep(5);
      }
      expect(writes).toBeGreaterThanOrEqual(6);
      expect(gate.open).toBe(false);
      expect(gate.opened).toBe(opened);
      expect(events.filter((event) => event.startsWith("filter"))).toHaveLength(1);
      await tunnel.stop();
    });

    test("a write that hangs keeps the gate shut, and ends as a failure", async () => {
      let writes = 0;
      const { tunnel, events, gate, logged } = failing(
        () => {
          writes++;
          return new Promise<void>(() => {});
        },
        { peerWriteMs: 20 },
      );
      await expect(tunnel.apply(netmapWith(rules(80)))).rejects.toThrow("hung up");
      const opened = gate.opened;
      await until(() => writes >= 3);
      expect(gate.open).toBe(false);
      expect(gate.opened).toBe(opened);
      expect(events.filter((event) => event.startsWith("filter"))).toHaveLength(1);
      expect(logged.some((line) => line.includes("writing the peers took longer than 20 ms"))).toBe(true);
      await tunnel.stop();
    });

    test("a first write that hangs does not leave the gate open either", async () => {
      const { tunnel, gate } = harness(() => ({ enforced: true }), 5, undefined, {
        peerWriteMs: 20,
        write: () => new Promise<void>(() => {}),
      });
      await expect(tunnel.apply(netmapWith(rules(80)))).rejects.toThrow("took longer than 20 ms");
      expect(gate.opened).toBe(1);
      expect(gate.open).toBe(false);
      await tunnel.stop();
    });

    test("a write that goes through after the failure opens the gate, and the policy holds", async () => {
      const { tunnel, events, gate, peers } = failing(() => {});
      await expect(tunnel.apply(netmapWith(rules(80)))).rejects.toThrow("hung up");
      expect(gate.open).toBe(false);
      await until(() => gate.open);
      expect(peers.size).toBe(1);
      // The peers first, then the filter, which opens the gate in the same call.
      expect(events.slice(-2)).toEqual(["peers 1", "filter 80 true"]);
      const count = events.length;
      await Bun.sleep(40);
      expect(events).toHaveLength(count);
      await tunnel.stop();
    });

    test("where the gate cannot be shut, the order stays as it was: the filter before the peers", async () => {
      let failures = 1;
      const { tunnel, events } = harness(() => ({ enforced: true }), 5, undefined, {
        hold: () => "xtables lock",
        write: () => {
          if (failures-- > 0) throw new Error("wireguard-go hung up");
        },
      });
      await expect(tunnel.apply(netmapWith(rules(80)))).rejects.toThrow("hung up");
      await until(() => events.at(-1) === "peers 1");
      expect(events.slice(-2)).toEqual(["filter 80 true", "peers 1"]);
      await tunnel.stop();
    });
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

/** @t172 N2: a late close belongs to the tunnel that was stopped, not to the one made since. */
describe("@t172 a stopped tunnel that finishes late", () => {
  /** A first tunnel stuck in its filter, stopped, and a second one up behind it. */
  async function downAndUp(write?: () => void) {
    let release = () => {};
    const hung = new Promise<void>((resolve) => {
      release = resolve;
    });
    let first = true;
    let asked = false;
    const made = harness(
      async () => {
        if (!first) return { enforced: true };
        first = false;
        asked = true;
        await hung;
        return { enforced: true };
      },
      60_000,
      undefined,
      { stopWaitMs: 20, ...(write ? { write } : {}) },
    );
    const old = made.tunnel;
    const applying = old.apply(netmapWith(rules(80)));
    await until(() => asked);
    await old.stop();
    expect(made.events).toEqual(["hold"]);
    // `up` again, same interface; its filter holds and the gate is open.
    const fresh = made.make();
    await fresh.apply(netmapWith(rules(443), 2));
    expect(made.gate.open).toBe(true);
    return { ...made, old, fresh, applying, release };
  }

  test("shutting late after down and up leaves the gate of the new tunnel open", async () => {
    const { fresh, events, gate, logged, applying, release } = await downAndUp();
    const before = events.length;
    release();
    await applying;
    await Bun.sleep(30);
    // The old netmap went on and wrote its filter; nothing shut it afterwards.
    expect(events.slice(before)).not.toContain("hold");
    expect(gate.open).toBe(true);
    expect(logged).toContain("not shutting forwarding from wave0: a newer tunnel owns it");
    // The new tunnel still shuts its own gate when it is stopped.
    await fresh.stop();
    expect(events.at(-1)).toBe("hold");
    expect(gate.open).toBe(false);
  });

  test("a write of the old tunnel that fails late does not shut the new tunnel's gate", async () => {
    let failing = false;
    const { fresh, events, gate, applying, release } = await downAndUp(() => {
      if (failing) throw new Error("wireguard-go hung up");
    });
    failing = true;
    release();
    await expect(applying).rejects.toThrow("hung up");
    expect(events.filter((event) => event === "hold")).toHaveLength(1);
    expect(gate.open).toBe(true);
    failing = false;
    await fresh.stop();
  });

  test("stopping a tunnel while a newer one owns the interface does not shut it either", async () => {
    const { tunnel, make, events, gate } = harness(() => ({ enforced: true }));
    await tunnel.apply(netmapWith(rules(80)));
    const fresh = make();
    await fresh.apply(netmapWith(rules(443), 2));
    await tunnel.stop();
    expect(events.filter((event) => event === "hold")).toHaveLength(0);
    expect(gate.open).toBe(true);
    await fresh.stop();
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
