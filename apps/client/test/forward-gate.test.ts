import { describe, expect, test } from "bun:test";
import type { FilterRule } from "@wave/proto";
import { type Forwards, iptablesGateChain, nftGate } from "../src/forward-gate.ts";
import { type CommandResult, spawnWithInputFile } from "../src/link.ts";
import { LinuxLink } from "../src/link-linux.ts";
import {
  detectNetfilter,
  type IptablesNetfilter,
  type IptablesTool,
  type Netfilter,
} from "../src/netfilter.ts";
import { nftFilterRuleset } from "../src/packet-filter.ts";

/**
 * Failing closed on Linux: forwarding from the tunnel is shut until a netmap's
 * policy holds, and again when one does not. The documents are checked here;
 * test/e2e/iptables/gate.ts sends packets against them.
 */

const rule: FilterRule = {
  src: ["10.64.0.1/32"],
  dst: ["10.64.0.3/32"],
  ports: [{ proto: "tcp", from: 80, to: 80 }],
};

const done: CommandResult = { code: 0, stdout: "", stderr: "" };
const failed = (stderr: string, code = 1): CommandResult => ({ code, stdout: "", stderr });
const ok = async () => done;
const all: Forwards = () => true;
const nothing: Forwards = () => false;

describe("the nftables gate", () => {
  test("drops what the interface forwards, and what was DNATed to this machine", () => {
    const text = nftGate("wave0", true);
    expect(text).toStartWith("table inet wave-gate-wave0 {}\ndelete table inet wave-gate-wave0\n");
    expect(text).toContain("type filter hook forward priority filter; policy accept;");
    expect(text).toContain('    iifname "wave0" drop\n');
    expect(text).toContain('iifname "wave0" ct status dnat ct direction original drop');
    // Nothing else of the device's own ports.
    expect(text.match(/drop/g)).toHaveLength(2);
  });

  test("open is the table gone", () => {
    expect(nftGate("wave0", false)).toBe(
      "table inet wave-gate-wave0 {}\ndelete table inet wave-gate-wave0\n",
    );
  });

  test("nothing but an interface name reaches the document", () => {
    expect(() => nftGate('wave0" accept', true)).toThrow("not an interface name");
    expect(() => iptablesGateChain("wave0 -j ACCEPT", true)).toThrow("not an interface name");
  });
});

describe("the iptables gate", () => {
  test("FORWARD from the interface, INPUT only for what was DNATed", () => {
    expect(iptablesGateChain("wave0", true)).toEqual({
      chain: "WAVE-GATE-wave0",
      hooks: [
        { from: "FORWARD", match: "-i wave0" },
        { from: "INPUT", match: "-i wave0 -m conntrack --ctstate DNAT --ctdir ORIGINAL" },
      ],
      rules: ["-j DROP"],
    });
    expect(iptablesGateChain("wave0", false).rules).toBeNull();
    // The longest interface name still makes a chain name iptables takes (28).
    expect(iptablesGateChain("a".repeat(15), true).chain.length).toBeLessThanOrEqual(28);
  });
});

/** Tools that keep what they were asked to write, in one shared order. */
function iptables(
  options: { refuse?: (tool: string, doc: string) => string | undefined; listing?: string } = {},
) {
  const written: { tool: string; doc: string }[] = [];
  const tool = (name: string): IptablesTool => ({
    name,
    run: async () => ({ code: 0, stdout: options.listing ?? "", stderr: "" }),
    restore: async (_args, doc) => {
      const refusal = options.refuse?.(name, doc);
      if (refusal) return failed(refusal, 2);
      written.push({ tool: name, doc });
      return done;
    },
  });
  const netfilter: IptablesNetfilter = { kind: "iptables", v4: tool("v4"), v6: tool("v6") };
  return { written, netfilter };
}

const link = (netfilter: Netfilter, forwards: Forwards = all, nft = async () => done) =>
  new LinuxLink(
    ok,
    ok,
    async () => nft(),
    undefined,
    async () => netfilter,
    () => true,
    forwards,
  );

const GATED = "-N WAVE-GATE-wave0\n-A FORWARD -i wave0 -j WAVE-GATE-wave0\n";

