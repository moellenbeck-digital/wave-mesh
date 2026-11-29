/**
 * Which of Linux' two packet filter interfaces this machine can use, and the
 * little there is to share between the two users of iptables: the port filter
 * of a policy (packet-filter.ts) and the forwarding rules of a connector.
 *
 * nftables is the first choice. Some kernels have none -- Synology's DSM 7 on
 * 4.4 is one -- and there it is iptables or nothing. "Is nft there" is asked
 * of the kernel, not of the PATH: an image that ships the binary on a kernel
 * without nf_tables has no nftables.
 */

import {
  type CommandResult,
  type CommandRunner,
  firstLine,
  type InputRunner,
  spawnRunner,
  spawnWithInput,
} from "./link.ts";

export type NetfilterMode = "auto" | "nft" | "iptables";

/** `WAVE_NETFILTER`. A typo is refused: guessing which filter was meant is how none gets installed. */
export function netfilterMode(env: Record<string, string | undefined> = process.env): NetfilterMode {
  const value = env.WAVE_NETFILTER?.trim().toLowerCase() || "auto";
  if (value === "auto" || value === "nft" || value === "iptables") return value;
  throw new Error(`WAVE_NETFILTER must be auto, nft or iptables, not "${env.WAVE_NETFILTER}"`);
}

/** One flavour of iptables for one address family: `iptables-legacy` and its restore. */
export interface IptablesTool {
  name: string;
  run: CommandRunner;
  restore: InputRunner;
}

export interface NetfilterProbes {
  nft: CommandRunner;
  /** Candidates in the order they are tried; the first that can list a table wins. */
  iptables: IptablesTool[];
  ip6tables: IptablesTool[];
}

export interface IptablesNetfilter {
  kind: "iptables";
  v4: IptablesTool;
  /** Null when no ip6tables works here; `v6Problem` says why. */
  v6: IptablesTool | null;
  v6Problem?: string;
  /** `v6` is null only because the question could not be answered just now: ask again. */
  v6Transient?: boolean;
}

export type Netfilter =
  | { kind: "nft" }
  | IptablesNetfilter
  /** `transient`: the question went unanswered, which says nothing about this machine. */
  | { kind: "none"; reason: string; transient?: boolean };

/** A binary that is not there is an answer (127), not an exception. */
const quietRunner = (binary: string): CommandRunner => {
  const run = spawnRunner(binary, { LC_ALL: "C", LANG: "C" });
  return async (args) => {
    try {
      return await run(args);
    } catch (error) {
      return { code: 127, stdout: "", stderr: error instanceof Error ? error.message : String(error) };
    }
  };
};

/**
 * How long one call waits for the xtables lock. Two writers share it here (the
 * daemon and the connector), and without `-w` the loser fails at once with
 * exit code 4 -- listing included, in the legacy flavour.
 */
export const XTABLES_WAIT_SECONDS = 10;

/** Every call of this tool, `-restore` included, waits for the lock. */
export const iptablesTool = (
  name: string,
  run: CommandRunner = quietRunner(name),
  restore: InputRunner = spawnWithInput(`${name}-restore`),
): IptablesTool => {
  // The two-word form: iptables 1.8 reads it in both programs.
  const wait = String(XTABLES_WAIT_SECONDS);
  return {
    name,
    run: (args) => run(["-w", wait, ...args]),
    restore: (args, input) => restore([...args, "--wait", wait], input),
  };
};

/**
 * Exit code 4 is iptables' "resource problem": the lock, or memory. The words
 * are the kernel's and the tools' own, libiptc's included.
 */
const TRANSIENT =
  /xtables lock|resource temporarily unavailable|resource busy|interrupted system call|cannot allocate memory|memory allocation problem|no buffer space available|EAGAIN|ENOMEM|ENOBUFS/i;

/**
 * An exit code 4 that is neither, unless the words above say so: the nftables
 * flavour of iptables on a kernel without nf_tables (Synology DSM 7, 4.4)
 * cannot even ask for the ruleset's generation, and never will.
 */
