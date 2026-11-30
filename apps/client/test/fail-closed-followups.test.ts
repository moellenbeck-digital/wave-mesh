import { describe, expect, test } from "bun:test";
import type { Netmap } from "@wave/proto";
import { unwind } from "../src/engine.ts";
import type { DnsSettings, LinkBackend } from "../src/link.ts";
import { harness, latch, netmapWith, rules, until } from "./gate-harness.ts";

/**
 * @t177 What the review of #176 found open in the engine, and the checks that
 * kept a mutation green. The private members are reached on purpose: a check
 * that only shows in what a stopped tunnel does *not* do has no other door.
 */

interface Inside {
  configuring: Promise<unknown>;
  filterRetry?: unknown;
  inTurn<T>(work: () => Promise<T>): Promise<T>;
  writeAgain(work: () => Promise<unknown>): void;
}
const inside = (tunnel: unknown) => tunnel as Inside;

/** A netmap whose addresses and routes tell one tunnel's from another's. */
const mapOf = (address: string, route: string, version: number): Netmap => {
  const base = netmapWith(rules(80), version);
  return {
    ...base,
    self: { ...base.self, ipv4: address.replace("/32", ""), addresses: [address] },
    peers: base.peers.map((peer) => ({ ...peer, allowedIps: [route] })),
  } as Netmap;
};

/** Stand-in for the local services' listeners, which count what they are asked. */
function listeners() {
  const seen = { reconciled: 0, closed: 0 };
  return {
    seen,
    stand: {
      policy: () => {},
      reconcile: async () => void seen.reconciled++,
      close: async () => void seen.closed++,
    },
  };
}

describe("@t177 a write of the peers that came too late", () => {
  /** The first call of `step` waits for `release`; the second and later ones do not. */
  function hanging(step: "read" | "write") {
    const hang = latch();
    let calls = 0;
    const hook = async () => {
      if (++calls === 1) await hang.waiting;
    };
    return { hang, options: step === "read" ? { read: hook } : { write: hook } };
  }

  test("@t177 leaves no stale peer behind when it lands after a later write, without a successor", async () => {
    const { hang, options } = hanging("write");
    const { tunnel, peers } = harness(() => ({ enforced: true }), 60_000, undefined, {
      ...options,
      peerWriteMs: 20,
    });
    await expect(tunnel.apply(netmapWith(rules(80), 1, ["stale-key"]))).rejects.toThrow("took longer");
    await tunnel.apply(netmapWith(rules(80), 2, ["peer-key"]));
    expect([...peers]).toEqual(["peer-key"]);
    hang.release();
    await Bun.sleep(60);
    // The call that was given up on has added `stale-key`; the tunnel wrote over it.
    expect([...peers]).toEqual(["peer-key"]);
    await tunnel.stop();
  });

  test("@t177 a call given up on while the device is read writes nothing at all", async () => {
    const { hang, options } = hanging("read");
    const { tunnel, peers, events } = harness(() => ({ enforced: true }), 60_000, undefined, {
      ...options,
      peerWriteMs: 20,
    });
    await expect(tunnel.apply(netmapWith(rules(80), 1, ["stale-key"]))).rejects.toThrow("took longer");
    await tunnel.apply(netmapWith(rules(80), 2, ["peer-key"]));
    const written = events.filter((event) => event.startsWith("peers")).length;
    hang.release();
    await Bun.sleep(60);
    expect([...peers]).toEqual(["peer-key"]);
    expect(events.filter((event) => event.startsWith("peers"))).toHaveLength(written);
    await tunnel.stop();
  });
});

