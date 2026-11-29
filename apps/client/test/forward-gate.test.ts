import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FilterRule } from "@wave/proto";
import {
  type Forwards,
  forwardsFrom,
  iptablesGateChain,
  nftGate,
  shutIptablesGate,
} from "../src/forward-gate.ts";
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

const link = (
  netfilter: Netfilter,
  forwards: Forwards = all,
  nft: () => Promise<CommandResult> = ok,
  log: (message: string) => void = () => {},
) =>
  new LinuxLink(
    ok,
    ok,
    async () => nft(),
    undefined,
    async () => netfilter,
    () => true,
    forwards,
    log,
  );

const GATED = "-N WAVE-GATE-wave0\n-A FORWARD -i wave0 -j WAVE-GATE-wave0\n";

/** @t172 For a netmap whose removals did not reach WireGuard: the policy goes in, the gate stays. */
describe("a filter written without opening the gate", () => {
  test("nft: the document does not touch the gate", async () => {
    const documents: string[] = [];
    const nft = new LinuxLink(
      ok,
      ok,
      async (_args, doc) => {
        documents.push(doc);
        return done;
      },
      undefined,
      async () => ({ kind: "nft" }),
      () => true,
      all,
      () => {},
    );
    expect(await nft.syncFilter("wave0", [rule], { keepShut: true })).toEqual({ enforced: true });
    expect(documents).toEqual([nftFilterRuleset("wave0", [rule])]);
  });

  test("iptables: the policy is written and the gate chain is left standing", async () => {
    const { netfilter, written } = iptables({ listing: GATED });
    expect(await link(netfilter).syncFilter("wave0", [rule], { keepShut: true })).toEqual({
      enforced: true,
    });
    expect(written.some((entry) => entry.doc.includes("WAVE-ACL-wave0"))).toBe(true);
    expect(written.some((entry) => entry.doc.includes("WAVE-GATE-wave0"))).toBe(false);
  });

  test("iptables: whether it may open is asked before each family", async () => {
    const { netfilter, written } = iptables({ listing: GATED });
    const opened = () =>
      written.filter((entry) => entry.doc.includes("-X WAVE-GATE-wave0")).map((entry) => entry.tool);
    // No longer, once the first family is open.
    const result = await link(netfilter).syncFilter("wave0", [rule], {
      mayOpen: () => opened().length === 0,
    });
    expect(result).toEqual({ enforced: true });
    expect(opened()).toEqual(["v4"]);
  });

  test("nft: whether it may open is asked once the backend is known", async () => {
    const documents: string[] = [];
    let stopped = false;
    const nft = new LinuxLink(
      ok,
      ok,
      async (_args, doc) => {
        documents.push(doc);
        return done;
      },
      undefined,
      async () => {
        stopped = true;
        return { kind: "nft" };
      },
      () => true,
      all,
      () => {},
    );
    await nft.syncFilter("wave0", [rule], { mayOpen: () => !stopped });
    expect(documents).toEqual([nftFilterRuleset("wave0", [rule])]);
  });
});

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

  // As the tools say it: legacy at the commit and at the load, and the nftables flavour.
  test.each([
    "iptables-restore: line 8 failed: No chain/target/match by that name.",
    "Warning: Extension conntrack revision 0 not supported, missing kernel module?\niptables-restore: line 8 failed",
    "iptables-restore v1.8.11 (legacy): Couldn't load match `conntrack':No such file or directory",
    "iptables-restore v1.8.11 (nf_tables):  RULE_INSERT failed (No such file or directory): rule in chain INPUT",
  ])("without the conntrack match the forward drop still goes in, and that is said: %s", async (said) => {
    const { netfilter, written } = iptables({
      refuse: (_tool, doc) => (doc.includes("conntrack") ? said : undefined),
    });
    const logged: string[] = [];
    expect(await link(netfilter, all, ok, (line) => logged.push(line)).holdForwarding("wave0")).toBeNull();
    expect(written).toHaveLength(2);
    expect(written[0]?.doc).not.toContain("-I INPUT");
    expect(written[0]?.doc).toContain("-I FORWARD 1 -i wave0");
    expect(logged).toHaveLength(2);
    expect(logged[0]).toContain("what is DNATed to this machine itself is not");
  });

  /**
   * The nftables flavour ends a commit the kernel refused with exit code 4, the
   * code of a held lock too. These are its words (1.8.9): the reason is on the
   * second line.
   */
  const refusedByKernel = (reason: string, command = "iptables-nft-restore") =>
    `${command} v1.8.9 (nf_tables): \nline 8: RULE_INSERT failed (${reason}): rule in chain INPUT\n`;

  test.each(["No such file or directory", "Operation not supported", "Invalid argument"])(
    "a kernel refusal with exit code 4 (%s) still gets the forward drop",
    async (reason) => {
      const written: string[] = [];
      const tool: IptablesTool = {
        name: "iptables",
        run: async () => done,
        restore: async (_args, doc) => {
          if (doc.includes("conntrack")) return failed(refusedByKernel(reason), 4);
          written.push(doc);
          return done;
        },
      };
      const logged: string[] = [];
      const held = link({ kind: "iptables", v4: tool, v6: null }, all, ok, (line) => logged.push(line));
      expect(await held.holdForwarding("wave0")).toBeNull();
      expect(written).toHaveLength(1);
      expect(written[0]).toContain("-I FORWARD 1 -i wave0");
      expect(written[0]).not.toContain("-I INPUT");
      // What the kernel said is in the line, not only the tool's name before it.
      expect(logged[0]).toContain(`RULE_INSERT failed (${reason})`);
    },
  );

  // The next write would succeed -- and, without its INPUT half, delete the drop that stands.
  test.each([
    [4, "Another app is currently holding the xtables lock."],
    [4, refusedByKernel("Cannot allocate memory")],
    [4, refusedByKernel("Device or resource busy")],
    [4, "Warning: Extension conntrack revision 0 not supported, missing kernel module?"],
    [1, "iptables-restore: line 8 failed: Memory allocation problem."],
    [1, "iptables-restore: line 8 failed: Invalid argument."],
    [2, "Couldn't load match `comment':No such file or directory"],
  ])("any other failure (%d, %s) writes no gate without the INPUT drop", async (code, said) => {
    const documents: string[] = [];
    let first = true;
    const tool: IptablesTool = {
      name: "iptables",
      run: async () => done,
      restore: async (_args, doc) => {
        documents.push(doc);
        if (!first) return done;
        first = false;
        return failed(said, code);
      },
    };
    const logged: string[] = [];
    const held = link({ kind: "iptables", v4: tool, v6: null }, all, ok, (line) => logged.push(line));
    expect(await held.holdForwarding("wave0")).toContain("refused the filter rules");
    expect(documents).toHaveLength(1);
    expect(documents[0]).toContain("-I INPUT");
    expect(logged).toEqual([]);
  });

  test("a refused policy followed by a held lock writes no gate without the INPUT drop", async () => {
    const documents: string[] = [];
    const { netfilter } = iptables({
      listing: GATED,
      refuse: (_tool, doc) => {
        documents.push(doc);
        if (doc.includes("WAVE-ACL")) return "bad rule";
        return doc.includes("-A WAVE-GATE") ? "Another app is holding the xtables lock" : undefined;
      },
    });
    expect((await link(netfilter).syncFilter("wave0", [rule])).forwarding).toBe("open");
    const gates = documents.filter((doc) => doc.includes("-A WAVE-GATE"));
    expect(gates).toHaveLength(2);
    for (const doc of gates) expect(doc).toContain("-I INPUT");
  });

  test("a refusal is a reason to try again where this machine forwards", async () => {
    const { netfilter } = iptables({ refuse: () => "Another app is holding the xtables lock" });
    const logged: string[] = [];
    const log = (line: string) => void logged.push(line);
    expect(await link(netfilter, all, ok, log).holdForwarding("wave0")).toContain("xtables lock");
    expect(logged).toEqual([]);
    // Where nothing is forwarded, nothing is held up for it -- but it is said.
    expect(await link(netfilter, nothing, ok, log).holdForwarding("wave0")).toBeNull();
    expect(logged).toHaveLength(2);
    for (const line of logged) {
      expect(line).toStartWith("the forwarding gate for wave0 was not written (");
      expect(line).toContain("xtables lock");
    }
  });

  test("asks about this interface, family by family", async () => {
    const { netfilter } = iptables({ refuse: () => "Another app is holding the xtables lock" });
    const asked: string[] = [];
    await link(netfilter, (family, iface) => {
      asked.push(`${family} ${iface}`);
      return false;
    }).holdForwarding("wave0");
    expect(asked).toEqual(["ip wave0", "ip6 wave0"]);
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
    const idle = await link(refusing.netfilter, nothing).syncFilter("wave0", [rule]);
    expect(idle.forwarding).toBe("held");
    // The gate that was not written is named, in the reason that is said once.
    expect(idle.reason).toContain("IPv4 gate not written, nothing is forwarded here anyway");
  });
});

