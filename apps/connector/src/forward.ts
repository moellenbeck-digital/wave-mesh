/**
 * Puts the connector's forwarding rules into the kernel, with nft or -- where
 * there is none -- with iptables (netfilter.ts says which).
 *
 * Both fail closed. `guard()` shuts forwarding from the tunnel before anything
 * else happens, `apply()` puts the service paths in front of that drop in one
 * commit (a commit that is refused leaves the drop as it was), and `clear()`
 * takes the paths out again and leaves the drop where it is.
 */
import { existsSync, readFileSync } from "node:fs";
import { type CommandRunner, firstLine, spawnRunner } from "@wave/client/link";
import {
  type IptablesNetfilter,
  type IptablesTool,
  isTransient,
  type Netfilter,
  syncChains,
} from "@wave/client/netfilter";
import {
  type ConnectorRules,
  forwardChain,
  GUARD_ALL,
  guardedInterfaces,
  IPTABLES_CHAINS,
  type IptablesFeatures,
  iptablesTables,
  nftGuardRuleset,
  nftRuleset,
} from "./rules.ts";

export interface Forwarder {
  name: string;
  /** Drops what would be forwarded from the tunnel. First, before any apply. */
  guard(): Promise<void>;
  /**
   * The same, only where no drop is in place yet: for whoever starts beside a
   * connector (`wave-connector guard`) and must not take its paths away.
   */
  ensureGuard(): Promise<void>;
  /** The rules as text: what is compared to see whether anything changed. */
  render(rules: ConnectorRules): string;
  apply(ruleset: string, rules: ConnectorRules): Promise<void>;
  /** Takes the way through out again when the connector stops. The drop stays. */
  clear(): Promise<void>;
}

/** Hands the ruleset to nft. One document, one call, all or nothing. */
export async function applyWithNft(ruleset: string): Promise<void> {
  const child = Bun.spawn(["nft", "-f", "-"], { stdin: "pipe", stdout: "pipe", stderr: "pipe" });
  child.stdin.write(ruleset);
  await child.stdin.end();
  const [code, error] = await Promise.all([child.exited, new Response(child.stderr).text()]);
  if (code !== 0) throw new Error(`nft exited ${code}: ${error.trim().slice(0, 300)}`);
}

/**
 * One after the other, and nothing after the end: an apply that was still
 * running when the signal came must not put back what clear() just removed.
 */
function inTurn() {
  let queue: Promise<unknown> = Promise.resolve();
  let stopped = false;
  const queued = (work: () => Promise<void>): Promise<void> => {
    const next = queue.then(work);
    queue = next.catch(() => {});
    return next;
  };
  return {
    run: (work: () => Promise<void>) => queued(async () => (stopped ? undefined : work())),
    last: (work: () => Promise<void>) => {
      stopped = true;
      return queued(work);
    },
  };
}

/** nft's answer for a table or a chain that is not there. */
const NFT_ABSENT = /^Error: No such file or directory/im;

/**
 * Whether the connector's forward chain is there -- guard or ruleset, both end
 * in the drop. Only "no such table or chain" is a no: a question that failed
 * for any other reason is thrown, because taking it for a missing drop would
 * replace a running connector's rules with the bare guard.
 */
export async function nftGuardPresent(
  run: CommandRunner = spawnRunner("nft", { LC_ALL: "C", LANG: "C" }),
): Promise<boolean> {
  const result = await run(["list", "chain", "inet", "wave-connector", "forward"]);
  if (result.code === 0) return true;
  if (!isTransient(result) && NFT_ABSENT.test(result.stderr)) return false;
  throw new Error(
    `nft cannot say whether the drop is in place: ${firstLine(result.stderr) || `exit code ${result.code}`}`,
  );
}

export function nftForwarder(
  options: {
    guard?: string;
    load?: (ruleset: string) => Promise<void>;
    present?: () => Promise<boolean>;
  } = {},
): Forwarder {
  const load = options.load ?? applyWithNft;
  const present = options.present ?? nftGuardPresent;
  const guard = options.guard ?? GUARD_ALL;
  let covered = guardedInterfaces(guard);
  const turn = inTurn();
  return {
    name: "nft",
    guard: () => turn.run(() => load(nftGuardRuleset(covered))),
    ensureGuard: () =>
      turn.run(async () => {
        if (!(await present())) await load(nftGuardRuleset(covered));
      }),
    render: nftRuleset,
    apply: (ruleset, rules) =>
      turn.run(async () => {
        await load(ruleset);
        covered = guardedInterfaces(guard, rules.interfaceName);
      }),
    clear: () => turn.last(() => load(nftGuardRuleset(covered))),
  };
}

