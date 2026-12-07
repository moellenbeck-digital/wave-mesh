import { describe, expect, test } from "bun:test";
import type { CommandResult } from "../src/link.ts";
import { LinuxLink } from "../src/link-linux.ts";
import type { IptablesTool } from "../src/netfilter.ts";
import { harness, netmapWith, until } from "./gate-harness.ts";

/**
 * The gate a tunnel has opened can be shut by something that is not this
 * tunnel: on 07.12.2026 a `wave login` in a connector pod's postStart hook ran
 * a tunnel of its own beside the daemon, and its stop shut `wave-gate-wave0`
 * after the daemon had opened it. The daemon took its filter for installed and
 * never opened the gate again -- every forwarded connection timed out.
 */
describe("a forwarding gate shut behind the tunnel", () => {
  test("is opened on the first netmap of a start with a known peer and no policy", async () => {
    const { tunnel, gate, logged } = harness(() => ({ enforced: true }));
    await tunnel.apply(netmapWith(undefined));
    expect(gate.open).toBe(true);
    expect(logged).toContain("forwarding from wave0 is open: no policy");
  });

  // What the connector's readiness probe reads (health.ts --ready).
  test("the status says whether the gate is open", async () => {
    const { tunnel } = harness(() => ({ enforced: true }));
    expect((await tunnel.snapshot()).forwarding).toBe("shut");
    await tunnel.apply(netmapWith(undefined));
    expect((await tunnel.snapshot()).forwarding).toBe("open");
    await tunnel.stop();
    expect((await tunnel.snapshot()).forwarding).toBe("shut");
  });

  test("is opened again by the next netmap, although the rules did not change", async () => {
    const { tunnel, gate, logged, events } = harness(() => ({ enforced: true }));
    await tunnel.apply(netmapWith(undefined));
    // Another process shuts it.
    gate.open = false;
    await tunnel.apply(netmapWith(undefined, 2));
    expect(gate.open).toBe(true);
    expect(events.filter((event) => event.startsWith("filter"))).toEqual([
      "filter none true",
      "filter none true",
    ]);
    expect(logged.some((line) => line.includes("was shut, though this tunnel's policy holds"))).toBe(true);
  });

  test("is opened again without a netmap, by the tunnel looking now and then", async () => {
    const { tunnel, gate } = harness(
      () => ({ enforced: true }),
      5,
      async () => {},
      { gateCheckMs: 10 },
    );
    await tunnel.apply(netmapWith(undefined));
    gate.open = false;
    await until(() => gate.open);
    await tunnel.stop();
  });

  test("an unchanged netmap with the gate open costs no filter write", async () => {
    const { tunnel, events } = harness(() => ({ enforced: true }));
    await tunnel.apply(netmapWith(undefined));
    await tunnel.apply(netmapWith(undefined, 2));
    expect(events.filter((event) => event.startsWith("filter"))).toEqual(["filter none true"]);
  });

  test("is opened again by the next tunnel of the same profile after a restart", async () => {
    const { tunnel, make, gate, link, logged } = harness(() => ({ enforced: true }));
    await tunnel.apply(netmapWith(undefined));
    await tunnel.stop();
    expect(gate.open).toBe(false);
    // What the daemon's start and holdUntilShut do before the new tunnel exists.
    await link.holdForwarding?.("wave0");
    const again = make();
    await again.apply(netmapWith(undefined));
    expect(gate.open).toBe(true);
    expect(logged.filter((line) => line === "forwarding from wave0 is open: no policy")).toHaveLength(2);
    await again.stop();
  });

  test("a stopped tunnel does not open it again", async () => {
    const { tunnel, gate } = harness(
      () => ({ enforced: true }),
      5,
      async () => {},
      { gateCheckMs: 5 },
    );
    await tunnel.apply(netmapWith(undefined));
    await tunnel.stop();
    await Bun.sleep(30);
    expect(gate.open).toBe(false);
  });
});

describe("whether the gate stands, asked of Linux", () => {
  const answer = (code: number, stderr = ""): CommandResult => ({ code, stdout: "", stderr });

  const nftLink = (result: CommandResult, asked: string[][] = []) =>
    new LinuxLink(
      async () => answer(0),
      async () => answer(0),
      async (args) => {
        asked.push(args);
        return result;
      },
      undefined,
      async () => ({ kind: "nft" }),
    );

  test("nft: the table is there", async () => {
    const asked: string[][] = [];
    expect(await nftLink(answer(0), asked).forwardingHeld("wave0")).toBe(true);
    expect(asked).toEqual([["list", "table", "inet", "wave-gate-wave0"]]);
  });

  test("nft: the table is gone", async () => {
    const gone = answer(1, "Error: No such file or directory; did you mean table 'wave-acl-wave0'?");
    expect(await nftLink(gone).forwardingHeld("wave0")).toBe(false);
  });

  test("nft: an answer that says nothing is not a no", async () => {
    expect(await nftLink(answer(1, "Error: cache initialization failed")).forwardingHeld("wave0")).toBeNull();
  });

  const tool = (result: CommandResult, asked: string[][]): IptablesTool => ({
    name: "iptables",
    run: async (args) => {
      asked.push(args);
      return result;
    },
    restore: async () => answer(0),
  });

  test("iptables: the chain is there, or is not", async () => {
    const asked: string[][] = [];
    const link = (result: CommandResult) =>
      new LinuxLink(
        async () => answer(0),
        async () => answer(0),
        async () => answer(0),
        undefined,
        async () => ({ kind: "iptables", v4: tool(result, asked), v6: null }),
      );
    expect(await link(answer(0)).forwardingHeld("wave0")).toBe(true);
    expect(asked[0]).toEqual(["-t", "filter", "-S", "WAVE-GATE-wave0"]);
    expect(
      await link(answer(1, "iptables: No chain/target/match by that name.")).forwardingHeld("wave0"),
    ).toBe(false);
  });

  test("no netfilter at all: no gate", async () => {
    const link = new LinuxLink(
      async () => answer(0),
      async () => answer(0),
      async () => answer(0),
      undefined,
      async () => ({ kind: "none", reason: "neither nft nor iptables" }),
    );
    expect(await link.forwardingHeld("wave0")).toBe(false);
  });
});
