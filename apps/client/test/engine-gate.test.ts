import { describe, expect, test } from "bun:test";
import type { FilterRule, Netmap } from "@wave/proto";
import { holdUntilShut, STOP_WAIT_MS, Tunnel } from "../src/engine.ts";
import type { DnsSettings, FilterResult, LinkBackend } from "../src/link.ts";
import type { Profile } from "../src/state.ts";
import type { SetDeviceRequest } from "../src/wgctl.ts";

/** The engine's side of failing closed: order, peers and retries. */

const rules = (port: number): FilterRule[] => [
  { src: ["10.64.0.2/32"], dst: ["10.64.0.1/32"], ports: [{ proto: "tcp", from: port, to: port }] },
];

const peer = (nodeKey = "peer-key", allowedIps = ["10.64.0.2/32"]) => ({
  id: nodeKey,
  nodeKey,
  discoKey: "d",
  candidates: [],
  allowedIps,
});

const netmapWith = (packetFilter: FilterRule[] | undefined, version = 1, peers = [peer()]): Netmap =>
  ({
    version,
    self: {
      ipv4: "10.64.0.1",
      ipv6: "fd7a::1",
      dnsName: "nas.w.internal",
      addresses: ["10.64.0.1/32"],
      candidates: [],
    },
    peers,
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
    stopDeadlineMs?: number;
    stopRetryMs?: number;
    /** A platform that forwards nothing, and has no gate. */
    gateless?: boolean;
    /** Names are served and routed too, with these as the system's side of it. */
    dns?: Pick<LinkBackend, "configureDns" | "revertDns">;
    write?: () => void | Promise<void>;
    read?: () => void | Promise<void>;
    /** Another tunnel's: the same interface, device and record. */
    shared?: { events: string[]; peers: Map<string, string[]> };
    /** How the record names this tunnel's shutting, to tell two tunnels apart. */
    holdEvent?: string;
    /** What the control server is told about the filter. */
    reports?: boolean[];
  } = {},
) {
  const events: string[] = options.shared?.events ?? [];
  const logged: string[] = [];
  /** What `apply` does to the interface after the filter and the peers. */
  const touched: string[] = [];
  /** What WireGuard holds: each peer and the addresses it may send from. */
  const peers = options.shared?.peers ?? new Map<string, string[]>();
  const link = {
    syncFilter: async (_iface: string, wanted: FilterRule[] | null, how?: { keepShut?: boolean }) => {
      const answer = await answers();
      const shut = how?.keepShut ? " shut" : "";
      events.push(`filter ${wanted?.[0]?.ports[0]?.from ?? "none"} ${answer.enforced}${shut}`);
      return answer;
    },
    holdForwarding: options.gateless
      ? undefined
      : async () => {
          events.push(options.holdEvent ?? "hold");
          return options.hold?.() ?? null;
        },
    ...options.dns,
    resolverEndpoint: () => ({ address: "127.0.0.1", port: 0 }),
    setUp: async () => void touched.push("link up"),
    syncAddresses: async () => ({ added: [], removed: [] }),
    syncRoutes: async () => ({ added: [], removed: [] }),
  } as unknown as LinkBackend;
  const wg = {
    getDevice: async () => {
      await options.read?.();
      return {
        privateKey: "key",
        listenPort: 1,
        peers: [...peers].map(([publicKey, allowedIps]) => ({
          publicKey,
          allowedIps,
          persistentKeepalive: 0,
          lastHandshakeSeconds: 0,
        })),
      };
    },
    setDevice: async (update: SetDeviceRequest) => {
      await options.write?.();
      for (const key of update.remove) peers.delete(key);
      for (const entry of update.upsert) peers.set(entry.publicKey, entry.allowedIps);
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
    options.reports &&
      ({
        reportFilter: (report: { enforced: boolean }) => void options.reports?.push(report.enforced),
        close: () => {},
      } as never),
    "wave0",
    link,
    Boolean(options.dns),
    retryMs,
    {
      waitMs: options.stopWaitMs ?? STOP_WAIT_MS,
      // Short: a gate that never holds is stayed at until then.
      deadlineMs: options.stopDeadlineMs ?? 1_000,
      retryMs: options.stopRetryMs ?? 5,
    },
  );
  return { tunnel, events, touched, logged, peers };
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
  function slow(stopWaitMs?: number, stopDeadlineMs?: number) {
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
      { stopWaitMs, stopDeadlineMs },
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
    // The filter was under way; the peers are not written after the stop.
    expect(events).toEqual(["filter 80 true", "hold"]);
  });

  test("stop does not wait without end, and shuts again should the netmap finish after all", async () => {
    const { tunnel, events, logged, release, asked } = slow(20, 80);
    const applying = tunnel.apply(netmapWith(rules(80)));
    await until(asked);
    await tunnel.stop();
    // Shut, but not for certain: the peers go too.
    expect(events).toEqual(["hold", "peers 0"]);
    expect(logged.some((line) => line.startsWith("a netmap is still being written after 20 ms"))).toBe(true);
    release();
    await applying;
    await until(() => events.length === 4);
    expect(events).toEqual(["hold", "peers 0", "filter 80 true", "hold"]);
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

/** A promise to hold something up with, and whether anyone got there. */
function blocker() {
  let release = () => {};
  const done = new Promise<void>((resolve) => {
    release = resolve;
  });
  const state = { reached: false, release: () => release() };
  return Object.assign(state, {
    wait: () => {
      state.reached = true;
      return done;
    },
  });
}

const two = [peer(), peer("gone-key", ["10.64.0.3/32"])];

/** A peer the netmap takes away must be gone before anything is opened for the netmap. */
describe("what a netmap takes away from WireGuard", () => {
  test("is taken before the gate opens", async () => {
    const { tunnel, events, peers } = harness(() => ({ enforced: true }));
    await tunnel.apply(netmapWith(rules(80), 1, two));
    events.length = 0;
    await tunnel.apply(netmapWith(rules(443), 2));
    expect(events).toEqual(["peers 1", "filter 443 true", "peers 1"]);
    expect([...peers.keys()]).toEqual(["peer-key"]);
    await tunnel.stop();
  });

  test("while it cannot be written, no retry opens the gate", async () => {
    let broken = false;
    const { tunnel, events, logged } = harness(() => ({ enforced: true }), 1, undefined, {
      write: () => {
        if (broken) throw new Error("wireguard-go hung up");
      },
    });
    await tunnel.apply(netmapWith(rules(80), 1, two));
    broken = true;
    events.length = 0;
    await expect(tunnel.apply(netmapWith(rules(443), 2))).rejects.toThrow("hung up");
    await until(() => logged.filter((line) => line.startsWith("policy retry failed")).length >= 3);
    // The port filter still follows the netmap, with the gate left as it is: shut.
    const filters = events.filter((event) => event.startsWith("filter"));
    expect(filters.length).toBeGreaterThanOrEqual(3);
    expect(new Set(filters)).toEqual(new Set(["filter 443 true shut"]));
    expect(events[0]).toBe("hold");
    expect(logged).toContain("the peers were not written; nothing is forwarded from wave0 until it is");
    await tunnel.stop();
  });

  test("while it cannot be written, the policy is not called enforced, here or to the server", async () => {
    let broken = false;
    const reports: boolean[] = [];
    const { tunnel, logged } = harness(() => ({ enforced: true }), 1, undefined, {
      reports,
      write: () => {
        if (broken) throw new Error("wireguard-go hung up");
      },
    });
    await tunnel.apply(netmapWith(rules(80), 1, two));
    expect(reports).toEqual([true]);
    broken = true;
    logged.length = 0;
    await expect(tunnel.apply(netmapWith(rules(443), 2))).rejects.toThrow("hung up");
    await until(() => logged.filter((line) => line.startsWith("policy retry failed")).length >= 2);
    expect(logged.filter((line) => line.startsWith("policy enforced"))).toEqual([]);
    expect(logged.filter((line) => line.startsWith("policy written"))).toEqual([
      "policy written: 1 rule(s); forwarding from the tunnel is not opened until the peers are written",
    ]);
    expect(reports).toEqual([true]);
    broken = false;
    await until(() => reports.length === 2);
    expect(logged).toContain("policy enforced: 1 rule(s) let traffic in");
    expect(reports).toEqual([true, true]);
    await tunnel.stop();
  });

  test("once it is written, the gate opens", async () => {
    let failures = 0;
    const { tunnel, events, peers } = harness(() => ({ enforced: true }), 1, undefined, {
      write: () => {
        if (failures-- > 0) throw new Error("wireguard-go hung up");
      },
    });
    await tunnel.apply(netmapWith(rules(80), 1, two));
    failures = 2;
    events.length = 0;
    await expect(tunnel.apply(netmapWith(rules(443), 2))).rejects.toThrow("hung up");
    await until(() => events.includes("filter 443 true"));
    // Not before the write that took the peer away.
    expect(events.indexOf("peers 1")).toBeLessThan(events.indexOf("filter 443 true"));
    expect([...peers.keys()]).toEqual(["peer-key"]);
    await tunnel.stop();
  });

  test("an address a peer loses is taken before the gate opens", async () => {
    const seen: string[][] = [];
    const record: string[] = [];
    const device = new Map<string, string[]>();
    const { tunnel } = harness(
      () => {
        seen.push([...(device.get("peer-key") ?? [])]);
        return { enforced: true };
      },
      5,
      undefined,
      { shared: { events: record, peers: device } },
    );
    await tunnel.apply(netmapWith(rules(80), 1, [peer("peer-key", ["10.64.0.2/32", "10.64.0.9/32"])]));
    await tunnel.apply(netmapWith(rules(443), 2, [peer("peer-key", ["10.64.0.2/32", "10.64.0.4/32"])]));
    // At the filter: the lost address gone, the new one not yet there.
    expect(seen.at(-1)).toEqual(["10.64.0.2/32"]);
    expect(device.get("peer-key")).toEqual(["10.64.0.2/32", "10.64.0.4/32"]);
    await tunnel.stop();
  });
});

describe("a netmap still under way when the tunnel is stopped", () => {
  /** A tunnel whose next read of the device is held up. */
  async function reading(options: { shared?: { events: string[]; peers: Map<string, string[]> } } = {}) {
    const held = blocker();
    let block = false;
    const made = harness(() => ({ enforced: true }), 5, undefined, {
      ...options,
      stopWaitMs: 5,
      holdEvent: "old hold",
      read: () => (block ? held.wait() : undefined),
    });
    await made.tunnel.apply(netmapWith(rules(80), 1, two));
    block = true;
    made.events.length = 0;
    const applying = made.tunnel.apply(
      netmapWith(rules(443), 2, [peer(), peer("new-key", ["10.64.0.4/32"])]),
    );
    await until(() => held.reached);
    return {
      ...made,
      finish: async () => {
        block = false;
        held.release();
        await applying;
      },
    };
  }

  test("takes away what the netmap takes, and writes nothing else", async () => {
    const { tunnel, events, peers, finish } = await reading();
    const stopping = tunnel.stop();
    await Bun.sleep(20);
    await finish();
    await stopping;
    // No filter, which would open the gate, and no new peer.
    expect(events.filter((event) => event !== "old hold")).toEqual(["peers 1"]);
    expect([...peers.keys()]).toEqual(["peer-key"]);
  });

  test("takes nothing from an interface that has a new tunnel", async () => {
    const shared = { events: [] as string[], peers: new Map<string, string[]>() };
    const { tunnel, finish } = await reading({ shared });
    const stopping = tunnel.stop();
    // Only constructed: it has the interface, and has written nothing yet.
    harness(() => ({ enforced: true }), 5, undefined, { shared });
    await stopping;
    shared.events.length = 0;
    await finish();
    await Bun.sleep(30);
    expect(shared.events).toEqual([]);
    expect([...shared.peers.keys()]).toEqual(["peer-key", "gone-key"]);
  });

  /** A tunnel whose next write to the device hangs, and then fails. */
  async function writing(shared?: { events: string[]; peers: Map<string, string[]> }) {
    const held = blocker();
    let block = false;
    const made = harness(() => ({ enforced: true }), 5, undefined, {
      shared,
      stopWaitMs: 5,
      stopDeadlineMs: 60,
      hold: () => "xtables lock",
      holdEvent: "old hold",
      write: async () => {
        if (!block) return;
        // Only the netmap's own write: what removes the peers goes through.
        block = false;
        await held.wait();
        throw new Error("wireguard-go hung up");
      },
    });
    await made.tunnel.apply(netmapWith(rules(80), 1, two));
    block = true;
    const applying = made.tunnel.apply(netmapWith(rules(443), 2));
    applying.catch(() => {});
    await until(() => held.reached);
    return {
      ...made,
      finish: async () => {
        held.release();
        await expect(applying).rejects.toThrow("hung up");
        await Bun.sleep(30);
      },
    };
  }

  test("removes the peers where its gate cannot be shut, and adds none when its write fails late", async () => {
    const { tunnel, peers, finish } = await writing();
    await tunnel.stop();
    expect(peers.size).toBe(0);
    await finish();
    expect(peers.size).toBe(0);
  });

  test("neither shuts nor removes anything of a new tunnel's when its write fails late", async () => {
    const shared = { events: [] as string[], peers: new Map<string, string[]>() };
    const { tunnel, logged, finish } = await writing(shared);
    await tunnel.stop();
    const next = harness(() => ({ enforced: true }), 5, undefined, { shared });
    await next.tunnel.apply(netmapWith(rules(443), 3));
    shared.events.length = 0;
    logged.length = 0;
    await finish();
    expect(shared.events).not.toContain("old hold");
    expect(logged.some((line) => line.includes("removing all peers"))).toBe(false);
    expect([...shared.peers.keys()]).toEqual(["peer-key"]);
    await next.tunnel.stop();
  });

  test("leaves the interface alone", async () => {
    const held = blocker();
    const { tunnel, touched } = harness(
      async () => {
        await held.wait();
        return { enforced: true };
      },
      5,
      undefined,
      { stopWaitMs: 5 },
    );
    const applying = tunnel.apply(netmapWith(rules(80)));
    await until(() => held.reached);
    await tunnel.stop();
    held.release();
    await applying;
    expect(touched).toEqual([]);
  });
});

describe("stopping", () => {
  test("waits on for the late netmap, and has shut behind it when done", async () => {
    const held = blocker();
    const { tunnel, events } = harness(
      async () => {
        await held.wait();
        return { enforced: true };
      },
      5,
      undefined,
      { stopWaitMs: 100 },
    );
    const applying = tunnel.apply(netmapWith(rules(80)));
    await until(() => held.reached);
    // After the first wait, within the stop's time.
    setTimeout(held.release, 150);
    await tunnel.stop();
    // Nothing more may be needed: the process may end here.
    expect(events).toEqual(["hold", "filter 80 true", "hold"]);
    await applying;
  });

  test("asked twice, is one stop", async () => {
    const { tunnel, events } = harness(() => ({ enforced: true }));
    await tunnel.apply(netmapWith(rules(80)));
    events.length = 0;
    const first = tunnel.stop();
    expect(tunnel.stop()).toBe(first);
    await first;
    expect(events).toEqual(["hold"]);
  });
});

/** The last gate left: nothing that outlives the process may keep a peer. */
describe("stopping where forwarding cannot be shut", () => {
  const cannot = () => "xtables lock";

  test("removes the peers, and says so", async () => {
    const { tunnel, peers, logged } = harness(() => ({ enforced: true }), 60_000, undefined, {
      hold: cannot,
    });
    await tunnel.apply(netmapWith(rules(80), 1, two));
    await tunnel.stop();
    expect(peers.size).toBe(0);
    expect(logged).toContain("forwarding from wave0 could not be shut (xtables lock); removing all peers");
  });

  test("removes them although the filter under way ends with forwarding open", async () => {
    const held = blocker();
    let calls = 0;
    const { tunnel, peers } = harness(
      async () => {
        if (++calls === 1) return { enforced: true };
        await held.wait();
        return { enforced: false, reason: "lock", forwarding: "open" };
      },
      60_000,
      undefined,
      { hold: cannot },
    );
    await tunnel.apply(netmapWith(rules(80)));
    const applying = tunnel.apply(netmapWith(rules(443), 2));
    await until(() => held.reached);
    const stopping = tunnel.stop();
    held.release();
    await Promise.all([applying, stopping]);
    expect(peers.size).toBe(0);
  });

  test("removes a revoked peer although stopped while the device was being read", async () => {
    const held = blocker();
    let block = false;
    const { tunnel, peers } = harness(() => ({ enforced: true }), 60_000, undefined, {
      hold: cannot,
      read: () => {
        if (!block) return;
        block = false;
        return held.wait();
      },
    });
    await tunnel.apply(netmapWith(rules(80)));
    block = true;
    const applying = tunnel.apply(netmapWith(rules(80), 2, []));
    await until(() => held.reached);
    const stopping = tunnel.stop();
    held.release();
    await Promise.all([applying, stopping]);
    expect(peers.size).toBe(0);
  });

  test("removes them although stopped while a failed netmap was shutting the gate", async () => {
    const held = blocker();
    let broken = false;
    let first = true;
    const { tunnel, peers } = harness(() => ({ enforced: true }), 60_000, undefined, {
      hold: (() => held.wait().then(cannot)) as never,
      write: () => {
        if (broken && first) {
          first = false;
          throw new Error("wireguard-go hung up");
        }
      },
    });
    await tunnel.apply(netmapWith(rules(80)));
    broken = true;
    const applying = tunnel.apply(netmapWith(rules(80), 2, [peer(), peer("new", ["10.64.0.3/32"])]));
    applying.catch(() => {});
    await until(() => held.reached);
    const stopping = tunnel.stop();
    held.release();
    await Promise.all([expect(applying).rejects.toThrow("hung up"), stopping]);
    expect(peers.size).toBe(0);
  });

  test("removes again what a late netmap still put there", async () => {
    const held = blocker();
    let block = false;
    const { tunnel, peers, events } = harness(() => ({ enforced: true }), 60_000, undefined, {
      hold: cannot,
      stopWaitMs: 100,
      stopRetryMs: 20,
      write: () => {
        if (!block) return;
        block = false;
        return held.wait();
      },
    });
    await tunnel.apply(netmapWith(rules(80)));
    block = true;
    events.length = 0;
    const applying = tunnel.apply(netmapWith(rules(80), 2, [peer(), peer("new", ["10.64.0.3/32"])]));
    await until(() => held.reached);
    // After the first wait, within the stop's time.
    setTimeout(held.release, 150);
    await tunnel.stop();
    await applying;
    // The new peer alone landed after a removal, and goes again.
    expect(events.slice(0, 2)).toEqual(["hold", "peers 0"]);
    expect(events).toContain("peers 1");
    expect(events.slice(events.lastIndexOf("peers 1")).slice(-2)).toEqual(["hold", "peers 0"]);
    expect(peers.size).toBe(0);
  });

  test("where it can be shut, leaves the peers", async () => {
    const { tunnel, peers } = harness(() => ({ enforced: true }));
    await tunnel.apply(netmapWith(rules(80)));
    await tunnel.stop();
    expect(peers.size).toBe(1);
  });
});

/** `down` and `up` while the old tunnel still hangs: the interface is the new one's. */
describe("an interface that has a new tunnel", () => {
  function hung(stopWaitMs = 5) {
    const held = blocker();
    const shared = { events: [] as string[], peers: new Map<string, string[]>() };
    let block = false;
    const old = harness(
      async () => {
        if (block) await held.wait();
        return { enforced: true };
      },
      5,
      undefined,
      { shared, stopWaitMs, holdEvent: "old hold" },
    );
    const start = async () => {
      await old.tunnel.apply(netmapWith(rules(80), 1, two));
      block = true;
      const applying = old.tunnel.apply(netmapWith(rules(81), 2, two));
      await until(() => held.reached);
      // Wrapped: a promise returned bare would be waited for here.
      return { applying };
    };
    const successor = () => harness(() => ({ enforced: true }), 5, undefined, { shared });
    return { old, shared, held, start, successor };
  }

  test("is not shut late by the old one, and gets its own filter and peers again", async () => {
    const { old, shared, held, start, successor } = hung();
    const { applying } = await start();
    await old.tunnel.stop();
    const next = successor();
    await next.tunnel.apply(netmapWith(rules(443), 3));
    shared.events.length = 0;
    held.release();
    await applying;
    await until(() => shared.events.includes("filter 443 true"));
    await Bun.sleep(30);
    // The old filter landed after all; no shutting by the old one. The new one
    // shuts, and writes over it.
    expect(shared.events).toEqual(["filter 81 true", "hold", "filter 443 true", "peers 1"]);
    expect([...shared.peers.keys()]).toEqual(["peer-key"]);
    await next.tunnel.stop();
  });

  test("taken while the old one was still waiting, is not shut by it either", async () => {
    const { old, shared, held, start, successor } = hung(40);
    const { applying } = await start();
    const stopping = old.tunnel.stop();
    const next = successor();
    await next.tunnel.apply(netmapWith(rules(443), 3));
    shared.events.length = 0;
    await stopping;
    expect(shared.events).not.toContain("old hold");
    held.release();
    await applying;
    await Bun.sleep(30);
    expect(shared.events).not.toContain("old hold");
    // Whatever the old one did, the new one ends open with its own policy.
    expect(shared.events.slice(-2)).toEqual(["filter 443 true", "peers 1"]);
    await next.tunnel.stop();
  });

  test("that was stopped again is shut behind the old one's late write", async () => {
    const { old, shared, held, start, successor } = hung();
    const { applying } = await start();
    await old.tunnel.stop();
    const next = successor();
    await next.tunnel.apply(netmapWith(rules(443), 3));
    await next.tunnel.stop();
    shared.events.length = 0;
    held.release();
    await applying;
    await until(() => shared.events.includes("old hold"));
    expect(shared.events).toEqual(["filter 81 true", "old hold"]);
  });

  test("while the old one's shutting fails, keeps its peers", async () => {
    const shutting = blocker();
    const shared = { events: [] as string[], peers: new Map<string, string[]>() };
    const old = harness(() => ({ enforced: true }), 60_000, undefined, {
      shared,
      holdEvent: "old hold",
      hold: (() => shutting.wait().then(() => "xtables lock")) as never,
    });
    await old.tunnel.apply(netmapWith(rules(80)));
    const stopping = old.tunnel.stop();
    await until(() => shutting.reached);
    const next = harness(() => ({ enforced: true }), 5, undefined, { shared });
    await next.tunnel.apply(netmapWith(rules(443), 2));
    shared.events.length = 0;
    shutting.release();
    await stopping;
    await until(() => shared.events.at(-1) === "peers 1");
    expect(shared.events).not.toContain("peers 0");
    await next.tunnel.stop();
  });

  // The old policy lands while the new one is being written: what the new write
  // then remembers as installed is no longer what is there.
  test("writes again although the old one's write landed during its own", async () => {
    const oldFilter = blocker();
    const newFilter = blocker();
    let calls = 0;
    const old = harness(
      async () => {
        await oldFilter.wait();
        return { enforced: true };
      },
      60_000,
      undefined,
      { stopWaitMs: 500, holdEvent: "old hold" },
    );
    const shared = { events: old.events, peers: old.peers };
    const applying = old.tunnel.apply(netmapWith(rules(80)));
    await until(() => oldFilter.reached);
    const stopping = old.tunnel.stop();
    const next = harness(
      async () => {
        if (++calls === 1) await newFilter.wait();
        return { enforced: true };
      },
      60_000,
      undefined,
      { shared },
    );
    const nextApplying = next.tunnel.apply(netmapWith(rules(443), 2));
    await until(() => newFilter.reached);
    oldFilter.release();
    await Promise.all([applying, stopping]);
    newFilter.release();
    await nextApplying;
    await until(() => calls === 2 && shared.events.at(-1) === "peers 1");
    expect(shared.events.slice(-3)).toEqual(["hold", "filter 443 true", "peers 1"]);
    await next.tunnel.stop();
  });

  test("whose gate cannot be shut for that has its peers removed until the policy is in", async () => {
    const { old, held, start } = hung();
    const { applying } = await start();
    await old.tunnel.stop();
    const next = harness(() => ({ enforced: true }), 60_000, undefined, {
      shared: { events: old.events, peers: old.peers },
      hold: () => "xtables lock",
    });
    await next.tunnel.apply(netmapWith(rules(443), 3));
    old.events.length = 0;
    held.release();
    await applying;
    await until(() => old.events.at(-1) === "peers 1" && old.events.length > 2);
    expect(old.events).toEqual(["filter 81 true", "hold", "peers 0", "filter 443 true", "peers 1"]);
    await next.tunnel.stop();
  });
});

/** A held xtables lock: one try is not enough, and there is time for more. */
describe("a stop's tries at a gate that does not hold", () => {
  test("go on until it holds, with the peers gone from the first failure on", async () => {
    let left = 3;
    const seen: number[] = [];
    const made = harness(() => ({ enforced: true }), 60_000, undefined, {
      hold: () => {
        seen.push(made.peers.size);
        return left-- > 0 ? "xtables lock" : null;
      },
    });
    await made.tunnel.apply(netmapWith(rules(80)));
    made.events.length = 0;
    await made.tunnel.stop();
    expect(seen).toEqual([1, 0, 0, 0]);
    expect(made.events.at(-1)).toBe("hold");
    expect(made.logged.filter((line) => line.includes("could not be shut"))).toHaveLength(1);
    expect(made.logged.some((line) => line.includes("in the time a stop has"))).toBe(false);
  });

  test("end with the stop's time, which leaves no peer", async () => {
    let tries = 0;
    const { tunnel, peers, logged } = harness(() => ({ enforced: true }), 60_000, undefined, {
      hold: () => {
        tries++;
        return "xtables lock";
      },
      stopDeadlineMs: 120,
      stopRetryMs: 10,
    });
    await tunnel.apply(netmapWith(rules(80), 1, two));
    const begun = Date.now();
    await tunnel.stop();
    expect(Date.now() - begun).toBeGreaterThanOrEqual(110);
    expect(tries).toBeGreaterThan(2);
    expect(peers.size).toBe(0);
    expect(logged).toContain(
      "forwarding from wave0 was not shut in the time a stop has (xtables lock); it is left without peers",
    );
    const ended = tries;
    await Bun.sleep(40);
    expect(tries).toBe(ended);
  });

  test("are not made where the platform has no gate, which keeps the stop short", async () => {
    const held = blocker();
    let block = false;
    const { tunnel, peers } = harness(
      async () => {
        if (block) await held.wait();
        return { enforced: true };
      },
      60_000,
      undefined,
      { gateless: true, stopWaitMs: 5, stopDeadlineMs: 60_000 },
    );
    await tunnel.apply(netmapWith(rules(80)));
    block = true;
    const applying = tunnel.apply(netmapWith(rules(443), 2));
    await until(() => held.reached);
    await tunnel.stop();
    expect(peers.size).toBe(1);
    held.release();
    await applying;
  });

  test("give up on a try that never returns, and remove the peers", async () => {
    let hang = false;
    const { tunnel, peers } = harness(() => ({ enforced: true }), 60_000, undefined, {
      hold: (() => (hang ? new Promise(() => {}) : null)) as never,
      stopDeadlineMs: 60,
    });
    await tunnel.apply(netmapWith(rules(80), 1, two));
    hang = true;
    await tunnel.stop();
    expect(peers.size).toBe(0);
  });

  test("end where a new tunnel takes the interface, which keeps its peers", async () => {
    const shared = { events: [] as string[], peers: new Map<string, string[]>() };
    const old = harness(() => ({ enforced: true }), 60_000, undefined, {
      shared,
      holdEvent: "old hold",
      hold: () => "xtables lock",
      stopDeadlineMs: 60_000,
    });
    await old.tunnel.apply(netmapWith(rules(80)));
    const stopping = old.tunnel.stop();
    await until(() => shared.events.includes("old hold"));
    const next = harness(() => ({ enforced: true }), 5, undefined, { shared });
    await next.tunnel.apply(netmapWith(rules(443), 2));
    shared.events.length = 0;
    await stopping;
    await until(() => shared.events.at(-1) === "peers 1");
    expect(shared.events).not.toContain("old hold");
    expect(shared.events).not.toContain("peers 0");
    expect([...shared.peers.keys()]).toEqual(["peer-key"]);
    await next.tunnel.stop();
  });

  // The old tunnel's shutting lands while the new one's filter is being written.
  test("that land late, during a new tunnel's own write, are written over", async () => {
    const lateHold = blocker();
    const newFilter = blocker();
    const shared = { events: [] as string[], peers: new Map<string, string[]>() };
    let hang = false;
    const old = harness(() => ({ enforced: true }), 60_000, undefined, {
      shared,
      stopDeadlineMs: 40,
      hold: (() => {
        if (!hang) return null;
        return lateHold.wait().then(() => {
          shared.events.push("old gate shut");
          return null;
        });
      }) as never,
    });
    await old.tunnel.apply(netmapWith(rules(80)));
    hang = true;
    await old.tunnel.stop();
    let calls = 0;
    const next = harness(
      async () => {
        if (++calls === 1) await newFilter.wait();
        return { enforced: true };
      },
      60_000,
      undefined,
      { shared },
    );
    const applying = next.tunnel.apply(netmapWith(rules(443), 2));
    await until(() => newFilter.reached);
    shared.events.length = 0;
    lateHold.release();
    await Bun.sleep(10);
    newFilter.release();
    await applying;
    await until(() => calls === 2 && shared.events.at(-1) === "peers 1");
    expect(shared.events.slice(-3)).toEqual(["hold", "filter 443 true", "peers 1"]);
    await next.tunnel.stop();
  });
});

/** The names are the interface's too: an old tunnel's late call must not have the last word. */
describe("an old tunnel's late DNS call", () => {
  const named = (suffix: string, version: number): Netmap => {
    const netmap = netmapWith(rules(80), version);
    return {
      ...netmap,
      self: { ...netmap.self, services: [] },
      peers: [],
      services: [],
      dns: { suffix, routes: [] },
    } as unknown as Netmap;
  };

  /** What the system was last told, by whichever tunnel. */
  function system() {
    const state = { zone: undefined as string | undefined, calls: [] as string[] };
    /** `held` delays a call before it takes effect, `answered` its return afterwards. */
    const link = (
      name: string,
      held?: () => Promise<void> | undefined,
      answered?: () => Promise<void> | undefined,
    ) => ({
      configureDns: async (_iface: string, dns: DnsSettings) => {
        await held?.();
        state.calls.push(`${name} configure`);
        state.zone = dns.search;
        await answered?.();
        return { routed: true, searched: true };
      },
      revertDns: async () => {
        await held?.();
        state.calls.push(`${name} revert`);
        state.zone = undefined;
      },
    });
    return { state, link };
  }

  test.each([
    ["after the new one's write", false],
    // The new one's has taken effect and not returned yet.
    ["during the new one's write", true],
  ])("is written over: %s", async (_when, during) => {
    const { state, link } = system();
    const late = blocker();
    const own = blocker();
    let first = true;
    const old = harness(() => ({ enforced: true }), 60_000, undefined, {
      stopWaitMs: 5,
      dns: link("old", () => {
        if (!first) return undefined;
        first = false;
        return late.wait();
      }),
    });
    const applying = old.tunnel.apply(named("old.internal", 1));
    await until(() => late.reached);
    await old.tunnel.stop();
    let holdOwn = during;
    const next = harness(() => ({ enforced: true }), 60_000, undefined, {
      dns: link("new", undefined, () => {
        if (!holdOwn) return undefined;
        holdOwn = false;
        return own.wait();
      }),
    });
    const nextApplying = next.tunnel.apply(named("new.internal", 2));
    if (during) await until(() => own.reached);
    else await nextApplying;
    late.release();
    await applying;
    own.release();
    await nextApplying;
    await until(() => state.zone === "new.internal" && state.calls.at(-1) === "new configure");
    await Bun.sleep(20);
    expect(state.zone).toBe("new.internal");
    await next.tunnel.stop();
  });

  test("that takes the names back is answered as well", async () => {
    const { state, link } = system();
    const late = blocker();
    let hold = false;
    const old = harness(() => ({ enforced: true }), 60_000, undefined, {
      dns: link("old", () => (hold ? late.wait() : undefined)),
    });
    await old.tunnel.apply(named("old.internal", 1));
    hold = true;
    const stopping = old.tunnel.stop();
    await until(() => late.reached);
    const next = harness(() => ({ enforced: true }), 60_000, undefined, { dns: link("new") });
    await next.tunnel.apply(named("new.internal", 2));
    late.release();
    await stopping;
    await until(() => state.zone === "new.internal");
    // The last word is the new tunnel's, after the old one's late one.
    expect(state.calls.slice(state.calls.indexOf("old revert") + 1)).toContain("new configure");
    expect(state.calls.at(-1)).toBe("new configure");
    await next.tunnel.stop();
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
