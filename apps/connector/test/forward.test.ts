import { describe, expect, test } from "bun:test";
import type { IptablesNetfilter, IptablesTool } from "@wave/client/netfilter";
import {
  forwarderFor,
  type Ipv6State,
  iptablesForwarder,
  nftForwarder,
  nftGuardPresent,
} from "../src/forward.ts";
import { clearOnStop, guardFirst, guardFromEnv } from "../src/main.ts";
import { nftGuardRuleset, nftRuleset } from "../src/rules.ts";

/** The order and the refusals; the rules themselves are in rules.test.ts. */

const rules = {
  interfaceName: "wave0",
  ownAddresses: ["10.77.0.9", "fd7a:1:2::9"],
  backend: { ipv4: "10.43.0.80" },
  ports: [80, 443],
  mtu: 1280,
};

/** Every commit, as "tool table", with what it held. */
function setup(
  options: { v6?: boolean; refuse?: (tool: string, doc: string) => boolean; listing?: string } = {},
) {
  const commits: string[] = [];
  const documents: string[] = [];
  const tool = (name: string): IptablesTool => ({
    name,
    run: async () => ({ code: 0, stdout: options.listing ?? "", stderr: "" }),
    restore: async (_args, input) => {
      if (options.refuse?.(name, input)) return { code: 2, stdout: "", stderr: "No chain/target/match" };
      commits.push(`${name} ${input.split("\n")[0]}`);
      documents.push(input);
      return { code: 0, stdout: "", stderr: "" };
    },
  });
  const netfilter: IptablesNetfilter = {
    kind: "iptables",
    v4: tool("iptables-legacy"),
    v6: options.v6 === false ? null : tool("ip6tables-legacy"),
    v6Problem: options.v6 === false ? "ip6tables is not usable" : undefined,
  };
  return { netfilter, commits, documents };
}

const ipv6 = (forwarding: boolean): Ipv6State => ({ present: () => true, forwarding: () => forwarding });
const quiet = () => {};

describe("applying with iptables", () => {
  test("closes before it opens: filter first, nat after", async () => {
    const { netfilter, commits } = setup();
    await iptablesForwarder(netfilter, { log: quiet, ipv6: ipv6(false) }).apply("", rules);
    expect(commits).toEqual(["iptables-legacy *filter", "ip6tables-legacy *filter", "iptables-legacy *nat"]);
  });

  test("a failed filter table leaves the way shut", async () => {
    const { netfilter, commits } = setup({ refuse: (_tool, doc) => doc.startsWith("*filter") });
    const forwarder = iptablesForwarder(netfilter, { log: quiet, ipv6: ipv6(false) });
    expect(forwarder.apply("", rules)).rejects.toThrow("refused the filter rules");
    await Bun.sleep(5);
    expect(commits).toEqual([]);
  });

  test("goes without the MSS clamp where the kernel has none, and says so", async () => {
    const { netfilter, documents } = setup({ refuse: (_tool, doc) => doc.includes("TCPMSS") });
    const said: string[] = [];
    await iptablesForwarder(netfilter, { log: (line) => said.push(line), ipv6: ipv6(false) }).apply(
      "",
      rules,
    );
    expect(documents.join()).toContain("-j DNAT");
    expect(said.join()).toContain("without the MSS clamp");
  });

  test("without ip6tables, goes on only while IPv6 is not forwarded", async () => {
    const { netfilter, commits } = setup({ v6: false });
    const said: string[] = [];
    const forwarder = iptablesForwarder(netfilter, { log: (line) => said.push(line), ipv6: ipv6(false) });
    await forwarder.apply("", rules);
    await forwarder.apply("", rules);
    expect(commits).toContain("iptables-legacy *nat");
    expect(said).toHaveLength(1);
    expect(said[0]).toContain("no IPv6 rules");
  });

  test("with IPv6 forwarded and nothing to filter it, applies nothing", async () => {
    const { netfilter, commits } = setup({ v6: false });
    const forwarder = iptablesForwarder(netfilter, { log: quiet, ipv6: ipv6(true) });
    expect(forwarder.apply("", rules)).rejects.toThrow("IPv6 forwarding is on");
    await Bun.sleep(5);
    expect(commits).not.toContain("iptables-legacy *nat");
  });

  test("the same holds when ip6tables is there and the kernel refuses", async () => {
    const { netfilter, commits } = setup({ refuse: (tool) => tool.startsWith("ip6") });
    const forwarder = iptablesForwarder(netfilter, { log: quiet, ipv6: ipv6(true) });
    expect(forwarder.apply("", rules)).rejects.toThrow("IPv6 forwarding is on");
    await Bun.sleep(5);
    expect(commits).not.toContain("iptables-legacy *nat");
  });

  test("an IPv6 backend that cannot be served is an error", async () => {
    const { netfilter } = setup({ v6: false });
    const forwarder = iptablesForwarder(netfilter, { log: quiet, ipv6: ipv6(false) });
    const backend = { ipv4: "10.43.0.80", ipv6: "fd00::80" };
    expect(forwarder.apply("", { ...rules, backend })).rejects.toThrow("an IPv6 backend is set");
  });

  test("renders every address it depends on, so a change is applied", () => {
    const forwarder = iptablesForwarder(setup().netfilter);
    expect(forwarder.render(rules)).not.toBe(forwarder.render({ ...rules, ownAddresses: ["10.77.0.10"] }));
    expect(forwarder.render(rules)).toBe(forwarder.render({ ...rules }));
  });
});

