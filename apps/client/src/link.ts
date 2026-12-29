import type { FilterRule } from "@wave/proto";
import type { HostFirewallBlock } from "./host-firewall.ts";

/**
 * Interface, address and route handling. What the two platforms have in
 * common lives here; the commands themselves are in link-linux.ts and
 * link-darwin.ts, chosen by link-platform.ts.
 */

export interface CommandResult {
  code: number;
  stdout: string;
  stderr: string;
}

export type CommandRunner = (args: string[]) => Promise<CommandResult>;

/**
 * A command that set up the interface, its addresses or its routes failed.
 * Its own class because such a failure at start is usually a race with the
 * kernel or with ourselves, not a fault that stays: the daemon tries the start
 * again a few times instead of leaving the wave "failed" until a restart.
 */
export class LinkCommandError extends Error {
  override name = "LinkCommandError";
}

/** A command that takes a document on stdin, the way `nft -f -` does. */
export type InputRunner = (args: string[], input: string) => Promise<CommandResult>;

export const spawnWithInput =
  (binary: string): InputRunner =>
  async (args, input) => {
    let proc: ReturnType<typeof Bun.spawn>;
    try {
      proc = Bun.spawn([binary, ...args], { stdin: "pipe", stdout: "pipe", stderr: "pipe" });
    } catch (error) {
      // Not installed is an answer, not a crash: the caller says what it means.
      return { code: 127, stdout: "", stderr: error instanceof Error ? error.message : String(error) };
    }
    const stdin = proc.stdin as import("bun").FileSink;
    stdin.write(input);
    await stdin.end();
    const [stdout, stderr] = await Promise.all([
      new Response(proc.stdout as ReadableStream).text(),
      new Response(proc.stderr as ReadableStream).text(),
    ]);
    return { code: await proc.exited, stdout, stderr };
  };

/**
 * The same, for a tool that only reads a regular file: the `-` in `args` is
 * replaced by the path of a file holding `input`, removed again afterwards.
 *
 * nft is such a tool in the version Ubuntu 24.04 ships (1.0.9): `nft -f -`
 * answers `Not a regular file: "/dev/stdin"`, while newer ones read the pipe.
 * Found by the ACL e2e test on its first CI run -- every Linux desktop on that
 * release would have run without its ports. The file is 0600 in a directory
 * of its own: it is the device's firewall, not something to leave lying about.
 */
export const spawnWithInputFile =
  (binary: string): InputRunner =>
  async (args, input) => {
    const { mkdtemp, rm, writeFile } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    let dir: string | undefined;
    try {
      dir = await mkdtemp(join(tmpdir(), "wave-"));
      const path = join(dir, "input");
      await writeFile(path, input, { mode: 0o600 });
      return await spawnRunner(binary)(args.map((arg) => (arg === "-" ? path : arg)));
    } catch (error) {
      // 127 means the tool is not there, and only that: a full disk must not
      // read as "no filter on this machine".
      const missing = (error as { code?: string }).code === "ENOENT" && dir !== undefined;
      const stderr = error instanceof Error ? error.message : String(error);
      return { code: missing ? 127 : 1, stdout: "", stderr };
    } finally {
      if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  };

/**
 * Whether the ports of a wave's policy hold on this device. Who may reach it
 * at all is the netmap's, and holds everywhere; this is the part each
 * platform has to do itself.
 */
export interface FilterResult {
  enforced: boolean;
  /** Why not, when not. */
  reason?: string;
  /**
   * Only where the filter failed and forwarding is at stake (Linux), and a
   * reason to try again. "held": nothing is forwarded from the interface until
   * the filter is in. "open": that could not be assured either, so the tunnel
   * must not be given any peer.
   */
  forwarding?: "held" | "open";
}

/** The first line of a tool's complaint, short enough for a log line. */
export const firstLine = (text: string): string => (text.trim().split("\n")[0] ?? "").slice(0, 200);

/**
 * The answer of a platform that cannot filter yet: macOS would need pf and an
 * anchor of its own, Windows the filtering platform. Named, not faked -- the
 * same rule as `UnsupportedPlatform` in the tray -- and without a policy there
 * is nothing missing, so that case is simply true.
 */
export const unenforcedFilter = (platform: string, rules: FilterRule[] | null): FilterResult =>
  rules === null
    ? { enforced: true }
    : { enforced: false, reason: `ports are not enforced on ${platform} yet` };

export const spawnRunner =
  (binary: string, env?: Record<string, string>): CommandRunner =>
  async (args) => {
    const proc = Bun.spawn([binary, ...args], {
      stdout: "pipe",
      stderr: "pipe",
      ...(env ? { env: { ...process.env, ...env } } : {}),
    });
    const [stdout, stderr] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
    ]);
    return { code: await proc.exited, stdout, stderr };
  };