export interface Ipv6State {
  /** Whether there is an IPv6 stack at all. */
  present: () => boolean;
  /** Whether the kernel would pass IPv6 on from one interface to another. */
  forwarding: () => boolean;
}

export const systemIpv6: Ipv6State = {
  present: () => existsSync("/proc/net/if_inet6"),
  forwarding: () => {
    try {
      return readFileSync("/proc/sys/net/ipv6/conf/all/forwarding", "utf8").trim() !== "0";
    } catch {
      // Not readable is not "off".
      return true;
    }
  },
};

const said = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export interface IptablesForwarderOptions {
  log?: (message: string) => void;
  ipv6?: Ipv6State;
  /** The interface name or `+` prefix the guard covers (`WAVE_INTERFACE`). */
  guard?: string;
  /** Asks the machine again, for an ip6tables that could not be probed at the start. */
  redetect?: () => Promise<Netfilter>;
}

/**
 * The iptables half. Each table is one atomic commit, and the order between
 * them is the safety: the filter chains (what may *not* pass) go in before the
 * nat chains open the way, and are shut again before those come out.
 *
 * IPv6 is never left open quietly. Where it cannot be filtered, that is fine
 * only if the kernel does not forward it and nothing asked for it; otherwise
 * no way is opened and the reason is thrown.
 */
