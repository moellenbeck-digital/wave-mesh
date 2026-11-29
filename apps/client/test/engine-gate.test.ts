import { describe, expect, test } from "bun:test";
import type { FilterRule, Netmap } from "@wave/proto";
import { holdUntilShut, Tunnel, unwind } from "../src/engine.ts";
import type { FilterResult, LinkBackend } from "../src/link.ts";
import { LinuxLink } from "../src/link-linux.ts";
import type { IptablesNetfilter, IptablesTool } from "../src/netfilter.ts";
import type { Profile } from "../src/state.ts";
import type { SetDeviceRequest } from "../src/wgctl.ts";

/** The engine's side of failing closed: order, peers and retries. */

const rules = (port: number): FilterRule[] => [
  { src: ["10.64.0.2/32"], dst: ["10.64.0.1/32"], ports: [{ proto: "tcp", from: port, to: port }] },
];

const peerWith = (nodeKey: string) => ({
  id: nodeKey,
  nodeKey,
  discoKey: "d",
  candidates: [],
  allowedIps: ["10.64.0.2/32"],
});

const netmapWith = (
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

function harness(
  answers: () => FilterResult | Promise<FilterResult>,
  retryMs = 5,
  setPeers: () => Promise<void> = async () => {},
  options: {
    hold?: () => string | null | Promise<string | null>;
    read?: () => void | Promise<void>;
    stopWaitMs?: number;
    /** How long a stop stays at it, and how soon it tries again; short here. */
    stopDeadlineMs?: number;
    stopRetryMs?: number;
    peerWriteMs?: number;
    write?: () => void | Promise<void>;
    /** Serve names; off unless a test is about them. */
    dns?: boolean;
    /** Instead of the link of this harness, whose gate and events then stay empty. */
    link?: LinkBackend;
  } = {},
) {
  const events: string[] = [];
  const logged: string[] = [];
  const peers = new Set<string>();
  /** What the link was asked for besides the gate and the filter. */
  const linked: string[] = [];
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
    setUp: async () => void linked.push("up"),
    syncAddresses: async () => {
      linked.push("addresses");
      return { added: [], removed: [] };
    },
    syncRoutes: async () => {
      linked.push("routes");
      return { added: [], removed: [] };
    },
    revertDns: async () => void linked.push("revert dns"),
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
    );
  return { tunnel: make(), make, link, events, logged, linked, peers, gate };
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
    // The netmap writes no peer any more once the tunnel is being stopped.
    expect(events).toEqual(["filter 80 true", "hold"]);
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
    await until(() => events.length === 3);
    expect(events).toEqual(["hold", "filter 80 true", "hold"]);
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
  async function downAndUp() {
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
      { stopWaitMs: 20 },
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
    const { waiting, release } = latch();
    let writes = 0;
    const { tunnel, make, events, gate, logged } = harness(() => ({ enforced: true }), 60_000, undefined, {
      stopWaitMs: 20,
      write: async () => {
        if (++writes > 1) return;
        await waiting;
        throw new Error("wireguard-go hung up");
      },
    });
    // Stuck in the write of the peers: a stopped tunnel starts no new one.
    const applying = tunnel.apply(netmapWith(rules(80)));
    await until(() => writes === 1);
    await tunnel.stop();
    const fresh = make();
    await fresh.apply(netmapWith(rules(443), 2));
    release();
    await expect(applying).rejects.toThrow("hung up");
    await Bun.sleep(30);
    expect(events.filter((event) => event === "hold")).toHaveLength(1);
    expect(logged).toContain("not shutting forwarding from wave0: a newer tunnel owns it");
    expect(gate.open).toBe(true);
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

/** Something that waits until it is let go. */
function latch() {
  let release = () => {};
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { waiting, release };
}

/** @t172 What #174 left open: stopping, a netmap that finishes late, removals and the successor. */
describe("@t172 a netmap still under way when the tunnel is stopped", () => {
  test("adds no peer and touches neither addresses nor routes", async () => {
    const { waiting, release } = latch();
    let asked = false;
    const { tunnel, events, linked, peers } = harness(
      async () => {
        asked = true;
        await waiting;
        return { enforced: true };
      },
      60_000,
      undefined,
      { stopWaitMs: 20 },
    );
    const applying = tunnel.apply(netmapWith(rules(80)));
    await until(() => asked);
    await tunnel.stop();
    release();
    await applying;
    await Bun.sleep(30);
    expect(peers.size).toBe(0);
    expect(events).not.toContain("peers 1");
    expect(linked).toEqual([]);
  });

  // The listeners for local services serve until the gate is shut, and they
  // check the policy themselves.
  test("a netmap arriving during the stop still reaches the local services", async () => {
    const { waiting, release } = latch();
    let shutting = false;
    const { tunnel, events } = harness(() => ({ enforced: true }), 60_000, undefined, {
      hold: async () => {
        shutting = true;
        await waiting;
        return null;
      },
    });
    const policies: number[] = [];
    Object.assign(tunnel, {
      localListeners: {
        policy: (netmap: { version: number }) => void policies.push(netmap.version),
        reconcile: async () => {},
        close: async () => {},
      },
    });
    await tunnel.apply(netmapWith(rules(80)));
    const stopping = tunnel.stop();
    await until(() => shutting);
    const written = events.length;
    await tunnel.apply(netmapWith(rules(443), 2));
    expect(policies).toEqual([1, 2]);
    expect(events).toHaveLength(written);
    release();
    await stopping;
  });

  test("stopped while the device is read, it writes neither filter nor peer", async () => {
    const { waiting, release } = latch();
    let reading = false;
    const { tunnel, events, peers } = harness(() => ({ enforced: true }), 60_000, undefined, {
      stopWaitMs: 20,
      read: async () => {
        reading = true;
        await waiting;
      },
    });
    const applying = tunnel.apply(netmapWith(rules(80)));
    await until(() => reading);
    await tunnel.stop();
    release();
    await applying;
    await Bun.sleep(30);
    expect(peers.size).toBe(0);
    expect(events.filter((event) => event.startsWith("filter"))).toEqual([]);
  });

  test("still writes what it takes away", async () => {
    let hang = false;
    const { waiting, release } = latch();
    let reading = false;
    const { tunnel, peers } = harness(() => ({ enforced: true }), 60_000, undefined, {
      stopWaitMs: 20,
      read: async () => {
        if (!hang) return;
        reading = true;
        await waiting;
      },
    });
    await tunnel.apply(netmapWith(rules(80)));
    hang = true;
    const applying = tunnel.apply(netmapWith(rules(80), 2, ["other-key"]));
    await until(() => reading);
    await tunnel.stop();
    release();
    await applying;
    expect([...peers]).toEqual([]);
  });

  // The process may end as soon as stop() returns: a callback is lost with it.
  test("a filter that opens the gate after the first shut is shut again before stop() returns", async () => {
    const { waiting, release } = latch();
    let asked = false;
    const { tunnel, events, gate } = harness(
      async () => {
        asked = true;
        await waiting;
        return { enforced: true };
      },
      60_000,
      undefined,
      {
        stopWaitMs: 40,
        hold: () => {
          setTimeout(release, 5);
          return null;
        },
      },
    );
    const applying = tunnel.apply(netmapWith(rules(80)));
    await until(() => asked);
    await tunnel.stop();
    expect(events).toEqual(["hold", "filter 80 true", "hold"]);
    expect(gate.open).toBe(false);
    await applying;
  });

  test("where the gate cannot be shut on stop, the peers are removed", async () => {
    let stopping = false;
    const { tunnel, peers, logged } = harness(() => ({ enforced: true }), 60_000, undefined, {
      hold: () => (stopping ? "xtables lock" : null),
    });
    await tunnel.apply(netmapWith(rules(80)));
    stopping = true;
    await tunnel.stop();
    expect(peers.size).toBe(0);
    expect(logged).toContain("forwarding from wave0 could not be shut (xtables lock); removing all peers");
  });

  test("a second stop is the same stop and does not return before the gate is shut", async () => {
    const { waiting, release } = latch();
    let holds = 0;
    const { tunnel } = harness(() => ({ enforced: true }), 60_000, undefined, {
      hold: async () => {
        if (++holds === 1) await waiting;
        return null;
      },
    });
    await tunnel.apply(netmapWith(rules(80)));
    const returned: string[] = [];
    const first = tunnel.stop().then(() => returned.push("first"));
    await until(() => holds === 1);
    const second = tunnel.stop().then(() => returned.push("second"));
    await Bun.sleep(20);
    expect(returned).toEqual([]);
    release();
    await Promise.all([first, second]);
  });
});

/** @t172 N2: the interface has a newer tunnel while the old one is still at it. */
describe("@t172 the successor of a tunnel that finishes late", () => {
  /** A first tunnel stuck in its filter (80) and stopped; nothing else yet. */
  async function stuck(
    answers: () => FilterResult = () => ({ enforced: true }),
    hold: () => string | null = () => null,
  ) {
    const { waiting, release } = latch();
    let first = true;
    let asked = false;
    const made = harness(
      async () => {
        if (!first) return answers();
        first = false;
        asked = true;
        await waiting;
        return { enforced: true };
      },
      60_000,
      undefined,
      { stopWaitMs: 20, hold },
    );
    const applying = made.tunnel.apply(netmapWith(rules(80)));
    await until(() => asked);
    await made.tunnel.stop();
    return { ...made, applying, release };
  }

  test("writes its own policy over the one the old tunnel put there late", async () => {
    const { make, events, gate, applying, release } = await stuck();
    const fresh = make();
    await fresh.apply(netmapWith(rules(443), 2));
    release();
    await applying;
    await Bun.sleep(30);
    expect(events.filter((event) => event.startsWith("filter")).at(-1)).toBe("filter 443 true");
    expect(gate.open).toBe(true);
    await fresh.stop();
  });

  test("takes away a peer the old tunnel wrote late", async () => {
    const { waiting, release } = latch();
    let writes = 0;
    const { tunnel, make, peers } = harness(() => ({ enforced: true }), 60_000, undefined, {
      stopWaitMs: 20,
      write: async () => {
        if (++writes === 1) await waiting;
      },
    });
    const applying = tunnel.apply(netmapWith(rules(80), 1, ["gone-key"]));
    await until(() => writes === 1);
    await tunnel.stop();
    const fresh = make();
    await fresh.apply(netmapWith(rules(443), 2));
    release();
    await applying;
    await Bun.sleep(30);
    expect([...peers]).toEqual(["peer-key"]);
    await fresh.stop();
  });

  test("writes again even when its own filter was under way as the old one landed", async () => {
    const mine = latch();
    let call = 0;
    const old = latch();
    const made = harness(
      async () => {
        const n = ++call;
        if (n === 1) await old.waiting;
        if (n === 2) await mine.waiting;
        return { enforced: true };
      },
      60_000,
      undefined,
      { stopWaitMs: 20 },
    );
    const applying = made.tunnel.apply(netmapWith(rules(80)));
    await until(() => call === 1);
    await made.tunnel.stop();
    const fresh = made.make();
    const applied = fresh.apply(netmapWith(rules(443), 2));
    await until(() => call === 2);
    old.release();
    await applying;
    mine.release();
    await applied;
    await Bun.sleep(30);
    expect(made.events.filter((event) => event === "filter 443 true")).toHaveLength(2);
    await fresh.stop();
  });

  test("without a netmap yet, shuts what the old tunnel opened", async () => {
    const { make, gate, applying, release } = await stuck();
    const fresh = make();
    release();
    await applying;
    await Bun.sleep(30);
    expect(gate.open).toBe(false);
    await fresh.stop();
  });

  test("with its gate shut, shuts it again after the old tunnel opened it", async () => {
    const { make, gate, applying, release } = await stuck(() => ({
      enforced: false,
      reason: "refused",
      forwarding: "held",
    }));
    const fresh = make();
    await fresh.apply(netmapWith(rules(443), 2));
    expect(gate.open).toBe(false);
    release();
    await applying;
    await Bun.sleep(30);
    expect(gate.open).toBe(false);
    await fresh.stop();
  });

  test("does not take its gate for shut when it cannot shut it again", async () => {
    let locked = false;
    const { make, events, applying, release } = await stuck(
      () => (locked ? { enforced: true } : { enforced: false, reason: "refused", forwarding: "held" }),
      () => (locked ? "xtables lock" : null),
    );
    // The same interface; from here on a hold does not get through any more.
    const fresh = make();
    await fresh.apply(netmapWith(rules(443), 2));
    locked = true;
    release();
    await applying;
    await Bun.sleep(30);
    // With the gate possibly open, the policy goes in before the peers come back.
    const removed = events.lastIndexOf("peers 0");
    expect(removed).toBeGreaterThan(0);
    expect(events.slice(removed + 1).find((event) => event !== "hold")).toBe("filter 443 true");
    await fresh.stop();
  });

  test("opens again after a shut of the old tunnel that landed on it", async () => {
    const { waiting, release } = latch();
    let holds = 0;
    const { tunnel, make, gate } = harness(() => ({ enforced: true }), 60_000, undefined, {
      hold: async () => {
        if (++holds === 1) await waiting;
        return null;
      },
    });
    await tunnel.apply(netmapWith(rules(80)));
    const stopping = tunnel.stop();
    await until(() => holds === 1);
    const fresh = make();
    await fresh.apply(netmapWith(rules(443), 2));
    release();
    await stopping;
    await Bun.sleep(30);
    expect(gate.open).toBe(true);
    await fresh.stop();
  });

  test("once it is stopped itself, the old tunnel shuts what it opened late", async () => {
    const { make, gate, applying, release } = await stuck();
    const fresh = make();
    await fresh.apply(netmapWith(rules(443), 2));
    await fresh.stop();
    release();
    await applying;
    await Bun.sleep(30);
    expect(gate.open).toBe(false);
  });

  test("keeps its DNS when the old tunnel is stopped", async () => {
    const { tunnel, make, linked } = harness(() => ({ enforced: true }));
    (tunnel as unknown as { dns: unknown }).dns = { address: "127.0.0.1", port: 53, close: () => {} };
    const fresh = make();
    await tunnel.stop();
    expect(linked).not.toContain("revert dns");
    (fresh as unknown as { dns: unknown }).dns = { address: "127.0.0.1", port: 53, close: () => {} };
    await fresh.stop();
    expect(linked).toContain("revert dns");
  });
});

/** @t172 One test for each place that asks who owns the interface by now. */
describe("@t172 the interface changes hands while the old tunnel is at it", () => {
  /** The first write of the old tunnel fails; the hold that follows hangs while `up` makes a new one. */
  test("a successor that came while a failure was shutting the gate writes over it", async () => {
    const { waiting, release } = latch();
    let holds = 0;
    let writes = 0;
    const { tunnel, make, gate, peers } = harness(() => ({ enforced: true }), 60_000, undefined, {
      stopWaitMs: 20,
      hold: async () => {
        if (++holds === 1) await waiting;
        return null;
      },
      write: () => {
        if (++writes === 1) throw new Error("wireguard-go hung up");
      },
    });
    const applying = tunnel.apply(netmapWith(rules(80)));
    applying.catch(() => {});
    await until(() => holds === 1);
    await tunnel.stop();
    const fresh = make();
    await fresh.apply(netmapWith(rules(443), 2));
    expect(gate.open).toBe(true);
    release();
    await expect(applying).rejects.toThrow("hung up");
    await until(() => gate.open);
    expect([...peers]).toEqual(["peer-key"]);
    await fresh.stop();
  });

  /** A tunnel that is being stopped and cannot shut the gate, so it removes the peers. */
  async function removingAll(at: "read" | "write") {
    const { waiting, release } = latch();
    let stopping = false;
    let held = false;
    const hang = async (here: "read" | "write") => {
      if (here !== at || !stopping || held) return;
      held = true;
      await waiting;
    };
    const made = harness(() => ({ enforced: true }), 60_000, undefined, {
      hold: () => (stopping ? "xtables lock" : null),
      read: () => hang("read"),
      write: () => hang("write"),
    });
    await made.tunnel.apply(netmapWith(rules(80)));
    stopping = true;
    const stopped = made.tunnel.stop();
    await until(() => held);
    const fresh = made.make();
    await fresh.apply(netmapWith(rules(443), 2));
    const before = made.events.length;
    release();
    await stopped;
    await Bun.sleep(30);
    return { ...made, fresh, after: made.events.slice(before) };
  }

  test("removing all peers leaves the device of a successor alone", async () => {
    const { fresh, after, peers } = await removingAll("read");
    expect(after).not.toContain("peers 0");
    expect([...peers]).toEqual(["peer-key"]);
    await fresh.stop();
  });

  test("a removal of all peers that lands on a successor is written over", async () => {
    const { fresh, after, peers } = await removingAll("write");
    // It did land: the write was under way before there was a successor.
    expect(after[0]).toBe("peers 0");
    expect([...peers]).toEqual(["peer-key"]);
    await fresh.stop();
  });

  test("a stopped tunnel writes nothing to a device that has a successor", async () => {
    const { waiting, release } = latch();
    let reading = false;
    const { tunnel, make, events, peers } = harness(() => ({ enforced: true }), 60_000, undefined, {
      stopWaitMs: 20,
      read: async () => {
        if (reading) return;
        reading = true;
        await waiting;
      },
    });
    // Its netmap names none of the successor's peers: written, it would take them away.
    const applying = tunnel.apply(netmapWith(rules(80), 1, ["old-key"]));
    await until(() => reading);
    await tunnel.stop();
    const fresh = make();
    await fresh.apply(netmapWith(rules(443), 2));
    const before = events.length;
    release();
    await applying;
    await Bun.sleep(30);
    expect(events.slice(before)).not.toContain("peers 0");
    expect([...peers]).toEqual(["peer-key"]);
    await fresh.stop();
  });
});

/** @t172 N-1: nothing opens the gate while WireGuard holds what a netmap takes away. */
describe("@t172 what a netmap takes away", () => {
  test("is written before the filter", async () => {
    const { tunnel, events } = harness(() => ({ enforced: true }));
    await tunnel.apply(netmapWith(rules(80)));
    await tunnel.apply(netmapWith(rules(443), 2, []));
    // The last one is the full write that follows every filter, with nothing left to say.
    expect(events.slice(2)).toEqual(["peers 0", "filter 443 true", "peers 0"]);
    await tunnel.stop();
  });

  test("keeps the filter from opening anything for as long as it cannot be written", async () => {
    let broken = false;
    const { tunnel, events, gate, logged } = harness(() => ({ enforced: true }), 5, undefined, {
      write: () => {
        if (broken) throw new Error("wireguard-go hung up");
      },
    });
    await tunnel.apply(netmapWith(rules(80)));
    broken = true;
    await expect(tunnel.apply(netmapWith(rules(443), 2, []))).rejects.toThrow("hung up");
    await Bun.sleep(40);
    expect(gate.open).toBe(false);
    // The port filter follows the netmap, behind the gate, and is not called enforced.
    expect(events.filter((event) => event.startsWith("filter 443"))).toEqual(["filter 443 true kept shut"]);
    expect(logged.filter((line) => line.startsWith("policy written: 1 rule(s)"))).toHaveLength(1);
    expect(logged.filter((line) => line.startsWith("policy enforced"))).toHaveLength(1);
    broken = false;
    await until(() => events.includes("filter 443 true"));
    expect(events[events.indexOf("filter 443 true") - 1]).toBe("peers 0");
    expect(gate.open).toBe(true);
    await tunnel.stop();
  });

  test("where the gate cannot be shut, the filter is written but opens nothing", async () => {
    let failures = 0;
    const { tunnel, events, logged, gate } = harness(() => ({ enforced: true }), 60_000, undefined, {
      hold: () => "xtables lock",
      write: () => {
        if (failures-- > 0) throw new Error("wireguard-go hung up");
      },
    });
    await tunnel.apply(netmapWith(rules(80)));
    // The removal fails, and so does the removal of all peers that follows.
    failures = 2;
    const opened = gate.opened;
    await expect(tunnel.apply(netmapWith(rules(443), 2, []))).rejects.toThrow("hung up");
    expect(events.at(-1)).toBe("filter 443 true kept shut");
    expect(gate.opened).toBe(opened);
    // It was open before and may be still: the log does not claim otherwise.
    expect(logged).toContain(
      "policy written: 1 rule(s); forwarding from the tunnel could not be shut and may be open, " +
        "although the peers are not written",
    );
    expect(logged.some((line) => line.includes("is not opened until"))).toBe(false);
    await tunnel.stop();
  });

  // The gate holds from holdUntilShut(), but the tunnel does not know it: the
  // first netmap finds a peer of an earlier run and can neither take it away
  // nor shut again.
  test("at the start, behind the gate shut before the tunnel, a peer left over keeps it shut", async () => {
    let holds = 0;
    const { tunnel, link, events, gate, peers } = harness(() => ({ enforced: true }), 60_000, undefined, {
      hold: () => (++holds === 1 ? null : "xtables lock"),
      write: () => {
        throw new Error("wireguard-go hung up");
      },
    });
    peers.add("gone-key");
    await holdUntilShut(link, "wave0", () => {});
    await expect(tunnel.apply(netmapWith(rules(443)))).rejects.toThrow("hung up");
    expect(events).toEqual(["hold", "hold", "filter 443 true kept shut"]);
    expect(gate.open).toBe(false);
    expect(gate.opened).toBe(0);
    expect([...peers]).toEqual(["gone-key"]);
    await tunnel.stop();
  });

  // The filter written behind the gate is not the one that opens it: the retry
  // has to write it again, although nothing about the rules has changed.
  test("after one failed removal the next try writes the filter again and opens", async () => {
    let failures = 0;
    const { tunnel, events, gate } = harness(() => ({ enforced: true }), 5, undefined, {
      write: () => {
        if (failures-- > 0) throw new Error("wireguard-go hung up");
      },
    });
    await tunnel.apply(netmapWith(rules(80)));
    failures = 1;
    await expect(tunnel.apply(netmapWith(rules(443), 2, []))).rejects.toThrow("hung up");
    expect(gate.open).toBe(false);
    await until(() => gate.open);
    expect(events.slice(-3)).toEqual(["filter 443 true kept shut", "peers 0", "filter 443 true"]);
    await tunnel.stop();
  });

  test("a shut that fails in between does not forget that the gate is shut", async () => {
    let first = true;
    let holds = 0;
    const { tunnel, gate } = harness(() => ({ enforced: true }), 5, undefined, {
      // Only the first hold gets through; the gate it shut stays shut.
      hold: () => (++holds === 1 ? null : "xtables lock"),
      write: () => {
        first = false;
        throw new Error("wireguard-go hung up");
      },
    });
    await expect(tunnel.apply(netmapWith(rules(80)))).rejects.toThrow("hung up");
    expect(first).toBe(false);
    await until(() => holds >= 4);
    expect(gate.open).toBe(false);
    expect(gate.opened).toBe(1);
    await tunnel.stop();
  });

  test("a filter that reports the gate open is not preceded by the peers next time", async () => {
    let call = 0;
    const { tunnel, events } = harness(
      () => {
        call++;
        if (call === 1) return { enforced: false, reason: "x", forwarding: "held" };
        if (call === 2) return { enforced: false, reason: "x", forwarding: "open" };
        return { enforced: true };
      },
      5,
      undefined,
      { hold: () => "xtables lock" },
    );
    await tunnel.apply(netmapWith(rules(80)));
    await until(() => events.includes("filter 80 true"));
    const removed = events.indexOf("peers 0");
    expect(removed).toBeGreaterThan(0);
    expect(events.slice(removed + 1).find((event) => event !== "hold")).toBe("filter 80 true");
    await tunnel.stop();
  });
});

/** @t172 The same engine on the real Linux link, with iptables tools that keep their chains. */
describe("@t172 the gate on a Linux link with iptables", () => {
  const GATE = "WAVE-GATE-wave0";

  function linux(options: { rules?: () => Promise<void>; refuseShut?: (family: string) => boolean } = {}) {
    /** What was done to the gate, per family, in order. */
    const gate: string[] = [];
    const tool = (family: "v4" | "v6"): IptablesTool => {
      let shut = false;
      return {
        name: family,
        run: async () => ({
          code: 0,
          stdout: shut ? `-N ${GATE}\n-A FORWARD -i wave0 -j ${GATE}\n` : "",
          stderr: "",
        }),
        restore: async (_args, document) => {
          if (document.includes(`-A ${GATE} -j DROP`)) {
            if (options.refuseShut?.(family)) {
              return { code: 4, stdout: "", stderr: "Another app is currently holding the xtables lock." };
            }
            shut = true;
            gate.push(`${family} shut`);
          } else if (document.includes(`-X ${GATE}`)) {
            shut = false;
            gate.push(`${family} open`);
          } else if (family === "v4") await options.rules?.();
          return { code: 0, stdout: "", stderr: "" };
        },
      };
    };
    const netfilter: IptablesNetfilter = { kind: "iptables", v4: tool("v4"), v6: tool("v6") };
    const done = async () => ({ code: 0, stdout: "", stderr: "" });
    const link = new LinuxLink(
      done,
      done,
      done,
      undefined,
      async () => netfilter,
      () => true,
      () => true,
      () => {},
    );
    return { link, gate };
  }

  test("opens both families once the netmap is in", async () => {
    const { link, gate } = linux();
    const { tunnel } = harness(() => ({ enforced: true }), 60_000, undefined, { link });
    await holdUntilShut(link, "wave0", () => {});
    await tunnel.apply(netmapWith(rules(80)));
    expect(gate).toEqual(["v4 shut", "v6 shut", "v4 open", "v6 open"]);
    await tunnel.stop();
  });

  test("a stop while the rules are written: no opening of the gate begins after it", async () => {
    const { waiting, release } = latch();
    let writing = false;
    const { link, gate } = linux({
      rules: async () => {
        writing = true;
        await waiting;
      },
    });
    const { tunnel, logged } = harness(() => ({ enforced: true }), 60_000, undefined, {
      link,
      stopWaitMs: 20,
    });
    await holdUntilShut(link, "wave0", () => {});
    const applying = tunnel.apply(netmapWith(rules(80)));
    await until(() => writing);
    await tunnel.stop();
    release();
    await applying;
    await Bun.sleep(30);
    expect(gate.filter((entry) => entry.endsWith("open"))).toEqual([]);
    // Written all the same, and not called enforced.
    expect(logged).toContain("policy written: 1 rule(s); the tunnel is being stopped");
    expect(logged.some((line) => line.startsWith("policy enforced"))).toBe(false);
  });

  // IPv6 cannot be locked, IPv4 holds from the start: writing the IPv4 rules
  // must not open it while the peer to be removed is still there.
  test("where one family refuses to be shut, the other is not opened", async () => {
    let locked = false;
    const { link, gate } = linux({ refuseShut: (family) => locked && family === "v6" });
    const { tunnel, peers } = harness(() => ({ enforced: true }), 60_000, undefined, {
      link,
      write: () => {
        throw new Error("wireguard-go hung up");
      },
    });
    peers.add("gone-key");
    await holdUntilShut(link, "wave0", () => {});
    locked = true;
    await expect(tunnel.apply(netmapWith(rules(443)))).rejects.toThrow("hung up");
    expect(gate.filter((entry) => entry.endsWith("open"))).toEqual([]);
    expect([...peers]).toEqual(["gone-key"]);
    locked = false;
    await tunnel.stop();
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

/** @t172 A stop stays at a gate that does not hold, until its deadline. */
describe("@t172 a stop while the gate cannot be shut", () => {
  /** A gate that cannot be shut for the first `locked` tries of the stop. */
  async function lockedStop(
    locked: number,
    options: { stopDeadlineMs?: number; hold?: () => Promise<string | null> } = {},
  ) {
    let stopping = false;
    let tries = 0;
    const made = harness(() => ({ enforced: true }), 60_000, undefined, {
      stopDeadlineMs: options.stopDeadlineMs ?? 2_000,
      hold: () => {
        if (!stopping) return null;
        if (options.hold) return options.hold();
        return ++tries <= locked ? "xtables lock" : null;
      },
    });
    await made.tunnel.apply(netmapWith(rules(80)));
    stopping = true;
    return { ...made, tries: () => tries };
  }

  test("tries again until the lock is gone, and ends with the gate shut", async () => {
    const { tunnel, gate, events, tries } = await lockedStop(3);
    await tunnel.stop();
    expect(tries()).toBe(4);
    expect(gate.open).toBe(false);
    expect(events.at(-1)).toBe("hold");
  });

  test("removes the peers with the first try that fails, not at the end", async () => {
    const { tunnel, events, peers, logged } = await lockedStop(3);
    await tunnel.stop();
    expect(peers.size).toBe(0);
    expect(events.slice(events.indexOf("hold"), events.indexOf("hold") + 3)).toEqual([
      "hold",
      "peers 0",
      "hold",
    ]);
    // Said once, however often it is tried.
    expect(logged.filter((line) => line.includes("could not be shut (xtables lock)"))).toHaveLength(1);
  });

  test("gives up at the deadline, with the peers gone, and says so", async () => {
    const { tunnel, peers, logged, tries } = await lockedStop(Number.POSITIVE_INFINITY, {
      stopDeadlineMs: 80,
    });
    const before = Date.now();
    await tunnel.stop();
    expect(Date.now() - before).toBeGreaterThanOrEqual(75);
    expect(tries()).toBeGreaterThan(2);
    expect(peers.size).toBe(0);
    expect(logged).toContain("forwarding from wave0 was not shut in the time a stop has (xtables lock)");
  });

  test("a try that never returns does not keep the peers", async () => {
    const { tunnel, peers } = await lockedStop(0, {
      stopDeadlineMs: 60,
      hold: () => new Promise<string | null>(() => {}),
    });
    await tunnel.stop();
    expect(peers.size).toBe(0);
  });

  test("stops trying once a newer tunnel runs on the interface", async () => {
    const { tunnel, make, gate, peers, tries } = await lockedStop(Number.POSITIVE_INFINITY);
    const stopping = tunnel.stop();
    await until(() => tries() >= 2);
    const fresh = make();
    await fresh.apply(netmapWith(rules(443), 2));
    await stopping;
    const seen = tries();
    await Bun.sleep(30);
    // The successor's own writing over may hold once; no retry follows.
    expect(tries()).toBeLessThanOrEqual(seen + 1);
    expect(gate.open).toBe(true);
    expect([...peers]).toEqual(["peer-key"]);
  });

  test("a netmap that stays unwritten until the deadline costs the peers", async () => {
    const hung = latch();
    let calls = 0;
    const { tunnel, peers, logged } = harness(
      async () => {
        if (++calls > 1) await hung.waiting;
        return { enforced: true };
      },
      60_000,
      undefined,
      { stopWaitMs: 10, stopDeadlineMs: 60 },
    );
    await tunnel.apply(netmapWith(rules(80)));
    const applying = tunnel.apply(netmapWith(rules(443), 2));
    await until(() => calls === 2);
    await tunnel.stop();
    expect(peers.size).toBe(0);
    expect(logged.some((line) => line.startsWith("the netmap is still not written"))).toBe(true);
    hung.release();
    await applying;
  });
});

/** #177: a write of the peers given up on is not forgotten. */
describe("a write of the peers that lands after it was given up on", () => {
  /** The write that adds a second peer hangs past the 20 ms a write gets. */
  async function late(hold: () => string | null = () => null) {
    const hung = latch();
    let hang = false;
    let hung_ = false;
    const made = harness(() => ({ enforced: true }), 60_000, undefined, {
      hold,
      peerWriteMs: 20,
      stopWaitMs: 10,
      stopDeadlineMs: 1_000,
      write: async () => {
        if (!hang) return;
        hang = false;
        hung_ = true;
        await hung.waiting;
      },
    });
    await made.tunnel.apply(netmapWith(rules(80)));
    hang = true;
    await expect(made.tunnel.apply(netmapWith(rules(80), 2, ["peer-key", "late-key"]))).rejects.toThrow(
      "took longer than 20 ms",
    );
    expect(hung_).toBe(true);
    return { ...made, release: hung.release };
  }

  test("stop waits for it, and the peers it brings are taken away again", async () => {
    let locked = false;
    const { tunnel, peers, release } = await late(() => (locked ? "xtables lock" : null));
    locked = true;
    let stopped = false;
    const stopping = tunnel.stop().then(() => {
      stopped = true;
    });
    await Bun.sleep(60);
    expect(stopped).toBe(false);
    locked = false;
    await Bun.sleep(30);
    // The gate holds again, and the write is still not done: stop is not either.
    expect(stopped).toBe(false);
    locked = true;
    release();
    await Bun.sleep(30);
    locked = false;
    await stopping;
    expect(peers.size).toBe(0);
  });

  test("while the tunnel runs, the newest netmap is written over it", async () => {
    const { tunnel, peers, release } = await late();
    // A newer netmap without that peer is in by the time the old write lands.
    await tunnel.apply(netmapWith(rules(80), 3));
    expect([...peers]).toEqual(["peer-key"]);
    release();
    await Bun.sleep(40);
    expect([...peers]).toEqual(["peer-key"]);
    await tunnel.stop();
  });

  test("a device read that returns too late is not followed by a write", async () => {
    const hung = latch();
    let reads = 0;
    const { tunnel, events } = harness(() => ({ enforced: true }), 60_000, undefined, {
      peerWriteMs: 20,
      read: async () => {
        // The second read of the first netmap: the one the full write follows.
        if (++reads === 2) await hung.waiting;
      },
    });
    await expect(tunnel.apply(netmapWith(rules(80)))).rejects.toThrow("took longer than 20 ms");
    const written = () => events.filter((event) => event.startsWith("peers")).length;
    const before = written();
    // Locked out for good measure: only the late read itself could write now.
    (tunnel as unknown as { stopped: boolean }).stopped = true;
    hung.release();
    await Bun.sleep(30);
    expect(written()).toBe(before);
  });
});

/** #177 and F8: what an old tunnel puts on the interface late, its successor takes back. */
describe("the interface of a successor, written to late by the old tunnel", () => {
  /** Old tunnel hung in `call`, stopped; a successor applied; then the old call lands. */
  async function lateCall(call: "syncAddresses" | "syncRoutes" | "configureDns") {
    const hung = latch();
    let asked = false;
    /** What the system was told last, per call. */
    const system: Record<string, string> = {};
    const made = harness(() => ({ enforced: true }), 60_000, undefined, { dns: true, stopWaitMs: 10 });
    const link = made.link as unknown as Record<string, unknown>;
    const told = async (name: string, value: string) => {
      if (name === call && !asked) {
        asked = true;
        await hung.waiting;
      }
      system[name] = value;
    };
    link.syncAddresses = async (_iface: string, wanted: string[]) => {
      await told("syncAddresses", wanted.join());
      return { added: [], removed: [] };
    };
    link.syncRoutes = async (_iface: string, wanted: string[]) => {
      await told("syncRoutes", wanted.join());
      return { added: [], removed: [] };
    };
    link.resolverEndpoint = () => ({ address: "127.0.0.1", port: 53 });
    link.configureDns = async (_iface: string, settings: { suffixes: string[] }) => {
      await told("configureDns", settings.suffixes[0] as string);
      return { routed: true, searched: true };
    };
    // A resolver that is already up, so that no port is bound.
    const serving = (tunnel: Tunnel): Tunnel => {
      const dns = { address: "127.0.0.1", port: 53, update: () => {}, close: () => {} };
      Object.assign(tunnel as object, { dns });
      return tunnel;
    };
    const netmapOf = (zone: string, address: string, version: number) => {
      const netmap = netmapWith(rules(80), version);
      netmap.self.addresses = [address];
      netmap.dns.suffix = zone;
      netmap.peers[0] = { ...netmap.peers[0], allowedIps: [address.replace(/\d+\//, "9/")] } as never;
      return netmap;
    };
    serving(made.tunnel);
    const applying = made.tunnel.apply(netmapOf("old.internal", "10.64.0.1/32", 1));
    await until(() => asked);
    await made.tunnel.stop();
    const fresh = serving(made.make());
    await fresh.apply(netmapOf("new.internal", "10.65.0.1/32", 2));
    hung.release();
    await applying;
    await Bun.sleep(40);
    return { system, fresh };
  }

  test("its names are written again after the old tunnel's late DNS call", async () => {
    const { system, fresh } = await lateCall("configureDns");
    expect(system.configureDns).toBe("new.internal");
    await fresh.stop();
  });

  test("its addresses are set again after the old tunnel set its own late", async () => {
    const { system, fresh } = await lateCall("syncAddresses");
    expect(system.syncAddresses).toBe("10.65.0.1/32");
    await fresh.stop();
  });

  test("its routes are set again after the old tunnel set its own late", async () => {
    const { system, fresh } = await lateCall("syncRoutes");
    expect(system.syncRoutes).toBe("10.65.0.9/32");
    await fresh.stop();
  });

  test("a failed start of the old one does not remove the successor's interface", async () => {
    const { tunnel, make, link } = harness(() => ({ enforced: true }));
    const removed: string[] = [];
    (link as unknown as Record<string, unknown>).remove = async (name: string) => void removed.push(name);
    const fresh = make();
    await unwind({ linkName: "wave0", tunnel }, link, () => {});
    expect(removed).toEqual([]);
    await fresh.stop();
    // Nobody runs on it any more: now it goes.
    await unwind({ linkName: "wave0", tunnel }, link, () => {});
    expect(removed).toEqual(["wave0"]);
  });
});

/** Review of #176: checks that no test would have missed. */
describe("a tunnel that has been stopped sets nothing up", () => {
  const listeners = () => {
    const calls: string[] = [];
    return {
      calls,
      fake: {
        policy: () => {},
        reconcile: async () => void calls.push("reconcile"),
        close: async () => void calls.push("close"),
      },
    };
  };

  test("the local services are closed with it, and not set up again", async () => {
    const { tunnel } = harness(() => ({ enforced: true }));
    const { calls, fake } = listeners();
    Object.assign(tunnel, { localListeners: fake });
    await tunnel.apply(netmapWith(rules(80)));
    expect(calls).toEqual(["reconcile"]);
    await tunnel.stop();
    expect(calls).toEqual(["reconcile", "close"]);
    await tunnel.updateLocalServices([{ name: "app", localUrl: "http://127.0.0.1:3000" }]);
    expect(calls).toEqual(["reconcile", "close"]);
  });

  test("a netmap after the stop is not taken over, and no peer is told to the socket", async () => {
    let told = 0;
    const { tunnel, linked } = harness(
      () => ({ enforced: true }),
      60_000,
      async () => void told++,
    );
    await tunnel.apply(netmapWith(rules(80)));
    await tunnel.stop();
    const before = linked.length;
    await tunnel.apply(netmapWith(rules(443), 2));
    expect(tunnel.currentNetmap()?.version).toBe(1);
    expect(told).toBe(1);
    expect(linked).toHaveLength(before);
  });

  test.each([
    ["up", []],
    ["addresses", ["up"]],
    ["routes", ["up", "addresses"]],
    ["dns", ["up", "addresses", "routes"]],
  ])("stopped before %s, it goes no further", async (step, done) => {
    const hung = latch();
    let asked = false;
    const made = harness(() => ({ enforced: true }), 60_000, undefined, { dns: true, stopWaitMs: 10 });
    const link = made.link as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
    const steps = ["up", "addresses", "routes", "dns"];
    const reached: string[] = [];
    // The call before `step` hangs while the tunnel is stopped.
    const hang = steps.indexOf(step) - 1;
    const call = (name: string) => async () => {
      if (steps.indexOf(name) === hang) {
        asked = true;
        await hung.waiting;
      }
      reached.push(name);
      return { added: [], removed: [], routed: true, searched: true };
    };
    link.setUp = call("up");
    link.syncAddresses = call("addresses");
    link.syncRoutes = call("routes");
    link.configureDns = call("dns");
    Object.assign(link, { resolverEndpoint: () => ({ address: "127.0.0.1", port: 53 }) });
    Object.assign(made.tunnel, {
      dns: { address: "127.0.0.1", port: 53, update: () => {}, close: () => {} },
    });
    // Before the first of them: the filter hangs.
    if (hang < 0) {
      Object.assign(link, {
        syncFilter: async () => {
          asked = true;
          await hung.waiting;
          return { enforced: true };
        },
      });
    }
    const applying = made.tunnel.apply(netmapWith(rules(80)));
    await until(() => asked);
    await made.tunnel.stop();
    hung.release();
    await applying;
    expect(reached).toEqual(done);
  });

  test("a retry that fails without asking for the next one is tried again", async () => {
    let calls = 0;
    const { tunnel, events, logged } = harness(() => {
      calls++;
      if (calls === 1) return { enforced: false, reason: "lock", forwarding: "held" };
      if (calls === 2) throw new Error("nft went away");
      return { enforced: true };
    });
    await tunnel.apply(netmapWith(rules(80)));
    await until(() => events.includes("filter 80 true"));
    expect(calls).toBe(3);
    expect(logged).toContain("policy retry failed: nft went away");
    await tunnel.stop();
  });
});

/** Review of #176, listed on #177: the remaining checks, and what a retry catches up on. */
describe("a stopped tunnel retries and reads nothing", () => {
  test("a netmap stopped before the device is touched does not read it", async () => {
    const hung = latch();
    let asked = false;
    let reads = 0;
    const { tunnel } = harness(
      () => ({ enforced: true }),
      60_000,
      async () => {
        asked = true;
        await hung.waiting;
      },
      { read: () => void reads++ },
    );
    const applying = tunnel.apply(netmapWith(rules(80)));
    await until(() => asked);
    await tunnel.stop();
    const before = reads;
    hung.release();
    await applying;
    expect(reads).toBe(before);
  });

  test("a takeaway that fails after the stop writes no filter and sets no retry", async () => {
    const hung = latch();
    let writing = false;
    let fail = false;
    const { tunnel, events } = harness(() => ({ enforced: true }), 60_000, undefined, {
      stopWaitMs: 10,
      write: async () => {
        if (!fail) return;
        writing = true;
        await hung.waiting;
        throw new Error("wireguard-go hung up");
      },
    });
    await tunnel.apply(netmapWith(rules(80)));
    fail = true;
    const applying = tunnel.apply(netmapWith(rules(443), 2, []));
    applying.catch(() => {});
    await until(() => writing);
    await tunnel.stop();
    fail = false;
    hung.release();
    await expect(applying).rejects.toThrow("hung up");
    await Bun.sleep(20);
    expect(events.filter((event) => event.startsWith("filter 443"))).toEqual([]);
    expect((tunnel as unknown as { filterRetry?: unknown }).filterRetry).toBeUndefined();
  });

  test("a writing over that waited for its turn does nothing once stopped", async () => {
    const hung = latch();
    let holds = 0;
    const { tunnel } = harness(() => ({ enforced: true }), 60_000, undefined, {
      stopWaitMs: 10,
      hold: () => {
        holds++;
        return null;
      },
    });
    // Something else holds the turn; no netmap yet, so a writing over would shut.
    Object.assign(tunnel as object, { configuring: hung.waiting });
    (tunnel as unknown as { writeOver: () => void }).writeOver();
    await tunnel.stop();
    const before = holds;
    hung.release();
    await Bun.sleep(20);
    // One more: the stop shutting again behind what finished late. Not two.
    expect(holds).toBe(before + 1);
  });

  test("a retry that gets the peers in sets up what the netmap never reached", async () => {
    let failures = 1;
    const reconciled: number[] = [];
    const { tunnel, linked } = harness(() => ({ enforced: true }), 5, undefined, {
      write: () => {
        if (failures-- > 0) throw new Error("wireguard-go hung up");
      },
    });
    Object.assign(tunnel, {
      localListeners: {
        policy: () => {},
        reconcile: async (_mappings: unknown, netmap: Netmap) => void reconciled.push(netmap.version),
        close: async () => {},
      },
    });
    await expect(tunnel.apply(netmapWith(rules(80)))).rejects.toThrow("hung up");
    expect(linked).toEqual([]);
    await until(() => reconciled.length === 1);
    expect(linked).toEqual(["up", "addresses", "routes"]);
    expect(reconciled).toEqual([1]);
    await tunnel.stop();
  });
});