/** How a filter is to be written. */
export interface FilterOptions {
  /** Success does not open forwarding: the netmap is not in as a whole. */
  keepShut?: boolean;
  /**
   * Asked right before forwarding is opened, after whatever the filter had to
   * wait for: false once the caller is being stopped.
   */
  mayOpen?: () => boolean;
}

/** Everything the tunnel needs from the operating system's network stack. */
export interface LinkBackend {
  setUp(iface: string, mtu: number): Promise<void>;
  /** Makes the interface carry exactly `desired`. */
  syncAddresses(iface: string, desired: string[]): Promise<{ added: string[]; removed: string[] }>;
  /**
   * WireGuard's AllowedIPs are a cryptographic filter, not a routing table --
   * the kernel still needs routes to send anything into the tunnel. Routes the
   * netmap no longer asks for are removed: everything routed through this
   * interface was put there by us, and a leftover keeps hijacking an address
   * the wave has given up.
   */
  syncRoutes(iface: string, desired: string[]): Promise<{ added: string[]; removed: string[] }>;
  /**
   * Shuts forwarding from the interface until {@link syncFilter} succeeds
   * (forward-gate.ts); the interface need not exist yet. Returns null when
   * nothing can be forwarded from it unjudged -- shut, or this machine neither
   * forwards nor filters -- and otherwise why, for the caller to try again.
   * Never throws. Absent where wave forwards nothing (macOS, Windows).
   */
  holdForwarding?(iface: string): Promise<string | null>;
  /**
   * Whether the gate of {@link holdForwarding} stands right now: true where it
   * does, false where it does not, null where that could not be told. A tunnel
   * that has opened it asks, because something outside it can shut it again.
   * Never throws. Absent where there is no gate.
   */
  forwardingHeld?(iface: string): Promise<boolean | null>;
  /** Tears the interface down; a missing interface is not an error. */
  remove(iface: string): Promise<void>;
  /**
   * Where our resolver should listen for this platform. The tunnel address is
   * the obvious choice, but it only works where the kernel delivers packets to
   * an interface's own address locally.
   *
   * Address and port are decided together because a device in several waves
   * runs a resolver per wave: on Linux each has a tunnel address of its own and
   * port 53 is free on all of them, while on macOS they share loopback and only
   * the port can tell them apart. `index` is the wave's number, the same one in
   * `wave0`, `wave1`.
   */
  resolverEndpoint(tunnelAddress: string, index?: number): { address: string; port: number };
  /**
   * Routes only the given suffixes to our resolver and leaves the rest of the
   * system's name resolution untouched. Says what it managed rather than
   * returning a bare yes/no -- taking over the global resolver instead would
   * break every other name on the machine, so we decline rather than improvise.
   */
  configureDns(iface: string, dns: DnsSettings): Promise<DnsResult>;
  /** Undoes {@link configureDns}; never fails. */
  revertDns(iface: string, dns: DnsSettings): Promise<void>;
  /**
   * Lets in over this interface only what the wave's policy names (M7, stage
   * two), or everything again with `rules` null. Success opens what
   * {@link holdForwarding} shut; a failure shuts it. Never throws: a filter that
   * cannot be installed must not take the tunnel down, it has to be said --
   * who may reach the device is still limited by the netmap.
   */
  syncFilter(iface: string, rules: FilterRule[] | null, options?: FilterOptions): Promise<FilterResult>;
  /**
   * Whether a firewall of this machine drops incoming TCP on `port` over this
   * interface -- what keeps the pier away from a name put out with `wave
   * expose` while the name still works from here (host-firewall.ts). Null
   * when nothing is in the way, and where the platform is not asked at all.
   */
  hostFirewall(iface: string, port: number): Promise<HostFirewallBlock | null>;
  /**
   * The same for several interfaces at once, only the blocked ones in the
   * answer. The firewall is asked once, not once per wave. Absent where
   * {@link hostFirewall} has nothing to ask either.
   */
  hostFirewalls?(ifaces: string[], port: number): Promise<Map<string, HostFirewallBlock>>;
}

