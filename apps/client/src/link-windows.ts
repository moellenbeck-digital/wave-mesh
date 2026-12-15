/**
 * The Windows backend.
 *
 * Everything here goes through PowerShell rather than `netsh`, and that is the
 * one decision worth explaining: netsh prints for humans and is *localised*, so
 * on a German installation `netsh interface ipv4 show addresses` answers with
 * "IP-Adresse" and every parser written against the English output silently
 * finds nothing. The NetTCPIP cmdlets return objects whose property names are
 * the same in every language, and `ConvertTo-Json` makes them parseable without
 * guessing at column positions.
 *
 * Two further differences from Linux and macOS:
 *
 *  - The adapter belongs to the wireguard-go process the way a utun does on
 *    macOS: wintun creates it, and it disappears when that process ends. So
 *    `remove()` signals a pid rather than deleting an interface.
 *  - Split DNS is the NRPT (Name Resolution Policy Table), which is exactly the
 *    primitive we want: a rule sends one namespace to one server and leaves the
 *    rest of the system's resolution alone. Unlike macOS, the search side works
 *    too -- a connection-specific suffix belongs to the adapter, so setting it
 *    reaches no further than this tunnel.
 */

import { existsSync, readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import type { FilterRule } from "@wave/proto";
import {
  type CommandRunner,
  canonicalAddress,
  type DnsResult,
  type DnsSettings,
  diffAddresses,
  type FilterResult,
  firstLine,
  isIpv6,
  type LinkBackend,
  normalizeRoute,
  spawnRunner,
} from "./link.ts";
import { windowsFirewallScript } from "./packet-filter.ts";

/** Where `wave install` puts the binary, and what else only administrators may write. */
export const windowsInstallDir = (env: NodeJS.ProcessEnv = process.env): string =>
  join(env.PROGRAMFILES ?? "C:\\Program Files", "wave");

/**
 * Where we keep the per-interface pid files: under the install directory.
 *
 * The daemon, as LocalSystem, ends whatever process such a file names. Under
 * ProgramData, where they used to be, any account could have made the folder
 * first and kept the right to rewrite them -- and so to choose the process.
 */
export const runDir = (env: NodeJS.ProcessEnv = process.env): string => join(windowsInstallDir(env), "run");

export const pidFilePath = (iface: string, env: NodeJS.ProcessEnv = process.env): string =>
  join(runDir(env), `${iface}.pid`);

/**
 * PowerShell single-quoted string; doubling is how a quote escapes itself.
 *
 * All five of them: PowerShell's tokenizer ends such a string at the
 * typographic quotes (U+2018 to U+201B) as readily as at the plain one, so a
 * value that only had `'` doubled could still close the string and go on as
 * script.
 */
export const psQuote = (value: string): string =>
  `'${value.replace(/['\u2018-\u201B]/g, (quote) => quote + quote)}'`;

/**
 * `ConvertTo-Json` emits a bare object for one result and an array for several,
 * and nothing at all for none -- so all three have to be folded into a list
 * before anything reads it.
 */
export function parseJsonList(output: string): Record<string, unknown>[] {
  const text = output.trim();
  if (!text) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  if (parsed === null) return [];
  return (Array.isArray(parsed) ? parsed : [parsed]) as Record<string, unknown>[];
}

/** `Get-NetIPAddress` reports address and prefix separately; we want CIDRs. */
export function parseAddresses(output: string): string[] {
  const found: string[] = [];
  for (const entry of parseJsonList(output)) {
    const address = entry.IPAddress;
    const prefix = entry.PrefixLength;
    if (typeof address !== "string" || typeof prefix !== "number") continue;
    // The kernel appends the zone to a link-local address, as it does elsewhere.
    found.push(`${address.split("%")[0]}/${prefix}`);
  }
  return found;
}

/** Windows' own, not ours: APIPA (169.254.0.0/16) and IPv6 link-local (fe80::/10). */
export function isLinkLocal(address: string): boolean {
  const bare = (address.split("/")[0] ?? address).split("%")[0] ?? address;
  if (bare.startsWith("169.254.")) return true;
  return /^fe[89ab][0-9a-f]:/i.test(bare);
}

// What the CIM enums serialise to (ConvertTo-Json writes the number). Prefix:
// WellKnown 2, Dhcp 3, RouterAdvertisement 4. Suffix: WellKnown 2, Dhcp 3,
// Link 4, Random 5. Manual (1) is what New-NetIPAddress produces.
const FOREIGN_PREFIX_ORIGIN = new Set<unknown>(["WellKnown", "Dhcp", "RouterAdvertisement", 2, 3, 4]);
const FOREIGN_SUFFIX_ORIGIN = new Set<unknown>(["WellKnown", "Dhcp", "Link", "Random", 2, 3, 4, 5]);

/**
 * The addresses on this interface that we may remove: the ones we could have
 * put there. Windows hands the adapter a link-local address of its own, and
 * `Remove-NetIPAddress` cannot find it in the active store -- the error ends
 * the whole bring-up. Anything the system assigned (link-local, DHCP, router
 * advertisement, random suffix) is left alone, wave manages only its own.
 */
export function parseManagedAddresses(output: string): string[] {
  const found: string[] = [];
  for (const entry of parseJsonList(output)) {
    const address = entry.IPAddress;
    const prefix = entry.PrefixLength;
    if (typeof address !== "string" || typeof prefix !== "number") continue;
    if (isLinkLocal(address)) continue;
    if (FOREIGN_PREFIX_ORIGIN.has(entry.PrefixOrigin) || FOREIGN_SUFFIX_ORIGIN.has(entry.SuffixOrigin))
      continue;
    found.push(`${address.split("%")[0]}/${prefix}`);
  }
  return found;
}

/**
 * The routes on this interface that we could have put there.
 *
 * Windows derives routes from every address -- the on-link prefix, the host
 * route to ourselves, multicast -- and deleting those breaks the adapter. It
 * marks them `Local`, while a route added with `New-NetRoute` is `NetMgmt`.
 * That flag is this platform's answer to the S/I/i/m flags on macOS.
 */
export function parseRoutes(output: string): string[] {
  const routes: string[] = [];
  for (const entry of parseJsonList(output)) {
    const destination = entry.DestinationPrefix;
    if (typeof destination !== "string") continue;
    if (entry.Protocol !== "NetMgmt" && entry.Protocol !== 3) continue;
    routes.push(destination);
  }
  return routes;
}

/**
 * Every destination on this interface, whoever put it there.
 *
 * The protocol filter above answers one question -- "may we delete this?" --
 * and that is the wrong one to ask before adding. A prefix that already points
 * into the tunnel needs no second route, and asking for one is not merely
 * redundant: `New-NetRoute` refuses an instance that already exists (Windows
 * system error 87), and the refusal ends the whole bring-up. Windows derives a
 * host route from every address the adapter holds and marks it `Local`, so a
 * prefix we hold ourselves is enough to run into it.
 */
export function parseRouteDestinations(output: string): string[] {
  const routes: string[] = [];
  for (const entry of parseJsonList(output)) {
    const destination = entry.DestinationPrefix;
    if (typeof destination === "string") routes.push(destination);
  }
  return routes;
}

/**
 * Windows takes a command line of 32,767 characters and no more. Kept well
 * below that: the path of powershell.exe, its switches and quoting count too.
 */
const MAX_SCRIPT_LENGTH = 24_000;

/**
 * Joins statements into as few scripts as fit a command line each.
 *
 * Starting powershell.exe and loading its network modules costs over a second,
 * the statement itself next to nothing. One process per route and per name had
 * a wave of nine devices take a minute to come up (measured 15.12.2026).
 */
export function batchScripts(statements: string[], limit = MAX_SCRIPT_LENGTH): string[] {
  const scripts: string[] = [];
  let current = "";
  for (const statement of statements) {
    if (current && current.length + 1 + statement.length > limit) {
      scripts.push(current);
      current = "";
    }
    current = current ? `${current}\n${statement}` : statement;
  }
  if (current) scripts.push(current);
  return scripts;
}

export interface WindowsLinkOptions {
  /** Injectable so the tests never shell out. */
  powershell?: CommandRunner;
  kill?: (pid: number) => void;
  pidFile?: (iface: string) => string;
  removeFile?: (path: string) => Promise<void>;
  readPid?: (path: string) => string | null;
}

export class WindowsLink implements LinkBackend {
  private readonly powershell: CommandRunner;
  private readonly kill: (pid: number) => void;
  private readonly pidFile: (iface: string) => string;
  private readonly removeFile: (path: string) => Promise<void>;
  private readonly readPid: (path: string) => string | null;

  constructor(options: WindowsLinkOptions = {}) {
    this.powershell =
      options.powershell ??
      ((args) => spawnRunner("powershell.exe")(["-NoProfile", "-NonInteractive", "-Command", ...args]));
    this.kill = options.kill ?? ((pid) => process.kill(pid, "SIGTERM"));
    this.pidFile = options.pidFile ?? ((iface) => pidFilePath(iface));
    this.removeFile = options.removeFile ?? ((path) => rm(path, { force: true }));
    this.readPid =
      options.readPid ?? ((path) => (existsSync(path) ? readFileSync(path, "utf8").trim() : null));
  }

  private async ps(script: string): Promise<string> {
    const result = await this.powershell([script]);
    if (result.code !== 0) throw new Error(`powershell failed: ${result.stderr.trim() || script}`);
    return result.stdout;
  }

  /**
   * Runs changes in order, in as few processes as possible. `-ErrorAction Stop`
   * in a statement ends its script there and fails it, so nothing after a
   * failed change runs -- as if each had been a call of its own.
   */
  private async change(statements: string[]): Promise<void> {
    for (const script of batchScripts(statements)) await this.ps(script);
  }

  /**
   * Windows delivers a packet addressed to one of its own interface addresses
   * locally, so the resolver can listen on the tunnel address itself -- and
   * because every wave has an address of its own, port 53 is free on each. That
   * matters more here than on Linux: an NRPT rule names a server but has no
   * field for a port, so a resolver anywhere else would be unreachable.
   */
  resolverEndpoint(tunnelAddress: string, _index = 0): { address: string; port: number } {
    return { address: tunnelAddress, port: 53 };
  }

  async setUp(iface: string, mtu: number): Promise<void> {
    // wintun brings the adapter up as it creates it; only the MTU is ours. The
    // store is the active one throughout: a setting that outlived the tunnel
    // would apply to an adapter that no longer exists.
    await this.ps(
      `Set-NetIPInterface -InterfaceAlias ${psQuote(iface)} -NlMtuBytes ${mtu} ` +
        "-PolicyStore ActiveStore -ErrorAction Stop",
    );
  }

  async syncAddresses(iface: string, desired: string[]) {
    const current = parseManagedAddresses(
      await this.ps(
        `Get-NetIPAddress -InterfaceAlias ${psQuote(iface)} -ErrorAction SilentlyContinue | ` +
          "Select-Object IPAddress,PrefixLength,PrefixOrigin,SuffixOrigin | ConvertTo-Json -Compress",
      ),
    );
    const { add, remove } = diffAddresses(current, desired);
    const changes: string[] = [];

    for (const address of add) {
      const [bare, prefix] = address.split("/");
      // Asked again inside the script, as for routes: the listing above is a
      // moment old, and an address that is already there is the state we want.
      changes.push(
        `if (-not (Get-NetIPAddress -InterfaceAlias ${psQuote(iface)} -IPAddress ${psQuote(bare ?? address)} ` +
          "-PolicyStore ActiveStore -ErrorAction SilentlyContinue)) { " +
          `New-NetIPAddress -InterfaceAlias ${psQuote(iface)} -IPAddress ${psQuote(bare ?? address)} ` +
          `-PrefixLength ${prefix ?? (isIpv6(address) ? 128 : 32)} -PolicyStore ActiveStore -ErrorAction Stop }`,
      );
    }
    for (const address of remove) {
      if (isLinkLocal(address)) continue;
      const bare = address.split("/")[0] ?? address;
      // An address that has vanished since the listing is already removed.
      changes.push(
        `if (Get-NetIPAddress -InterfaceAlias ${psQuote(iface)} -IPAddress ${psQuote(bare)} ` +
          "-PolicyStore ActiveStore -ErrorAction SilentlyContinue) { " +
          `Remove-NetIPAddress -InterfaceAlias ${psQuote(iface)} -IPAddress ${psQuote(bare)} ` +
          "-Confirm:$false -PolicyStore ActiveStore -ErrorAction Stop }",
      );
    }
    await this.change(changes);
    return { added: add, removed: remove };
  }

  async syncRoutes(iface: string, desired: string[]) {
    const listed = await this.ps(
      `Get-NetRoute -InterfaceAlias ${psQuote(iface)} -PolicyStore ActiveStore ` +
        "-ErrorAction SilentlyContinue | Select-Object DestinationPrefix,Protocol | ConvertTo-Json -Compress",
    );
    // Two questions, so two lists: everything on the interface says what still
    // has to be added, and only what we could have added ourselves says what
    // may be removed.
    const ours = parseRoutes(listed);
    const present = new Set(
      parseRouteDestinations(listed).map((route) => canonicalAddress(normalizeRoute(route))),
    );
    const wantedCanonical = new Set(desired.map((route) => canonicalAddress(normalizeRoute(route))));

    const added: string[] = [];
    const removed: string[] = [];
    const changes: string[] = [];

    for (const route of desired) {
      const key = canonicalAddress(normalizeRoute(route));
      if (present.has(key)) continue;
      // An on-link route: the tunnel has no gateway, so the next hop is the
      // unspecified address of its family. Whether it is needed at all is asked
      // again inside the script rather than trusted from the listing above --
      // the two run a moment apart, and a route that appeared in between would
      // end the bring-up over a state we wanted anyway.
      changes.push(
        `if (-not (Get-NetRoute -InterfaceAlias ${psQuote(iface)} -DestinationPrefix ${psQuote(route)} ` +
          "-PolicyStore ActiveStore -ErrorAction SilentlyContinue)) { " +
          `New-NetRoute -InterfaceAlias ${psQuote(iface)} -DestinationPrefix ${psQuote(route)} ` +
          `-NextHop ${psQuote(isIpv6(route) ? "::" : "0.0.0.0")} -PolicyStore ActiveStore -ErrorAction Stop }`,
      );
      // Two peers can name the same prefix, and so can a peer and a service;
      // the second attempt would be exactly the error the guard above avoids.
      present.add(key);
      added.push(route);
    }
    for (const route of ours) {
      if (wantedCanonical.has(canonicalAddress(normalizeRoute(route)))) continue;
      changes.push(
        `Remove-NetRoute -InterfaceAlias ${psQuote(iface)} -DestinationPrefix ${psQuote(route)} ` +
          "-Confirm:$false -PolicyStore ActiveStore -ErrorAction Stop",
      );
      removed.push(route);
    }
    await this.change(changes);
    return { added, removed };
  }

  /** So that revertDns finds exactly the rules this interface put there. */
  private static comment = (iface: string): string => `wave:${iface}`;

  /**
   * An NRPT rule routes one namespace to one server and touches nothing else,
   * which is the whole requirement. The namespace has to start with a dot to
   * mean "and everything under it"; without the dot it is that one name only
   * (an FQDN rule), which is what the wave's names get when the zone is a
   * domain the user owns -- its apex and `www` are not matched.
   *
   * The rules of this interface are replaced as a whole on every call, so a
   * name that left the netmap, or the whole-zone rule of an older client, does
   * not stay behind.
   *
   * The search side is separate and, unlike macOS, available: a
   * connection-specific suffix hangs off this adapter, so `ping laptop` finds
   * laptop.rl.wave.internal without the global suffix search list -- which is
   * system-wide and would change how bare names resolve outside the wave.
   */
  async configureDns(iface: string, dns: DnsSettings): Promise<DnsResult> {
    const names = dns.names ?? [];
    if (dns.suffixes.length === 0 && names.length === 0) {
      return { routed: true, searched: dns.search !== undefined };
    }
    // Same stance as resolvectl on Linux: without the cmdlets there is no way
    // to route a single suffix, and taking over the whole resolver instead is
    // not a trade we make. The script ends there before it has changed anything.
    const comment = WindowsLink.comment(iface);
    const changes = [
      "if (Get-Command Add-DnsClientNrptRule -ErrorAction SilentlyContinue) { 'yes' } else { exit 0 }",
      WindowsLink.removeRulesScript(comment),
    ];
    const namespaces = [...dns.suffixes.map((suffix) => `.${suffix}`), ...names];
    for (const namespace of namespaces) {
      changes.push(
        `Add-DnsClientNrptRule -Namespace ${psQuote(namespace)} ` +
          `-NameServers ${psQuote(dns.resolver)} -Comment ${psQuote(comment)} -ErrorAction Stop`,
      );
    }

    if (dns.search === undefined) {
      // An older client may have set the zone as this adapter's suffix, and a
      // suffix is searched -- and so catches bare names -- until it is cleared.
      // Best effort: `exit 0` keeps its failure from becoming the script's.
      changes.push(
        `Set-DnsClient -InterfaceAlias ${psQuote(iface)} -ConnectionSpecificSuffix '' ` +
          "-ErrorAction SilentlyContinue; exit 0",
      );
    } else {
      changes.push(
        `Set-DnsClient -InterfaceAlias ${psQuote(iface)} ` +
          `-ConnectionSpecificSuffix ${psQuote(dns.search)} -ErrorAction Stop`,
      );
    }

    const [first = "", ...rest] = batchScripts(changes);
    const begun = await this.powershell([first]);
    if (!begun.stdout.includes("yes")) return { routed: false, searched: false };
    if (begun.code !== 0) throw new Error(`powershell failed: ${begun.stderr.trim() || first}`);
    for (const script of rest) await this.ps(script);
    return { routed: true, searched: dns.search !== undefined };
  }

  /**
   * Not asked: whether the Windows Firewall lets the daemon's listener in over
   * the wintun adapter has not been measured on a Windows machine. Null means
   * "no hint", not "open".
   */
  async hostFirewall(_iface: string, _port: number): Promise<null> {
    return null;
  }

  async syncFilter(iface: string, rules: FilterRule[] | null): Promise<FilterResult> {
    // Rules in a firewall that is off hold nothing, so it is asked in the
    // same call -- and said, instead of reporting rules that do not bite.
    const check =
      rules === null
        ? ""
        : "\n$off = @(Get-NetFirewallProfile | Where-Object { -not $_.Enabled } | ForEach-Object { $_.Name })" +
          '\nif ($off.Count -gt 0) { Write-Output ("firewall-off:" + ($off -join ",")) }';
    const result = await this.powershell([`${windowsFirewallScript(iface, rules)}${check}`]);
    if (result.code !== 0) {
      return rules === null
        ? { enforced: true }
        : { enforced: false, reason: `the firewall refused the rules: ${firstLine(result.stderr)}` };
    }
    const off = /firewall-off:(\S+)/.exec(result.stdout)?.[1];
    if (off)
      return { enforced: false, reason: `the Windows Firewall is off for ${off.replaceAll(",", ", ")}` };
    return { enforced: true };
  }

  /** Every NRPT rule this interface put there, found by the comment it wrote. */
  private static removeRulesScript = (comment: string): string =>
    `Get-DnsClientNrptRule | Where-Object { $_.Comment -eq ${psQuote(comment)} } | ` +
    "ForEach-Object { Remove-DnsClientNrptRule -Name $_.Name -Force }";

  async revertDns(iface: string): Promise<void> {
    // Never fails, like the other backends: this runs on the way down, where a
    // missing rule is the state we wanted anyway.
    await this.powershell([WindowsLink.removeRulesScript(WindowsLink.comment(iface))]);
    await this.powershell([
      `Set-DnsClient -InterfaceAlias ${psQuote(iface)} -ConnectionSpecificSuffix '' ` +
        "-ErrorAction SilentlyContinue",
    ]);
  }

  /**
   * There is no command that deletes a wintun adapter: it belongs to the
   * wireguard-go process and goes away with it, exactly as a utun does on
   * macOS. The pid file goes either way -- Windows reuses process ids, and one
   * kept past the kill would eventually name a stranger.
   */
  async remove(iface: string): Promise<void> {
    // Firewall rules are persistent and would outlive the tunnel -- and the
    // next adapter of that name.
    await this.syncFilter(iface, null);
    const path = this.pidFile(iface);
    const raw = this.readPid(path);
    if (raw === null) return;
    const pid = Number.parseInt(raw, 10);
    try {
      if (Number.isInteger(pid) && pid > 0) this.kill(pid);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ESRCH") throw err;
    } finally {
      await this.removeFile(path);
    }
  }
}