describe("@t177 a late call of the old tunnel on the link", () => {
  const oldMap = mapOf("10.64.0.1/32", "10.64.0.2/32", 1);
  const newMap = mapOf("10.64.0.9/32", "10.64.0.8/32", 2);

  /** A link that remembers what was set last, and whose first call of `hang` waits. */
  function memoryLink(hang: "addresses" | "routes" | "dns") {
    const hold = latch();
    const calls = { addresses: 0, routes: 0, dns: 0 };
    const state = { addresses: [] as string[], routes: [] as string[], dns: null as DnsSettings | null };
    const applied: DnsSettings[] = [];
    const arrive = async (step: keyof typeof calls) => {
      if (++calls[step] === 1 && step === hang) await hold.waiting;
    };
    const link = {
      holdForwarding: async () => null,
      syncFilter: async () => ({ enforced: true }),
      setUp: async () => {},
      syncAddresses: async (_: string, desired: string[]) => {
        await arrive("addresses");
        state.addresses = [...desired];
        return { added: [], removed: [] };
      },
      syncRoutes: async (_: string, desired: string[]) => {
        await arrive("routes");
        state.routes = [...desired];
        return { added: [], removed: [] };
      },
      // One resolver per tunnel address, as on Linux; a port of its own tells whose it is.
      resolverEndpoint: (ipv4: string) => ({
        address: "127.0.0.1",
        port: ipv4 === "10.64.0.9" ? 45354 : 45353,
      }),
      configureDns: async (_: string, settings: DnsSettings) => {
        await arrive("dns");
        state.dns = settings;
        applied.push(settings);
        return { routed: true, searched: true };
      },
      revertDns: async () => {},
      remove: async () => {},
    } as unknown as LinkBackend;
    return { link, state, applied, calls, release: hold.release };
  }

  for (const step of ["addresses", "routes", "dns"] as const) {
    test(`@t177 the successor puts ${step} right again without a new netmap`, async () => {
      const { link, state, applied, calls, release } = memoryLink(step);
      const { tunnel: old, make } = harness(() => ({ enforced: true }), 60_000, undefined, {
        link,
        dns: true,
        stopWaitMs: 20,
      });
      const applying = old.apply(oldMap);
      await until(() => calls[step] === 1);
      await old.stop();
      const fresh = make();
      await fresh.apply(newMap);
      // Whatever the successor set, the old call is the last to arrive.
      release();
      await applying;
      await until(() =>
        step === "addresses"
          ? state.addresses.join() === "10.64.0.9/32"
          : step === "routes"
            ? state.routes.join() === "10.64.0.8/32"
            : state.dns?.port === 45354 && applied.length >= 3,
      );
      expect(state.addresses).toEqual(["10.64.0.9/32"]);
      expect(state.routes).toEqual(["10.64.0.8/32"]);
      expect(state.dns?.port).toBe(45354);
      await fresh.stop();
    });
  }
});

describe("@t177 the interface of a tunnel that a newer one holds", () => {
  test("@t177 unwind removes it where no other tunnel holds it", async () => {
    const { tunnel, link, removed } = harness(() => ({ enforced: true }));
    await unwind({ tunnel, linkName: "wave0" }, link, () => {});
    expect(removed).toEqual(["wave0"]);
  });

  test("@t177 unwind leaves it to the tunnel that holds it", async () => {
    const { tunnel, make, link, removed } = harness(() => ({ enforced: true }));
    const fresh = make();
    const said: string[] = [];
    await unwind({ tunnel, linkName: "wave0" }, link, (line) => said.push(line));
    expect(removed).toEqual([]);
    expect(said).toContain("not removing wave0 after a failed start: a newer tunnel holds it");
    // Once that one is stopped too, nothing holds it and it goes.
    await fresh.stop();
    await unwind({ linkName: "wave0" }, link, () => {});
    expect(removed).toEqual(["wave0"]);
  });

  test("@t177 unwind of a start that never made a tunnel leaves a running one's interface", async () => {
    const { tunnel, link, removed } = harness(() => ({ enforced: true }));
    await unwind({ linkName: "wave0" }, link, () => {});
    expect(removed).toEqual([]);
    await tunnel.stop();
  });
});

