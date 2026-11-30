/**
 * The daemon's half of failing closed: nothing is forwarded from a tunnel until
 * a netmap's policy holds on it.
 *
 * The port filter (packet-filter.ts) arrives with the first netmap and can fail
 * to apply; a connector's DNAT is written by another process that knows nothing
 * of either. So between a start and the first policy -- and after a refused one
 * -- a packet from the tunnel to a service address would be rewritten and passed
 * on with nobody having judged it. This gate is what stands there instead.
 *
 * **In the filter table, on FORWARD, naming only the interface.** DNAT happens
 * in nat/PREROUTING, before this: a rewritten packet is a forwarded packet like
 * any other and the drop meets it whatever address it carries by then. It needs
 * no address (none is known before the first netmap), no conntrack match and no
 * table a small kernel may lack. A backend on this very machine is the one case
 * that leads to INPUT instead; there only what was DNATed is dropped, so the
 * device's own ports stay the policy's business. Where the kernel cannot tell
 * (no conntrack match), the gate goes without that half -- and counts as shut
 * only while no nat rule leads to this machine itself.
 *
 * Shut is the presence of the chain, open is its absence: a machine under a
 * policy that holds looks exactly as it did before. It is separate from the
 * connector's guard, which says *where* forwarding may lead; this says *when*.
 */
import { existsSync, readFileSync } from "node:fs";
import { isIP } from "node:net";
import { networkInterfaces } from "node:os";
import { type CommandResult, canonicalAddress, firstLine } from "./link.ts";
import {
  type ChainSpec,
  type IptablesTool,
  isTransient,
  NO_TABLE,
  syncChains,
  ToolError,
} from "./netfilter.ts";

export type Family = "ip" | "ip6";

export const gateTableName = (iface: string): string => `wave-gate-${iface}`;
export const gateChainName = (iface: string): string => `WAVE-GATE-${iface}`;

/** Whether this machine would pass a packet of this family from `iface` on to another interface. */
export type Forwards = (family: Family, iface: string) => boolean;

/** {@link Forwards} as the sysctls under `proc` say it. */
export const forwardsFrom =
  (proc = "/proc"): Forwards =>
  (family, iface) => {
    if (family === "ip6" && !existsSync(`${proc}/net/if_inet6`)) return false;
    const conf = `${proc}/sys/net/${family === "ip" ? "ipv4" : "ipv6"}/conf`;
    // The interface's own switch can be on with the others off. `default` is
    // what an interface made from now on starts with.
    return ["all", "default", iface].some((scope) => {
      try {
        return readFileSync(`${conf}/${scope}/forwarding`, "utf8").trim() !== "0";
      } catch (error) {
        // No such interface yet: `default` stands for it. Anything else that
        // cannot be read is not "off".
        return !(scope === iface && (error as NodeJS.ErrnoException).code === "ENOENT");
      }
    });
  };

export const systemForwards: Forwards = forwardsFrom();

const checkedName = (iface: string): string => {
  if (!/^[\w.-]{1,15}$/.test(iface)) throw new Error(`not an interface name: ${JSON.stringify(iface)}`);
  return iface;
};

/**
 * The gate as part of an `nft -f` document: shut, or taken away. Appended to
 * the policy's document it opens in the same commit that installs the policy.
 */
export function nftGate(iface: string, shut: boolean, dnatInput = true): string {
  const table = `inet ${gateTableName(checkedName(iface))}`;
  const lines = [`table ${table} {}`, `delete table ${table}`];
  if (shut) {
    lines.push(
      `table ${table} {`,
      "  chain forward {",
      "    type filter hook forward priority filter; policy accept;",
      `    iifname "${iface}" drop`,
      "  }",
      ...(dnatInput
        ? [
            "  chain input {",
            "    type filter hook input priority filter; policy accept;",
            `    iifname "${iface}" ct status dnat ct direction original drop`,
            "  }",
          ]
        : []),
      "}",
    );
  }
  return `${lines.join("\n")}\n`;
}

export function iptablesGateChain(iface: string, shut: boolean, dnatInput = true): ChainSpec {
  const match = `-i ${checkedName(iface)}`;
  return {
    chain: gateChainName(iface),
    hooks: [
      { from: "FORWARD", match },
      ...(dnatInput
        ? [{ from: "INPUT", match: `${match} -m conntrack --ctstate DNAT --ctdir ORIGINAL` }]
        : []),
    ],
    rules: shut ? ["-j DROP"] : null,
  };
}

/**
 * How iptables says it cannot match on conntrack: the extension is missing, the
 * kernel refuses its revision or the match itself (legacy), or the INPUT rule
 * is not taken (the nftables flavour, which ends that with exit code 4).
 */
const NO_CONNTRACK_MATCH =
  /couldn't load match .conntrack|extension conntrack revision \d+ not supported|no chain\/target\/match by that name|rule_(?:insert|append) failed \((?:no such file or directory|operation not supported|invalid argument)\): +rule in chain INPUT/i;

/** How nft says the same: the kernel will not process the rule with `ct status` in it. */
const NO_DNAT_STATUS =
  /could not process rule: (?:no such file or directory|operation not supported|protocol not supported)/i;