export interface DnsSettings {
  /** Address our resolver listens on. */
  resolver: string;
  /** Its port. Only ever something other than 53 where 53 is already taken. */
  port?: number;
  /**
   * Zones to send there whole -- the name and everything under it: the wave's
   * own zone where it is a reserved one, plus any delegated ones.
   */
  suffixes: string[];
  /**
   * Single names to send there, and nothing beside or beneath them. Used when
   * the wave's zone is a domain the user owns: only the names the wave knows
   * are routed, so the apex and `www` of that domain resolve as ever.
   */
  names?: string[];
  /**
   * The wave's own zone, to be used as a search domain as well, so that a bare
   * `laptop` finds `laptop.rl.wave.internal`. Only this one: the delegated
   * suffixes belong to someone else, and appending them to every unqualified
   * name would change how names outside the wave resolve. Absent where the zone
   * is not ours alone; a search domain would then catch the whole domain.
   */
  search?: string;
}

/**
 * Routing and searching are separate abilities, and not every platform has
 * both. Saying which one is missing lets the caller name the gap instead of
 * leaving the user to wonder why `ping laptop` fails while the full name works.
 */
export interface DnsResult {
  /** Names under the suffixes reach our resolver. */
  routed: boolean;
  /** A bare hostname is completed with the wave's zone. */
  searched: boolean;
}

/**
 * The kernel prints IPv6 addresses with leading zeros stripped, so a string
 * comparison against what we asked for would wrongly look like a mismatch and
 * make us add the same address twice.
 */
export function canonicalAddress(cidr: string): string {
  const [address, prefix] = cidr.split("/");
  if (!address?.includes(":")) return cidr;
  const normalized = canonicalIpv6(address);
  return prefix ? `${normalized}/${prefix}` : normalized;
}

/**
 * The one spelling of an IPv6 address (RFC 5952), as the URL parser writes it:
 * `fd7a:1:0::2` and `fd7a:1::2` are the same address. What it does not read --
 * a zone, say -- is only lower-cased.
 */
function canonicalIpv6(address: string): string {
  try {
    return new URL(`http://[${address}]`).hostname.slice(1, -1);
  } catch {
    return address.toLowerCase();
  }
}

/**
 * The address diff both backends work from. Link-local addresses are the
 * kernel's, not ours -- removing them would break neighbour discovery.
 */
export function diffAddresses(current: string[], desired: string[]): { add: string[]; remove: string[] } {
  const currentCanonical = new Set(current.map(canonicalAddress));
  const desiredCanonical = new Set(desired.map(canonicalAddress));
  return {
    add: desired.filter((address) => !currentCanonical.has(canonicalAddress(address))),
    remove: current.filter(
      (address) => !desiredCanonical.has(canonicalAddress(address)) && !address.startsWith("fe80:"),
    ),
  };
}

export const isIpv6 = (cidr: string): boolean => cidr.includes(":");

/** The number in "wave3", which is what keeps two waves' resolvers apart. */
export const interfaceIndex = (interfaceName: string): number => {
  const match = /(\d+)$/.exec(interfaceName);
  return match?.[1] ? Number(match[1]) : 0;
};

/** Routing tables print a host route without its /32 or /128 suffix. */
export const normalizeRoute = (route: string): string => route.replace(/\/(32|128)$/, "");