/** The rules a document leaves in the forward chain. */
const forwardRules = (document: string) =>
  document.split("\n").filter((line) => line.startsWith("-A WAVE-CONN-FWD "));
const ONLY_THE_DROP = ["-A WAVE-CONN-FWD -i wave+ -j DROP"];

describe("the guard", () => {
  test("shuts both families with the drop alone, and touches no nat table", async () => {
    const { netfilter, commits, documents } = setup();
    await iptablesForwarder(netfilter, { log: quiet, ipv6: ipv6(false) }).guard();
    expect(commits).toEqual(["iptables-legacy *filter", "ip6tables-legacy *filter"]);
    for (const document of documents) {
      expect(forwardRules(document)).toEqual(ONLY_THE_DROP);
      expect(document).toContain("-I FORWARD 1 -j WAVE-CONN-FWD");
    }
  });

  test("covers the configured interface", async () => {
    const { netfilter, documents } = setup();
    await iptablesForwarder(netfilter, { log: quiet, ipv6: ipv6(false), guard: "wg7" }).guard();
    expect(forwardRules(documents[0] ?? "")).toEqual(["-A WAVE-CONN-FWD -i wg7 -j DROP"]);
  });

  test("an apply puts the way to the backend in front of the drop", async () => {
    const { netfilter, documents } = setup();
    await iptablesForwarder(netfilter, { log: quiet, ipv6: ipv6(false) }).apply("", rules);
    const [v4 = "", v6 = ""] = documents;
    const lines = forwardRules(v4);
    expect(lines.slice(-3)).toEqual([
      "-A WAVE-CONN-FWD -i wave0 -p tcp -m tcp --dport 80 -d 10.43.0.80/32 -j RETURN",
      "-A WAVE-CONN-FWD -i wave0 -p tcp -m tcp --dport 443 -d 10.43.0.80/32 -j RETURN",
      "-A WAVE-CONN-FWD -i wave+ -j DROP",
    ]);
    // No IPv6 backend, so IPv6 has no way through at all.
    expect(forwardRules(v6).filter((line) => line.endsWith("RETURN"))).toEqual([]);
  });

  test("a tunnel outside the guard gets a drop of its own, which the stop keeps", async () => {
    const { netfilter, documents } = setup();
    const forwarder = iptablesForwarder(netfilter, { log: quiet, ipv6: ipv6(false) });
    await forwarder.apply("", { ...rules, interfaceName: "mesh0" });
    expect(forwardRules(documents[0] ?? "").slice(-2)).toEqual([
      "-A WAVE-CONN-FWD -i wave+ -j DROP",
      "-A WAVE-CONN-FWD -i mesh0 -j DROP",
    ]);
    documents.length = 0;
    await forwarder.clear();
    expect(forwardRules(documents[0] ?? "")).toEqual([
      "-A WAVE-CONN-FWD -i wave+ -j DROP",
      "-A WAVE-CONN-FWD -i mesh0 -j DROP",
    ]);
  });

  test("a refused apply leaves the drop where it was", async () => {
    const { netfilter, documents } = setup({ refuse: (_tool, doc) => doc.includes("-j RETURN") });
    const forwarder = iptablesForwarder(netfilter, { log: quiet, ipv6: ipv6(false) });
    await forwarder.guard();
    expect(forwarder.apply("", rules)).rejects.toThrow("refused the filter rules");
    await Bun.sleep(5);
    // Only the two guard commits went through, and nothing took the drop away.
    expect(documents).toHaveLength(2);
    expect(documents.join()).not.toContain("-X WAVE-CONN-FWD");
  });

  test("IPv4 is shut even where IPv6 cannot be, which is then an error", async () => {
    const { netfilter, commits } = setup({ v6: false });
    const forwarder = iptablesForwarder(netfilter, { log: quiet, ipv6: ipv6(true) });
    expect(forwarder.guard()).rejects.toThrow("IPv6 forwarding is on");
    await Bun.sleep(5);
    expect(commits).toEqual(["iptables-legacy *filter"]);
  });

  test("an ip6tables that was only busy is asked for again, and nothing opens before", async () => {
    const { netfilter, commits } = setup();
    const busy: IptablesNetfilter = {
      ...netfilter,
      v6: null,
      v6Problem: "ip6tables is not usable (lock)",
      v6Transient: true,
    };
    let answer: IptablesNetfilter = busy;
    const forwarder = iptablesForwarder(busy, {
      log: quiet,
      ipv6: ipv6(false),
      redetect: async () => answer,
    });
    expect(forwarder.apply("", rules)).rejects.toThrow("trying again");
    await Bun.sleep(5);
    expect(commits).toEqual([]);
    answer = netfilter;
    await forwarder.apply("", rules);
    expect(commits).toContain("ip6tables-legacy *filter");
  });

  test("comes first, and is tried until it holds", async () => {
    let attempts = 0;
    const said: string[] = [];
    await guardFirst(
      {
        name: "iptables",
        guard: async () => {
          if (++attempts < 3) throw new Error("lock");
        },
        ensureGuard: async () => {},
        render: () => "",
        apply: async () => {},
        clear: async () => {},
      },
      (line) => said.push(line),
      async () => {},
    );
    expect(attempts).toBe(3);
    expect(said).toHaveLength(2);
    expect(said[0]).toContain("not in place");
  });

  test("WAVE_INTERFACE, or every wave interface; nonsense falls back to all of them", () => {
    expect(guardFromEnv({})).toEqual({ guard: "wave+" });
    expect(guardFromEnv({ WAVE_INTERFACE: "" })).toEqual({ guard: "wave+" });
    expect(guardFromEnv({ WAVE_INTERFACE: "wave0" })).toEqual({ guard: "wave0" });
    const wrong = guardFromEnv({ WAVE_INTERFACE: "wave0 -j ACCEPT" });
    expect(wrong.guard).toBe("wave+");
    expect(wrong.problem).toContain("WAVE_INTERFACE");
  });
});