/**
 * Whether a refused gate may be written again without its INPUT half. Only the
 * answer "no such match" allows that: after any other failure the next try may
 * well install it, and rewriting the gate without would take away a drop that
 * already stands.
 */
export const lacksConntrackMatch = (result: CommandResult): boolean =>
  !isTransient(result) && NO_CONNTRACK_MATCH.test(result.stderr);

export const lacksDnatStatus = (result: CommandResult): boolean =>
  !isTransient(result) && NO_DNAT_STATUS.test(result.stderr) && result.stderr.includes("ct status");

/** What is said when the gate goes in without its INPUT half. */
export const withoutInputDrop = (tool: string, iface: string, said: string): string =>
  `WARNING: ${tool} cannot match DNATed packets here (${said}); forwarding from ${iface} is shut, ` +
  "but what is DNATed to this machine itself is not";

/** The addresses of this machine, in their one spelling. */
export type LocalAddresses = () => string[];

export const systemAddresses: LocalAddresses = () =>
  Object.values(networkInterfaces()).flatMap((entries) =>
    (entries ?? []).map((entry) => canonicalAddress(entry.address.split("%")[0] as string)),
  );

/** The address of a `--to-destination`; undefined for what is not exactly one. */
function destinationAddress(to: string): string | undefined {
  const bracketed = /^\[([^\]]+)\](?::[\d-]+)?$/.exec(to)?.[1];
  const bare = bracketed ?? (isIP(to) ? to : to.replace(/:[\d-]+$/, ""));
  return isIP(bare) ? canonicalAddress(bare) : undefined;
}

/**
 * The first rule of a `nat -S` listing that may send a packet arriving on an
 * interface to this machine itself: a REDIRECT, or a DNAT to one of its
 * addresses -- or to anything that cannot be read as one other address. Only
 * the chains such a packet passes are asked, PREROUTING and what it leads into:
 * Docker keeps a DNAT to 127.0.0.11 for the container's own lookups, behind
 * OUTPUT.
 */
export function localRewrite(listing: string, local: string[]): string | undefined {
  const rules = listing
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("-A "));
  const reached = new Set(["PREROUTING"]);
  // A set that grows while it is walked is walked to its end.
  for (const chain of reached) {
    for (const rule of rules) {
      if (rule.split(" ")[1] !== chain) continue;
      const target = / -[jg] (\S+)/.exec(rule)?.[1];
      if (target) reached.add(target);
    }
  }
  return rules.find((rule) => {
    if (!reached.has(rule.split(" ")[1] as string)) return false;
    if (/ -j REDIRECT\b/.test(rule)) return true;
    if (!/ -j DNAT\b/.test(rule)) return false;
    const address = destinationAddress(/ --to-destination (\S+)/.exec(rule)?.[1] ?? "");
    if (address === undefined) return true;
    return /^(?:127\.|0\.0\.0\.0$|::1?$)/.test(address) || local.includes(address);
  });
}

const hasInputDrop = (listing: string, chain: string): boolean =>
  listing.split("\n").some((line) => line.startsWith("-A INPUT ") && line.trim().endsWith(` -j ${chain}`));

/**
 * Shuts one family's gate, in one commit. A kernel that cannot match on
 * conntrack still gets the FORWARD drop, and that is logged. Throws on every
 * other failure, when not even the FORWARD drop holds -- and, with that drop
 * in, where a nat rule leads to this machine itself or that cannot be ruled
 * out: the half that is missing is the one that would stop it.
 *
 * "Invalid argument" and its like do not prove that the match is missing. So an
 * INPUT drop that stands is never taken away for one.
 */
export async function shutIptablesGate(
  tool: IptablesTool,
  iface: string,
  log: (message: string) => void = console.log,
  local: LocalAddresses = systemAddresses,
): Promise<void> {
  try {
    await syncChains(tool, "filter", [iptablesGateChain(iface, true)]);
  } catch (error) {
    if (!(error instanceof ToolError) || !lacksConntrackMatch(error.result)) throw error;
    const standing = await tool.run(["-t", "filter", "-S"]);
    if (standing.code !== 0 || hasInputDrop(standing.stdout, gateChainName(iface))) throw error;
    await syncChains(tool, "filter", [iptablesGateChain(iface, true, false)]);
    const nat = await tool.run(["-t", "nat", "-S"]);
    let open: string | undefined;
    if (nat.code === 0) {
      const rule = localRewrite(nat.stdout, local());
      if (rule) open = `a nat rule leads to this machine itself (${rule})`;
    } else if (!NO_TABLE.test(nat.stderr)) {
      open = `the nat table cannot be read (${firstLine(nat.stderr)})`;
    }
    if (open) {
      throw new ToolError(
        `${tool.name} cannot match DNATed packets here (${error.message}) and ${open}; ` +
          `what is forwarded from ${iface} is dropped, what is DNATed to this machine is not`,
        error.result,
      );
    }
    log(
      `${withoutInputDrop(tool.name, iface, error.message)}. No nat rule leads here now; ` +
        "one added later is seen only when the gate is next shut",
    );
  }
}

export const openIptablesGate = (tool: IptablesTool, iface: string): Promise<void> =>
  syncChains(tool, "filter", [iptablesGateChain(iface, false)]);