describe("holding forwarding, with iptables", () => {
  test("shuts both families before anything else is known", async () => {
    const { netfilter, written } = iptables();
    expect(await link(netfilter).holdForwarding("wave0")).toBeNull();
    expect(written.map((entry) => entry.tool)).toEqual(["v4", "v6"]);
    for (const { doc } of written) {
      expect(doc).toStartWith("*filter\n");
      expect(doc).toContain("-A WAVE-GATE-wave0 -j DROP");
      expect(doc).toContain("-I FORWARD 1 -i wave0 -j WAVE-GATE-wave0");
    }
  });

  test("without the conntrack match the forward drop still goes in", async () => {
    const { netfilter, written } = iptables({
      refuse: (_tool, doc) => (doc.includes("conntrack") ? "no chain/target/match" : undefined),
    });
    expect(await link(netfilter).holdForwarding("wave0")).toBeNull();
    expect(written).toHaveLength(2);
    expect(written[0]?.doc).not.toContain("-I INPUT");
    expect(written[0]?.doc).toContain("-I FORWARD 1 -i wave0");
  });

  test("a refusal is a reason to try again where this machine forwards", async () => {
    const { netfilter } = iptables({ refuse: () => "Another app is holding the xtables lock" });
    expect(await link(netfilter).holdForwarding("wave0")).toContain("xtables lock");
    // Where nothing is forwarded, nothing is held up for it.
    expect(await link(netfilter, nothing).holdForwarding("wave0")).toBeNull();
  });

  test("an ip6tables not yet asked is a reason too; one that is not there is not", async () => {
    const { netfilter } = iptables();
    const without = { ...netfilter, v6: null, v6Problem: "ip6tables is not usable (lock)" };
    expect(await link({ ...without, v6Transient: true }).holdForwarding("wave0")).toContain("lock");
    expect(await link(without).holdForwarding("wave0")).toBeNull();
  });
});

describe("the gate and the policy, with iptables", () => {
  test("opens each family only after its rules are in", async () => {
    const { netfilter, written } = iptables({ listing: GATED });
    expect(await link(netfilter).syncFilter("wave0", [rule])).toEqual({ enforced: true });
    const v4 = written.filter((entry) => entry.tool === "v4").map((entry) => entry.doc);
    expect(v4[0]).toStartWith("*mangle\n");
    expect(v4[0]).toContain("-A WAVE-ACL-wave0");
    expect(v4.at(-1)).toContain("-X WAVE-GATE-wave0");
    expect(v4.at(-1)).toContain("-D FORWARD -i wave0 -j WAVE-GATE-wave0");
  });

  test("no policy is a verdict too: it opens", async () => {
    const { netfilter, written } = iptables({ listing: GATED });
    expect(await link(netfilter).syncFilter("wave0", null)).toEqual({ enforced: true });
    expect(written.some((entry) => entry.doc.includes("-X WAVE-GATE-wave0"))).toBe(true);
  });

  test("a refused policy shuts that family and opens the one that holds", async () => {
    const { netfilter, written } = iptables({
      listing: GATED,
      refuse: (tool, doc) => (tool === "v6" && doc.includes("WAVE-ACL") ? "bad rule" : undefined),
    });
    const result = await link(netfilter).syncFilter("wave0", [rule]);
    expect(result.enforced).toBe(false);
    expect(result.forwarding).toBe("held");
    const last = (tool: string) => written.filter((entry) => entry.tool === tool).at(-1)?.doc;
    expect(last("v4")).toContain("-X WAVE-GATE-wave0");
    expect(last("v6")).toContain("-A WAVE-GATE-wave0 -j DROP");
    expect(written.some((entry) => entry.tool === "v6" && entry.doc.includes("-X WAVE-GATE"))).toBe(false);
  });

  test("a gate that cannot be opened keeps the policy unfinished", async () => {
    const { netfilter } = iptables({
      listing: GATED,
      refuse: (_tool, doc) => (doc.includes("-X WAVE-GATE") ? "lock" : undefined),
    });
    const result = await link(netfilter).syncFilter("wave0", [rule]);
    expect(result).toMatchObject({ enforced: false, forwarding: "held" });
    expect(result.reason).toContain("forwarding stays shut");
  });

  test("a policy and a gate both refused: forwarding is open only where it forwards", async () => {
    const refusing = iptables({ refuse: () => "no" });
    expect((await link(refusing.netfilter).syncFilter("wave0", [rule])).forwarding).toBe("open");
    expect((await link(refusing.netfilter, nothing).syncFilter("wave0", [rule])).forwarding).toBe("held");
  });
});