describe("the guard with nft", () => {
  const loader = () => {
    const loaded: string[] = [];
    return {
      loaded,
      load: async (ruleset: string) => {
        loaded.push(ruleset);
      },
    };
  };

  test("guard, ruleset, and the guard again on the stop; nothing afterwards", async () => {
    const { loaded, load } = loader();
    const forwarder = nftForwarder({ load });
    await forwarder.guard();
    await forwarder.apply(forwarder.render(rules), rules);
    await forwarder.clear();
    await forwarder.apply(forwarder.render(rules), rules);
    expect(loaded).toEqual([nftGuardRuleset(["wave+"]), nftRuleset(rules), nftGuardRuleset(["wave+"])]);
    expect(loaded[2]).toContain('iifname "wave*" drop');
    expect(loaded[2]).not.toContain("dnat");
  });

  test("a refused ruleset is not what the stop remembers", async () => {
    const loaded: string[] = [];
    const forwarder = nftForwarder({
      load: async (ruleset) => {
        if (ruleset.includes("dnat")) throw new Error("nft exited 1");
        loaded.push(ruleset);
      },
    });
    await forwarder.guard();
    expect(forwarder.apply(nftRuleset(rules), rules)).rejects.toThrow("nft exited 1");
    await Bun.sleep(5);
    expect(loaded).toEqual([nftGuardRuleset(["wave+"])]);
  });
});