const NO_NF_TABLES = /could not fetch rule set generation id/i;

/**
 * And one more: the nftables flavour ends a commit the kernel refused with exit
 * code 4 as well. A rule it will not take for want of such a thing here will
 * not be taken next time either. Other errors of a commit stay transient, and
 * so does a commit that names one of these *and* one of the words above.
 */
const RULE_REFUSED =
  /\brule_(?:insert|append) failed \((?:no such file or directory|operation not supported|invalid argument)\)/i;

/** A failure that says nothing about what this machine can do: the next try may well work. */
export const isTransient = (result: CommandResult): boolean =>
  TRANSIENT.test(result.stderr) ||
  (result.code === 4 && !NO_NF_TABLES.test(result.stderr) && !RULE_REFUSED.test(result.stderr));

/** A tool's complaint in one line. The nftables flavour puts the reason under its own name. */
export function complaint(stderr: string): string {
  const [first = "", second] = stderr.trim().split("\n");
  const name = first.trimEnd();
  return name.endsWith(":") && second ? firstLine(`${name} ${second.trim()}`) : firstLine(first);
}

/**
 * The distribution's own `iptables` first: where it works, it is the one the
 * rest of the machine writes with. Where it is the nftables flavour on a
 * kernel without nf_tables it cannot list anything, and `-legacy` is next.
 */
export const systemProbes = (): NetfilterProbes => ({
  nft: quietRunner("nft"),
  iptables: [iptablesTool("iptables"), iptablesTool("iptables-legacy")],
  ip6tables: [iptablesTool("ip6tables"), iptablesTool("ip6tables-legacy")],
});

/**
 * The first candidate that can list a table, or what each of them said. A
 * candidate that was only held up ends the search: taking the next flavour for
 * that would put the rules where nothing else here writes.
 */
async function usable(
  candidates: IptablesTool[],
): Promise<{ tool: IptablesTool } | { problem: string; transient: boolean }> {
  const problems: string[] = [];
  for (const tool of candidates) {
    let said = "";
    for (const table of ["filter", "nat"]) {
      const result = await tool.run(["-t", table, "-S"]);
      if (result.code === 0) return { tool };
      if (isTransient(result)) {
        const now = `${tool.name}: ${firstLine(result.stderr) || `exit code ${result.code}`}`;
        return { problem: [...problems, now].join("; "), transient: true };
      }
      said ||= result.code === 127 ? "not installed" : firstLine(result.stderr);
    }
    problems.push(`${tool.name}: ${said}`);
  }
  return { problem: problems.join("; "), transient: false };
}

export async function detectNetfilter(
  mode: NetfilterMode,
  probes: NetfilterProbes = systemProbes(),
): Promise<Netfilter> {
  // Asked for by name: taken at its word, and the first rule says if it cannot.
  if (mode === "nft") return { kind: "nft" };

  let nftSaid = "";
  let nftHeldUp = false;
  if (mode === "auto") {
    const nft = await probes.nft(["list", "tables"]);
    if (nft.code === 0) return { kind: "nft" };
    // Held up is not absent: on a machine that only has nft, calling this "no
    // filter" would leave it forwarding with nobody asking again.
    nftHeldUp = isTransient(nft);
    nftSaid = nft.code === 127 && !nftHeldUp ? "not installed" : firstLine(nft.stderr);
  }

  const v4 = await usable(probes.iptables);
  if ("problem" in v4) {
    return {
      kind: "none",
      reason:
        mode === "auto"
          ? `neither nft nor iptables is usable (nft: ${nftSaid}; ${v4.problem})`
          : `iptables is not usable (${v4.problem})`,
      ...(nftHeldUp || v4.transient ? { transient: true } : {}),
    };
  }
  const v6 = await usable(probes.ip6tables);
  return "tool" in v6
    ? { kind: "iptables", v4: v4.tool, v6: v6.tool }
    : {
        kind: "iptables",
        v4: v4.tool,
        v6: null,
        v6Problem: `ip6tables is not usable (${v6.problem})`,
        ...(v6.transient ? { v6Transient: true } : {}),
      };
}