describe("@t177 the retry after a netmap whose write failed", () => {
  test("@t177 brings the addresses, routes and local services too", async () => {
    let writes = 0;
    const { tunnel, linked } = harness(() => ({ enforced: true }), 5, undefined, {
      write: async () => {
        if (++writes === 1) throw new Error("uapi: broken pipe");
      },
    });
    const { seen, stand } = listeners();
    Object.assign(tunnel, { localListeners: stand });
    await expect(tunnel.apply(netmapWith(rules(80)))).rejects.toThrow("broken pipe");
    // `apply` did not get that far.
    expect(seen.reconciled).toBe(0);
    expect(linked).toEqual([]);
    await until(() => seen.reconciled > 0);
    expect(linked).toEqual(["up", "addresses", "routes"]);
    await tunnel.stop();
  });

  test("@t177 does not do it twice once it is in", async () => {
    let writes = 0;
    const { tunnel, linked } = harness(() => ({ enforced: true }), 5, undefined, {
      write: async () => {
        if (++writes === 1) throw new Error("uapi: broken pipe");
      },
    });
    await expect(tunnel.apply(netmapWith(rules(80)))).rejects.toThrow("broken pipe");
    await until(() => linked.length > 0);
    await Bun.sleep(40);
    expect(linked).toEqual(["up", "addresses", "routes"]);
    await tunnel.stop();
  });
});

describe("@t177 writeAgain and the retry of the filter", () => {
  test("@t177 a stop between asking and the turn: the work is not done", async () => {
    const { tunnel } = harness(() => ({ enforced: true }), 60_000, undefined, { stopWaitMs: 20 });
    const blocked = latch();
    const turn = inside(tunnel).inTurn(() => blocked.waiting);
    let ran = false;
    inside(tunnel).writeAgain(async () => {
      ran = true;
    });
    await tunnel.stop();
    blocked.release();
    await turn;
    await Bun.sleep(10);
    expect(ran).toBe(false);
  });

  test("@t177 asked after the stop, it does not even queue a turn", async () => {
    const { tunnel } = harness(() => ({ enforced: true }));
    await tunnel.stop();
    const before = inside(tunnel).configuring;
    let ran = false;
    inside(tunnel).writeAgain(async () => {
      ran = true;
    });
    expect(inside(tunnel).configuring).toBe(before);
    await Bun.sleep(10);
    expect(ran).toBe(false);
  });

  test("@t177 a retry that fails is tried again, and the policy comes in", async () => {
    let calls = 0;
    const { tunnel, events, logged } = harness(() => {
      if (++calls === 2) throw new Error("nft: resource busy");
      return calls === 1 ? { enforced: false, reason: "lock", forwarding: "held" } : { enforced: true };
    });
    await tunnel.apply(netmapWith(rules(80)));
    await until(() => events.includes("filter 80 true"));
    expect(logged.some((line) => line.includes("policy retry failed: nft: resource busy"))).toBe(true);
    expect(calls).toBe(3);
    await tunnel.stop();
  });

  test("@t177 a failure that arrives after the stop sets no retry", async () => {
    const hold = latch();
    let writes = 0;
    const { tunnel } = harness(() => ({ enforced: true }), 5, undefined, {
      stopWaitMs: 20,
      write: async () => {
        if (++writes === 1) {
          await hold.waiting;
          throw new Error("wireguard-go hung up");
        }
      },
    });
    const applying = tunnel.apply(netmapWith(rules(80)));
    await until(() => writes === 1);
    await tunnel.stop();
    hold.release();
    await expect(applying).rejects.toThrow("hung up");
    // The failed write asks for a retry; a stopped tunnel does not make one.
    expect(inside(tunnel).filterRetry).toBeUndefined();
  });
});