describe("taking it out again", () => {
  const listing = [
    "-N WAVE-CONN-PRE",
    "-N WAVE-CONN-POST",
    "-N WAVE-CONN-FWD",
    "-N WAVE-CONN-REJ",
    "-A PREROUTING -j WAVE-CONN-PRE",
    "-A POSTROUTING -j WAVE-CONN-POST",
    "-A FORWARD -j WAVE-CONN-FWD",
    "-A INPUT -j WAVE-CONN-REJ",
  ].join("\n");

  test("shut first, then the nat chains; the drop stays and nothing is applied afterwards", async () => {
    const { netfilter, commits, documents } = setup({ listing });
    const forwarder = iptablesForwarder(netfilter, { log: quiet, ipv6: ipv6(false) });
    await forwarder.clear();
    expect(commits).toEqual([
      "iptables-legacy *filter",
      "ip6tables-legacy *filter",
      "iptables-legacy *nat",
      "ip6tables-legacy *nat",
    ]);
    expect(forwardRules(documents[0] ?? "")).toEqual(ONLY_THE_DROP);
    expect(documents[0]).not.toContain("-X WAVE-CONN-FWD");
    expect(documents[0]).toContain("-X WAVE-CONN-REJ");
    expect(documents[2]).toContain("-D PREROUTING -j WAVE-CONN-PRE");
    expect(documents[2]).toContain("-X WAVE-CONN-PRE");
    expect(documents[2]).toContain("-X WAVE-CONN-POST");
    await forwarder.apply("", rules);
    await forwarder.guard();
    expect(commits).toHaveLength(4);
  });

  test("the DNAT goes even where the filter table refuses", async () => {
    const { netfilter, commits } = setup({ listing, refuse: (_tool, doc) => doc.startsWith("*filter") });
    const forwarder = iptablesForwarder(netfilter, { log: quiet, ipv6: ipv6(false) });
    expect(forwarder.clear()).rejects.toThrow("refused the filter rules");
    await Bun.sleep(5);
    expect(commits).toEqual(["iptables-legacy *nat", "ip6tables-legacy *nat"]);
  });

  test("happens on SIGTERM and SIGINT, then the process ends", async () => {
    const handlers = new Map<string, () => void>();
    const done: unknown[] = [];
    clearOnStop(
      {
        name: "iptables",
        guard: async () => {},
        ensureGuard: async () => {},
        render: () => "",
        apply: async () => {},
        clear: async () => {
          done.push("cleared");
        },
      },
      (signal, handler) => handlers.set(signal, handler),
      (code) => done.push(code),
      quiet,
    );
    expect([...handlers.keys()]).toEqual(["SIGINT", "SIGTERM"]);
    handlers.get("SIGTERM")?.();
    await Bun.sleep(5);
    expect(done).toEqual(["cleared", 0]);
  });

  test("nft renders as before", () => {
    expect(forwarderFor({ kind: "nft" }).render(rules)).toBe(nftRuleset(rules));
  });

  test("no backend is said at once", () => {
    expect(() => forwarderFor({ kind: "none", reason: "neither nft nor iptables is usable" })).toThrow(
      "neither nft nor iptables",
    );
  });
});