/**
 * Detection for a long-running process: remembered once it found something,
 * asked again while it found nothing -- a module loaded later counts -- or
 * while IPv6 is only missing because the question failed in passing.
 */
export function netfilterSelector(
  env: Record<string, string | undefined> = process.env,
  probes: () => NetfilterProbes = systemProbes,
): () => Promise<Netfilter> {
  let found: Netfilter | undefined;
  return async () => {
    if (found) return found;
    const result = await detectNetfilter(netfilterMode(env), probes());
    const passing = result.kind === "iptables" && result.v6Transient;
    if (result.kind !== "none" && !passing) found = result;
    return result;
  };
}

/** A chain of our own, and the built-in chains that lead into it. */
export interface ChainSpec {
  chain: string;
  hooks: { from: string; match?: string }[];
  /** Everything after `-A <chain>`, in order. Null takes the chain away. */
  rules: string[] | null;
}

/** A call that failed, with all the tool said: what to do next may depend on it. */
export class ToolError extends Error {
  constructor(
    message: string,
    readonly result: CommandResult,
  ) {
    super(message);
  }
}

/** A table the kernel does not have holds nothing of ours. */
export const NO_TABLE = /table does not exist/i;

/**
 * The `iptables-restore --noflush` document that makes one table hold exactly
 * these chains, given what `-S` says it holds now. Empty when there is
 * nothing to do.
 *
 * With `--noflush` a chain declared in the document is emptied and nothing else
 * in the table is touched, so the document rebuilds our chains whole. The
 * jumps live in built-in chains that are not ours to empty: every existing one
 * is deleted by its own text and one is inserted again at the top, all in the
 * same commit. Applying it twice is applying it once.
 */
export function restoreDocument(table: string, listing: string, chains: ChainSpec[]): string {
  const lines = listing.split("\n").map((line) => line.trim());
  const existing = new Set(lines.filter((line) => line.startsWith("-N ")).map((line) => line.slice(3)));
  const declare: string[] = [];
  const unhook: string[] = [];
  const write: string[] = [];
  const drop: string[] = [];

  for (const spec of chains) {
    const present = existing.has(spec.chain);
    if (spec.rules === null && !present) continue;
    declare.push(`:${spec.chain} - [0:0]`);
    for (const line of lines) {
      if (!line.startsWith("-A ") || line.startsWith(`-A ${spec.chain} `)) continue;
      const words = line.split(/\s+/);
      if (words[words.indexOf("-j") + 1] === spec.chain && words.includes("-j")) {
        unhook.push(`-D ${line.slice(3)}`);
      }
    }
    if (spec.rules === null) {
      drop.push(`-X ${spec.chain}`);
      continue;
    }
    for (const rule of spec.rules) write.push(`-A ${spec.chain} ${rule}`);
    // Last: nothing leads into a chain before it is filled.
    for (const hook of spec.hooks) {
      write.push(`-I ${hook.from} 1${hook.match ? ` ${hook.match}` : ""} -j ${spec.chain}`);
    }
  }
  if (declare.length === 0) return "";
  return `${[`*${table}`, ...declare, ...unhook, ...write, ...drop, "COMMIT"].join("\n")}\n`;
}

/** Brings one table in line with `chains`, in one commit. Throws with the tool's own complaint. */
export async function syncChains(tool: IptablesTool, table: string, chains: ChainSpec[]): Promise<void> {
  const listing = await tool.run(["-t", table, "-S"]);
  if (listing.code !== 0) {
    if (chains.every((spec) => spec.rules === null) && NO_TABLE.test(listing.stderr)) return;
    throw new ToolError(`${tool.name} cannot read the ${table} table: ${complaint(listing.stderr)}`, listing);
  }
  const document = restoreDocument(table, listing.stdout, chains);
  if (!document) return;
  const result = await tool.restore(["--noflush"], document);
  if (result.code !== 0) {
    throw new ToolError(
      `${tool.name}-restore refused the ${table} rules: ${complaint(result.stderr)}`,
      result,
    );
  }
}