describe("the gate with nft", () => {
  const recording = (answer: (doc: string) => CommandResult = () => done) => {
    const loaded: string[] = [];
    const nft = new LinuxLink(
      ok,
      ok,
      async (_args, input) => {
        loaded.push(input);
        return answer(input);
      },
      undefined,
      async () => ({ kind: "nft" as const }),
      () => true,
      all,
    );
    return { link: nft, loaded };
  };

  test("a refused policy shuts the gate", async () => {
    const { link, loaded } = recording((doc) => (doc.includes("wave-acl") ? failed("syntax error") : done));
    expect(await link.syncFilter("wave0", [rule])).toEqual({
      enforced: false,
      reason: "nft refused the rules: syntax error",
      forwarding: "held",
    });
    expect(loaded).toEqual([
      nftFilterRuleset("wave0", [rule]) + nftGate("wave0", false),
      nftGate("wave0", true),
    ]);
  });

  test("nothing nft takes at all leaves it open, and says so", async () => {
    const { link } = recording(() => failed("Operation not permitted"));
    expect((await link.syncFilter("wave0", null)).forwarding).toBe("open");
    expect(await link.holdForwarding("wave0")).toContain("nft refused the gate");
  });

  test("a kernel without the DNAT status still gets the forward drop", async () => {
    const { link, loaded } = recording((doc) => (doc.includes("ct status") ? failed("unsupported") : done));
    expect(await link.holdForwarding("wave0")).toBeNull();
    expect(loaded.at(-1)).toBe(nftGate("wave0", true, false));
  });

  test("without nft nothing is held up", async () => {
    const { link } = recording(() => failed("not found", 127));
    expect(await link.holdForwarding("wave0")).toBeNull();
  });

  // 127 is "no filter here"; a full disk must not read as that.
  test("only a missing tool is code 127", async () => {
    expect((await spawnWithInputFile("wave-no-such-tool")(["-f", "-"], "")).code).toBe(127);
    const before = process.env.TMPDIR;
    process.env.TMPDIR = "/wave-no-such-directory";
    try {
      expect((await spawnWithInputFile("true")(["-f", "-"], "")).code).toBe(1);
    } finally {
      if (before === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = before;
    }
  });
});

describe("no backend at all", () => {
  const locked = { code: 4, stdout: "", stderr: "Another app is currently holding the xtables lock." };
  const tool: IptablesTool = { name: "iptables", run: async () => locked, restore: async () => locked };

  test("a question that went unanswered is marked as such", async () => {
    const found = await detectNetfilter("iptables", { nft: ok, iptables: [tool], ip6tables: [tool] });
    expect(found).toMatchObject({ kind: "none", transient: true });
  });

  test("unanswered holds the tunnel back where the machine forwards; absent does not", async () => {
    const unanswered = { kind: "none" as const, reason: "lock", transient: true };
    expect(await link(unanswered).holdForwarding("wave0")).toBe("lock");
    expect(await link(unanswered).syncFilter("wave0", null)).toMatchObject({ forwarding: "open" });
    expect(await link(unanswered, nothing).holdForwarding("wave0")).toBeNull();
    const absent = { kind: "none" as const, reason: "neither nft nor iptables is usable" };
    expect(await link(absent).holdForwarding("wave0")).toBeNull();
    expect(await link(absent).syncFilter("wave0", null)).toEqual({ enforced: true });
  });

  test("a WAVE_NETFILTER nobody understands holds the tunnel back where the machine forwards", async () => {
    const broken = new LinuxLink(
      ok,
      ok,
      undefined,
      undefined,
      async () => {
        throw new Error("WAVE_NETFILTER must be auto, nft or iptables");
      },
      () => true,
      all,
    );
    expect(await broken.holdForwarding("wave0")).toContain("WAVE_NETFILTER");
  });
});

describe("removing the interface", () => {
  test("shuts the gate, deletes, then takes policy and gate away", async () => {
    const order: string[] = [];
    const nft = new LinuxLink(
      async (args) => {
        order.push(`ip ${args.join(" ")}`);
        return done;
      },
      ok,
      async (_args, input) => {
        order.push(input.includes("chain forward") ? "shut" : "open");
        return done;
      },
      undefined,
      async () => ({ kind: "nft" as const }),
    );
    await nft.remove("wave0");
    expect(order).toEqual(["shut", "ip link del dev wave0", "open"]);
  });

  test("an interface that will not go keeps the gate shut", async () => {
    const documents: string[] = [];
    const nft = new LinuxLink(
      async () => failed("Device or resource busy"),
      ok,
      async (_args, input) => {
        documents.push(input);
        return done;
      },
      undefined,
      async () => ({ kind: "nft" as const }),
    );
    await expect(nft.remove("wave0")).rejects.toThrow("busy");
    expect(documents).toEqual([nftGate("wave0", true)]);
  });
});