describe("the gate with nft", () => {
  /** nft's complaint about one rule of a file, as it prints it. */
  const noMatch = (why: string) =>
    failed(
      `/tmp/wave-x/input:10:5-60: Error: Could not process rule: ${why}\n` +
        '    iifname "wave0" ct status dnat ct direction original drop\n    ^^^^^^^',
    );
  const recording = (answer: (doc: string) => CommandResult = () => done) => {
    const loaded: string[] = [];
    const logged: string[] = [];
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
      (line) => logged.push(line),
    );
    return { link: nft, loaded, logged };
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

  test.each(["No such file or directory", "Operation not supported"])(
    "a kernel without the DNAT status (%s) still gets the forward drop, and that is said",
    async (why) => {
      const { link, loaded, logged } = recording((doc) => (doc.includes("ct status") ? noMatch(why) : done));
      expect(await link.holdForwarding("wave0")).toBeNull();
      expect(loaded.at(-1)).toBe(nftGate("wave0", true, false));
      expect(logged).toHaveLength(1);
      expect(logged[0]).toContain("what is DNATed to this machine itself is not");
    },
  );

  test.each([
    noMatch("Cannot allocate memory").stderr,
    noMatch("Device or resource busy").stderr,
    "netlink: Error: cache initialization failed: Interrupted system call",
    "ENOENT: no such file or directory, mkdtemp '/tmp/wave-'",
    "/tmp/wave-x/input:1:1-9: Error: Could not process rule: Operation not supported\ntable inet x {}",
  ])("any other failure writes no gate without the INPUT drop: %s", async (said) => {
    let first = true;
    const { link, loaded, logged } = recording(() => {
      if (!first) return done;
      first = false;
      return failed(said);
    });
    expect(await link.holdForwarding("wave0")).toContain("nft refused the gate");
    expect(loaded).toEqual([nftGate("wave0", true)]);
    expect(logged).toEqual([]);
  });

  test("where nothing is forwarded, a refused gate is said and not waited for", async () => {
    const logged: string[] = [];
    const idle = link(
      { kind: "nft" },
      nothing,
      async () => failed("Resource busy"),
      (line) => logged.push(line),
    );
    expect(await idle.holdForwarding("wave0")).toBeNull();
    expect(logged).toEqual([
      "the forwarding gate for wave0 was not written (nft refused the gate: Resource busy); " +
        "nothing is forwarded here, so it goes on without",
    ]);
    expect(await idle.syncFilter("wave0", [rule])).toEqual({
      enforced: false,
      reason:
        "nft refused the rules: Resource busy; gate not written, nothing is forwarded here anyway: Resource busy",
      forwarding: "held",
    });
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

  test("only nft, and it is held up: the tunnel is held back and its filter tried again", async () => {
    const gone: IptablesTool = {
      name: "iptables",
      run: async () => failed("not found", 127),
      restore: async () => failed("not found", 127),
    };
    const found = await detectNetfilter("auto", {
      nft: async () => failed("netlink: Error: cache initialization failed: Cannot allocate memory"),
      iptables: [gone],
      ip6tables: [gone],
    });
    expect(await link(found).holdForwarding("wave0")).toContain("Cannot allocate memory");
    expect(await link(found).syncFilter("wave0", [rule])).toMatchObject({
      enforced: false,
      forwarding: "open",
    });
  });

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

describe("whether this machine forwards", () => {
  /** A /proc of our own: forwarding per scope, as the sysctls would read. */
  async function proc(ipv4: Record<string, string>, ipv6?: Record<string, string>) {
    const root = await mkdtemp(join(tmpdir(), "wave-proc-"));
    for (const [family, scopes] of [
      ["ipv4", ipv4],
      ["ipv6", ipv6 ?? {}],
    ] as const) {
      for (const [scope, value] of Object.entries(scopes)) {
        await mkdir(join(root, "sys/net", family, "conf", scope), { recursive: true });
        await writeFile(join(root, "sys/net", family, "conf", scope, "forwarding"), `${value}\n`);
      }
    }
    if (ipv6) {
      await mkdir(join(root, "net"), { recursive: true });
      await writeFile(join(root, "net/if_inet6"), "");
    }
    return forwardsFrom(root);
  }

  test("the interface's own switch counts with all and default off", async () => {
    const forwards = await proc({ all: "0", default: "0", wave0: "1", wave1: "0" });
    expect(forwards("ip", "wave0")).toBe(true);
    expect(forwards("ip", "wave1")).toBe(false);
  });

  test("an interface not made yet takes after all and default", async () => {
    expect((await proc({ all: "0", default: "0" }))("ip", "wave0")).toBe(false);
    expect((await proc({ all: "0", default: "1" }))("ip", "wave0")).toBe(true);
    expect((await proc({ all: "1", default: "0" }))("ip", "wave0")).toBe(true);
  });

  test("what cannot be read is not off", async () => {
    expect((await proc({ default: "0" }))("ip", "wave0")).toBe(true);
    const root = await mkdtemp(join(tmpdir(), "wave-proc-"));
    // A directory where the file should be: there, and unreadable.
    for (const scope of ["all", "default"]) {
      await mkdir(join(root, "sys/net/ipv4/conf", scope), { recursive: true });
      await writeFile(join(root, "sys/net/ipv4/conf", scope, "forwarding"), "0\n");
    }
    await mkdir(join(root, "sys/net/ipv4/conf/wave0/forwarding"), { recursive: true });
    expect(forwardsFrom(root)("ip", "wave0")).toBe(true);
  });

  test("IPv6 only where there is a stack", async () => {
    expect((await proc({ all: "0" }))("ip6", "wave0")).toBe(false);
    const forwards = await proc({}, { all: "0", default: "0", wave0: "1" });
    expect(forwards("ip6", "wave0")).toBe(true);
    expect(forwards("ip6", "wave1")).toBe(false);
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

/** Without the conntrack match only FORWARD is dropped: not enough where a backend is this machine. */
describe("the gate without its INPUT half, and a backend on this machine", () => {
  const refusal =
    "iptables-restore v1.8.11 (nf_tables):  RULE_INSERT failed (Invalid argument): rule in chain INPUT";
  const here = ["192.168.1.5", "fd00::5"];
  const dnat = (to: string) =>
    `-A PREROUTING -i wave0 -p tcp -m tcp --dport 80 -j DNAT --to-destination ${to}`;

  function tool(listings: { filter?: string; nat?: string | CommandResult }) {
    const written: string[] = [];
    const logged: string[] = [];
    const iptablesTool: IptablesTool = {
      name: "iptables",
      run: async (args) => {
        const wanted = args.includes("nat") ? listings.nat : listings.filter;
        return typeof wanted === "object" ? wanted : { code: 0, stdout: wanted ?? "", stderr: "" };
      },
      restore: async (_args, doc) => {
        // Only the insert: a document that deletes the jump names conntrack too.
        if (doc.includes("-I INPUT")) return failed(refusal, 4);
        written.push(doc);
        return done;
      },
    };
    const shut = () =>
      shutIptablesGate(
        iptablesTool,
        "wave0",
        (line) => void logged.push(line),
        () => here,
      );
    return { shut, written, logged };
  }

  test.each([
    dnat("192.168.1.5:8123"),
    dnat("[fd00:0::5]:80"),
    dnat("[FD00:0:0::0005]:80"),
    dnat("127.0.0.1"),
    dnat("10.0.0.1-10.0.0.9"),
    "-A PREROUTING -j WAVE-CONN-PRE\n-A WAVE-CONN-PRE -i wave0 -j DNAT --to-destination 192.168.1.5",
    "-A PREROUTING -j A\n-A A -g B\n-A B -p tcp -j REDIRECT --to-ports 8080",
    "-A PREROUTING -i wave0 -p tcp -j REDIRECT --to-ports 8080",
  ])("drops what is forwarded, and does not call that shut: %s", async (rule) => {
    const { shut, written, logged } = tool({ nat: `-P PREROUTING ACCEPT\n${rule}\n` });
    await expect(shut()).rejects.toThrow("what is DNATed to this machine is not");
    expect(written).toHaveLength(1);
    expect(written[0]).toContain("-I FORWARD 1 -i wave0");
    expect(logged).toEqual([]);
  });

  test("does not call it shut where the nat table cannot be read", async () => {
    const { shut, written } = tool({ nat: failed("can't initialize: Permission denied", 3) });
    await expect(shut()).rejects.toThrow("the nat table cannot be read");
    expect(written).toHaveLength(1);
  });

  test.each([
    dnat("172.31.250.10"),
    dnat("[fd00::50]:443"),
    "-A OUTPUT -j DNAT --to-destination 192.168.1.5",
    // Docker's own lookups, in every container's namespace: behind OUTPUT only.
    "-A OUTPUT -d 127.0.0.11/32 -j DOCKER_OUTPUT\n" +
      "-A DOCKER_OUTPUT -d 127.0.0.11/32 -p udp --dport 53 -j DNAT --to-destination 127.0.0.11:40211",
    "-A POSTROUTING -d 172.31.250.10/32 -j MASQUERADE",
  ])("calls it shut with a warning where no rewrite leads here: %s", async (rule) => {
    const { shut, logged } = tool({ nat: `${rule}\n` });
    await shut();
    expect(logged).toHaveLength(1);
    expect(logged[0]).toStartWith("WARNING: ");
    expect(logged[0]).toContain("one added later is seen only when the gate is next shut");
  });

  test("calls it shut where the kernel has no nat table", async () => {
    const { shut } = tool({ nat: failed("can't initialize iptables table `nat': Table does not exist", 3) });
    await shut();
  });

  // "Invalid argument" proves nothing about the match: a drop that stands shows it is there.
  test("never takes away an INPUT drop that stands", async () => {
    const standing =
      "-N WAVE-GATE-wave0\n-A INPUT -i wave0 -m conntrack --ctstate DNAT --ctdir ORIGINAL -j WAVE-GATE-wave0\n";
    const { shut, written } = tool({ filter: standing });
    await expect(shut()).rejects.toThrow("Invalid argument");
    expect(written).toEqual([]);
  });
});