describe("@t177 configureDevice of a tunnel that is being stopped", () => {
  test("@t177 entered after the stop, it reads and writes nothing", async () => {
    const slow = latch();
    let peersSet = 0;
    let reads = 0;
    const { tunnel, peers, linked } = harness(
      () => ({ enforced: true }),
      60_000,
      async () => {
        if (++peersSet === 2) await slow.waiting;
      },
      { read: () => void reads++ },
    );
    await tunnel.apply(netmapWith(rules(80), 1, ["peer-key"]));
    const linkedBefore = linked.length;
    const applying = tunnel.apply(netmapWith(rules(80), 2, ["other-key"]));
    await until(() => peersSet === 2);
    await tunnel.stop();
    const before = reads;
    slow.release();
    await applying;
    // Not even what the netmap takes away: the stop has the gate, not this netmap.
    expect(reads).toBe(before);
    expect([...peers]).toEqual(["peer-key"]);
    expect(linked).toHaveLength(linkedBefore);
  });

  test("@t177 a take-away that fails during the stop writes no filter", async () => {
    const hold = latch();
    let writes = 0;
    const { tunnel, events } = harness(() => ({ enforced: true }), 60_000, undefined, {
      stopWaitMs: 20,
      write: async () => {
        if (++writes === 2) {
          await hold.waiting;
          throw new Error("wireguard-go hung up");
        }
      },
    });
    await tunnel.apply(netmapWith(rules(80), 1, ["peer-key"]));
    const applying = tunnel.apply(netmapWith(rules(443), 2, ["other-key"]));
    await until(() => writes === 2);
    await tunnel.stop();
    hold.release();
    await expect(applying).rejects.toThrow("hung up");
    expect(events.filter((event) => event.startsWith("filter"))).toEqual(["filter 80 true"]);
  });
});

describe("@t177 a netmap that arrives while the tunnel is being stopped", () => {
  test("@t177 after the stop, it is not even taken", async () => {
    let peersSet = 0;
    const { tunnel } = harness(
      () => ({ enforced: true }),
      60_000,
      async () => void peersSet++,
    );
    await tunnel.apply(netmapWith(rules(80), 1));
    await tunnel.stop();
    const before = peersSet;
    await tunnel.apply(netmapWith(rules(443), 2));
    expect(peersSet).toBe(before);
    expect(tunnel.currentNetmap()?.version).toBe(1);
  });

  /** One step of the link hangs while the tunnel is stopped; nothing after it is done. */
  const steps = [
    { step: "setUp", dns: false, expected: ["up"] },
    { step: "addresses", dns: false, expected: ["up", "addresses"] },
    { step: "routes", dns: true, expected: ["up", "addresses", "routes"] },
  ] as const;
  for (const { step, dns, expected } of steps) {
    test(`@t177 stopped during ${step}, it goes no further`, async () => {
      const hold = latch();
      let reached = false;
      const { tunnel, linked } = harness(() => ({ enforced: true }), 60_000, undefined, {
        dns,
        [step]: async () => {
          reached = true;
          await hold.waiting;
        },
      });
      const applying = tunnel.apply(netmapWith(rules(80)));
      await until(() => reached);
      await tunnel.stop();
      hold.release();
      await applying;
      await Bun.sleep(30);
      expect(linked).toEqual([...expected]);
    });
  }
});

describe("@t177 the local services of a tunnel that is stopped", () => {
  test("@t177 are not reconciled after the stop", async () => {
    const { tunnel } = harness(() => ({ enforced: true }));
    const { seen, stand } = listeners();
    Object.assign(tunnel, { localListeners: stand });
    await tunnel.apply(netmapWith(rules(80)));
    await tunnel.stop();
    const before = seen.reconciled;
    await tunnel.updateLocalServices([{ name: "web", localUrl: "http://127.0.0.1:8080" }]);
    expect(seen.reconciled).toBe(before);
  });

  test("@t177 are closed by the stop, once, even when it is asked twice", async () => {
    const { tunnel } = harness(() => ({ enforced: true }));
    const { seen, stand } = listeners();
    Object.assign(tunnel, { localListeners: stand });
    await tunnel.apply(netmapWith(rules(80)));
    await Promise.all([tunnel.stop(), tunnel.stop()]);
    expect(seen.closed).toBe(1);
  });
});