describe("the guard for whoever starts beside a connector", () => {
  const present = [
    "-N WAVE-CONN-FWD",
    "-A FORWARD -j WAVE-CONN-FWD",
    "-A WAVE-CONN-FWD -d 10.43.0.80/32 -i wave0 -p tcp -m tcp --dport 80 -j RETURN",
    "-A WAVE-CONN-FWD -i wave+ -j DROP",
  ].join("\n");

  test("iptables: puts the drop in where there is none", async () => {
    const { netfilter, commits, documents } = setup({ listing: "" });
    await iptablesForwarder(netfilter, { log: quiet, ipv6: ipv6(false) }).ensureGuard();
    expect(commits).toEqual(["iptables-legacy *filter", "ip6tables-legacy *filter"]);
    expect(forwardRules(documents[0] ?? "")).toEqual(ONLY_THE_DROP);
  });

  test("iptables: leaves a running connector's paths alone", async () => {
    const { netfilter, commits } = setup({ listing: present });
    await iptablesForwarder(netfilter, { log: quiet, ipv6: ipv6(false) }).ensureGuard();
    expect(commits).toEqual([]);
  });

  test("iptables: a chain nothing leads into is no guard", async () => {
    const { netfilter, commits } = setup({ listing: present.replace("-A FORWARD -j WAVE-CONN-FWD\n", "") });
    await iptablesForwarder(netfilter, { log: quiet, ipv6: ipv6(false) }).ensureGuard();
    expect(commits).toHaveLength(2);
  });

  test("iptables: a refusal is an error, not a start without the drop", async () => {
    const { netfilter } = setup({ listing: "", refuse: () => true });
    const forwarder = iptablesForwarder(netfilter, { log: quiet, ipv6: ipv6(false) });
    await expect(forwarder.ensureGuard()).rejects.toThrow("refused the filter rules");
  });

  test("nft: only where the table is missing", async () => {
    const loaded: string[] = [];
    let there = false;
    const forwarder = nftForwarder({
      load: async (ruleset) => void loaded.push(ruleset),
      present: async () => there,
    });
    await forwarder.ensureGuard();
    there = true;
    await forwarder.ensureGuard();
    expect(loaded).toEqual([nftGuardRuleset(["wave+"])]);
  });
});

describe("a drop that cannot be looked up is not a missing one", () => {
  const nft =
    (code: number, stderr = "") =>
    async () => ({ code, stdout: "", stderr });

  test("nft: there, or the table or chain is not", async () => {
    expect(await nftGuardPresent(nft(0))).toBe(true);
    expect(
      await nftGuardPresent(
        nft(1, "Error: No such file or directory\nlist chain inet wave-connector forward\n         ^^^^"),
      ),
    ).toBe(false);
  });

  test.each([
    [1, "netlink: Error: cache initialization failed: Cannot allocate memory"],
    [1, "netlink: Error: cache initialization failed: Interrupted system call"],
    [1, "Operation not permitted (you must be root)"],
    [137, ""],
  ])("nft: exit %d (%s) throws", async (code, said) => {
    await expect(nftGuardPresent(nft(code, said))).rejects.toThrow("cannot say");
  });

  test("nft: a running connector's rules survive a failed question, which is asked again", async () => {
    const loaded: string[] = [];
    let asked = 0;
    const forwarder = nftForwarder({
      load: async (ruleset) => void loaded.push(ruleset),
      present: () =>
        nftGuardPresent(async () =>
          ++asked < 3
            ? { code: 1, stdout: "", stderr: "Error: Cannot allocate memory" }
            : { code: 0, stdout: "", stderr: "" },
        ),
    });
    await guardFirst({ ...forwarder, guard: forwarder.ensureGuard }, quiet, async () => {});
    expect(asked).toBe(3);
    expect(loaded).toEqual([]);
  });

  const locked = { code: 4, stdout: "", stderr: "Another app is currently holding the xtables lock." };
  const present = [
    "-A FORWARD -j WAVE-CONN-FWD",
    "-A WAVE-CONN-FWD -d 10.43.0.80/32 -i wave0 -p tcp -m tcp --dport 80 -j RETURN",
    "-A WAVE-CONN-FWD -i wave+ -j DROP",
  ].join("\n");

  test.each(["v4", "v6"])(
    "iptables: a failed %s listing writes nothing, and is asked again",
    async (busy) => {
      const commits: string[] = [];
      let failures = 2;
      const tool = (name: string): IptablesTool => ({
        name,
        // Only the read fails: a write right after it would go through.
        run: async () =>
          name === busy && failures-- > 0 ? locked : { code: 0, stdout: present, stderr: "" },
        restore: async (_args, input) => {
          commits.push(input);
          return { code: 0, stdout: "", stderr: "" };
        },
      });
      const forwarder = iptablesForwarder(
        { kind: "iptables", v4: tool("v4"), v6: tool("v6") },
        { log: quiet, ipv6: ipv6(true) },
      );
      const said: string[] = [];
      await guardFirst(
        { ...forwarder, guard: forwarder.ensureGuard },
        (line) => said.push(line),
        async () => {},
      );
      expect(said).toHaveLength(2);
      expect(said[0]).toContain("cannot read the filter table");
      expect(commits).toEqual([]);
    },
  );
});