export function iptablesForwarder(
  netfilter: IptablesNetfilter,
  options: IptablesForwarderOptions = {},
): Forwarder {
  const log = options.log ?? console.log;
  const ipv6 = options.ipv6 ?? systemIpv6;
  const guard = options.guard ?? GUARD_ALL;
  let covered = guardedInterfaces(guard);
  let found = netfilter;
  const warned = new Set<string>();
  const warnOnce = (message: string) => {
    if (warned.has(message)) return;
    warned.add(message);
    log(message);
  };

  /** Whether doing without IPv6 rules is safe; throws where it is not. */
  const withoutV6 = (why: string, wantsV6 = false) => {
    if (wantsV6) throw new Error(`an IPv6 backend is set, but ${why}`);
    if (ipv6.present() && ipv6.forwarding()) {
      throw new Error(
        `IPv6 forwarding is on and cannot be filtered: ${why}. Set net.ipv6.conf.all.forwarding=0`,
      );
    }
    if (ipv6.present()) {
      warnOnce(`no IPv6 rules: ${why}. IPv6 is not forwarded here, and its service ports go unanswered`);
    }
  };

  /** ip6tables, asked for again while the last answer was only "not now". */
  const toolForV6 = async (): Promise<IptablesTool | null> => {
    if (found.v6Transient && options.redetect) {
      const again = await options.redetect();
      if (again.kind === "iptables") {
        const { v6, v6Problem, v6Transient } = again;
        found = { kind: "iptables", v4: found.v4, v6, v6Problem, v6Transient };
      }
    }
    if (found.v6Transient) throw new Error(`${found.v6Problem}; trying again`);
    return found.v6;
  };

  /** The filter chains, giving up the extras a kernel may lack, one at a time. */
  const filter = async (tool: IptablesTool, rules: ConnectorRules, fam: "ip" | "ip6") => {
    const attempts: IptablesFeatures[] = [
      { clampMss: true, reject: true },
      { clampMss: false, reject: true },
      ...(fam === "ip6"
        ? [
            { clampMss: true, reject: false },
            { clampMss: false, reject: false },
          ]
        : []),
    ];
    let first: unknown;
    for (const features of attempts) {
      try {
        await syncChains(tool, "filter", iptablesTables(rules, fam, features).filter);
        const without = [
          ...(features.clampMss ? [] : ["the MSS clamp (TCPMSS)"]),
          ...(features.reject ? [] : ["REJECT (dropping instead)"]),
        ];
        if (without.length > 0) {
          warnOnce(
            `${tool.name}: the kernel refused the full rules (${said(first)}); without ${without.join(" and ")}`,
          );
        }
        return;
      } catch (error) {
        first ??= error;
      }
    }
    throw first;
  };

  /** Nothing passes: the forward chain holds its drop alone, and no refusal chain. */
  const shut = (tool: IptablesTool) =>
    syncChains(tool, "filter", [
      forwardChain(covered),
      { chain: IPTABLES_CHAINS.reject, hooks: [], rules: null },
    ]);

  /**
   * Whether the jump and the drop for every covered interface are already
   * there. Throws when the table cannot be read: not knowing is not "missing".
   */
  const inPlace = async (tool: IptablesTool): Promise<boolean> => {
    const listing = await tool.run(["-t", "filter", "-S"]);
    if (listing.code !== 0) {
      throw new Error(
        `${tool.name} cannot read the filter table: ${firstLine(listing.stderr) || `exit code ${listing.code}`}`,
      );
    }
    const lines = new Set(listing.stdout.split("\n").map((line) => line.trim()));
    const chain = IPTABLES_CHAINS.forward;
    return (
      lines.has(`-A FORWARD -j ${chain}`) &&
      covered.every((entry) => lines.has(`-A ${chain} -i ${entry} -j DROP`))
    );
  };

  const shutBoth = async (one: (tool: IptablesTool) => Promise<void> = shut) => {
    // IPv4 first and on its own: whatever IPv6 says, this half is shut.
    await one(found.v4);
    const v6 = await toolForV6();
    if (!v6) return withoutV6(found.v6Problem ?? "ip6tables is not usable");
    try {
      await one(v6);
    } catch (error) {
      withoutV6(said(error));
    }
  };

  const shutUnlessInPlace = async (tool: IptablesTool) => {
    if (!(await inPlace(tool))) await shut(tool);
  };

  const apply = async (rules: ConnectorRules) => {
    const v6 = await toolForV6();
    const { v4 } = found;
    const guarded: ConnectorRules = { ...rules, guard };
    const wantsV6 = Boolean(rules.backend.ipv6);

    // Everything that can refuse does so before the way is opened.
    await filter(v4, guarded, "ip");
    covered = guardedInterfaces(guard, rules.interfaceName);
    let useV6 = v6;
    if (!v6) withoutV6(found.v6Problem ?? "ip6tables is not usable", wantsV6);
    else {
      try {
        await filter(v6, guarded, "ip6");
      } catch (error) {
        withoutV6(said(error), wantsV6);
        useV6 = null;
      }
    }
    if (useV6) await syncChains(useV6, "nat", iptablesTables(guarded, "ip6").nat);
    await syncChains(v4, "nat", iptablesTables(guarded, "ip").nat);
  };

  const clear = async () => {
    const problems: string[] = [];
    const attempt = (work: Promise<void>) => work.catch((error) => void problems.push(said(error)));
    // Shut first, then take the DNAT away: at no moment is more open than before.
    await attempt(shutBoth());
    for (const [fam, tool] of [
      ["ip", found.v4],
      ["ip6", found.v6],
    ] as const) {
      if (!tool) continue;
      // Any rules will do: only the chain names matter for taking them away.
      const empty: ConnectorRules = {
        interfaceName: "wave0",
        ownAddresses: [],
        backend: { ipv4: "" },
        ports: [],
        mtu: 1280,
      };
      const gone = iptablesTables(empty, fam).nat.map((spec) => ({ ...spec, rules: null }));
      await attempt(syncChains(tool, "nat", gone));
    }
    if (problems.length > 0) throw new Error(problems.join("; "));
  };

  const turn = inTurn();
  return {
    name: `iptables (${netfilter.v4.name})`,
    guard: () => turn.run(() => shutBoth()),
    ensureGuard: () => turn.run(() => shutBoth(shutUnlessInPlace)),
    render: (rules) => JSON.stringify({ v4: iptablesTables(rules, "ip"), v6: iptablesTables(rules, "ip6") }),
    apply: (_ruleset, rules) => turn.run(() => apply(rules)),
    clear: () => turn.last(clear),
  };
}

export function forwarderFor(netfilter: Netfilter, options: IptablesForwarderOptions = {}): Forwarder {
  if (netfilter.kind === "none") throw new Error(netfilter.reason);
  return netfilter.kind === "nft"
    ? nftForwarder({ guard: options.guard })
    : iptablesForwarder(netfilter, options);
}
