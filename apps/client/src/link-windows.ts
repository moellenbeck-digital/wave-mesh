/**
 * The Windows backend.
 *
 * Addresses, routes, the MTU and DNS go straight to Windows' own functions
 * (winnet.ts): the IP Helper API and the registry key of the NRPT. They used
 * to go through PowerShell -- never `netsh`, which prints for humans and is
 * localised -- but every `powershell.exe` with the NetTCPIP module costs about
 * two seconds before it does anything, and a bring-up asked seven of them in a
 * row. The functions answer in milliseconds and in no language at all.
 *
 * Only the firewall still goes through PowerShell, and through its COM
 * interface rather than the cmdlets (packet-filter.ts): one process of about a
 * second, on the way up and on the way down.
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
  type LinkBackend,
  normalizeRoute,
  spawnRunner,
} from "./link.ts";
import { windowsFirewallScript } from "./packet-filter.ts";
import { type AddressRow, ROUTE_PROTOCOL_NETMGMT, type WinNet, windowsNet } from "./winnet.ts";

export { psQuote } from "./packet-filter.ts";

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

/** Windows' own, not ours: APIPA (169.254.0.0/16) and IPv6 link-local (fe80::/10). */
export function isLinkLocal(address: string): boolean {
  const bare = (address.split("/")[0] ?? address).split("%")[0] ?? address;
  if (bare.startsWith("169.254.")) return true;
  return /^fe[89ab][0-9a-f]:/i.test(bare);
}

// Prefix: WellKnown 2, Dhcp 3, RouterAdvertisement 4. Suffix: WellKnown 2,
// Dhcp 3, LinkLayerAddress 4, Random 5. Manual (1) is what we create.
const FOREIGN_PREFIX_ORIGIN = new Set([2, 3, 4]);
const FOREIGN_SUFFIX_ORIGIN = new Set([2, 3, 4, 5]);

/**
 * The addresses on this interface that we may remove: the ones we could have
 * put there. Windows hands the adapter a link-local address of its own, and
 * removing it breaks the adapter. Anything the system assigned (link-local,
 * DHCP, router advertisement, random suffix) is left alone, wave manages only
 * its own.
 */
export function managedAddresses(rows: AddressRow[]): string[] {
  return rows
    .filter(
      (row) =>
        !isLinkLocal(row.address) &&
        !FOREIGN_PREFIX_ORIGIN.has(row.prefixOrigin) &&
        !FOREIGN_SUFFIX_ORIGIN.has(row.suffixOrigin),
    )
    .map((row) => `${row.address}/${row.prefixLength}`);
}

export interface WindowsLinkOptions {
  /** Injectable so the tests never shell out. Runs the firewall's script only. */
  powershell?: CommandRunner;
  /** Windows' network functions; a test passes a fake. Loaded on first use otherwise. */
  net?: WinNet;
  kill?: (pid: number) => void;
  pidFile?: (iface: string) => string;
  removeFile?: (path: string) => Promise<void>;
  readPid?: (path: string) => string | null;
}

export class WindowsLink implements LinkBackend {
  private readonly powershell: CommandRunner;
  private net?: Promise<WinNet>;
  private readonly kill: (pid: number) => void;
  private readonly pidFile: (iface: string) => string;
  private readonly removeFile: (path: string) => Promise<void>;
  private readonly readPid: (path: string) => string | null;

  constructor(options: WindowsLinkOptions = {}) {
    this.powershell =
      options.powershell ??
      ((args) => spawnRunner("powershell.exe")(["-NoProfile", "-NonInteractive", "-Command", ...args]));
    if (options.net) this.net = Promise.resolve(options.net);
    this.kill = options.kill ?? ((pid) => process.kill(pid, "SIGTERM"));
    this.pidFile = options.pidFile ?? ((iface) => pidFilePath(iface));
    this.removeFile = options.removeFile ?? ((path) => rm(path, { force: true }));
    this.readPid =
      options.readPid ?? ((path) => (existsSync(path) ? readFileSync(path, "utf8").trim() : null));
  }

  /** Loaded once, when first needed: bun:ffi is not something to open at import. */
  private native(): Promise<WinNet> {
    this.net ??= windowsNet();
    return this.net;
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
    // wintun brings the adapter up as it creates it; only the MTU is ours.
    const net = await this.native();
    net.setMtu(net.luid(iface), mtu);
  }

  async syncAddresses(iface: string, desired: string[]) {
    const net = await this.native();
    const luid = net.luid(iface);
    const { add, remove } = diffAddresses(managedAddresses(net.addresses(luid)), desired);
    // An address that is already there is the state we want, and one that has
    // gone since the listing is removed: neither is an error (winnet.ts).
    for (const address of add) net.addAddress(luid, address);
    for (const address of remove) {
      if (isLinkLocal(address)) continue;
      net.removeAddress(luid, address.split("/")[0] ?? address);
    }
    return { added: add, removed: remove };
  }

  async syncRoutes(iface: string, desired: string[]) {
    const net = await this.native();
    const luid = net.luid(iface);
    const rows = net.routes(luid);
    // Two questions, so two lists. Everything on the interface says what still
    // has to be added: a prefix that already points into the tunnel needs no
    // second route -- Windows derives a host route from every address the
    // adapter holds and marks it Local, so a prefix we hold ourselves is enough
    // to run into one. Only what we could have added ourselves (NetMgmt) says
    // what may be removed: deleting the derived on-link, host and multicast
    // routes would break the adapter.
    const ours = rows.filter((row) => row.protocol === ROUTE_PROTOCOL_NETMGMT).map((row) => row.destination);
    const present = new Set(rows.map((row) => canonicalAddress(normalizeRoute(row.destination))));
    const wantedCanonical = new Set(desired.map((route) => canonicalAddress(normalizeRoute(route))));

    const added: string[] = [];
    const removed: string[] = [];
    for (const route of desired) {
      const key = canonicalAddress(normalizeRoute(route));
      if (present.has(key)) continue;
      // An on-link route: the tunnel has no gateway. Two peers can name the
      // same prefix, and so can a peer and a service: it is added once.
      net.addRoute(luid, route);
      present.add(key);
      added.push(route);
    }
    for (const route of ours) {
      if (wantedCanonical.has(canonicalAddress(normalizeRoute(route)))) continue;
      net.removeRoute(luid, route);
      removed.push(route);
    }
    return { added, removed };
  }

  /** So that revertDns finds exactly the rules this interface put there. */
  private static comment = (iface: string): string => `wave:${iface}`;

  /** Every NRPT rule this interface put there, found by the comment it wrote. */
  private static removeRules(net: WinNet, comment: string): void {
    for (const rule of net.nrptRules()) if (rule.comment === comment) net.removeNrptRule(rule.key);
  }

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
    const net = await this.native();
    const comment = WindowsLink.comment(iface);
    WindowsLink.removeRules(net, comment);
    for (const namespace of [...dns.suffixes.map((suffix) => `.${suffix}`), ...names]) {
      net.addNrptRule({ namespace, server: dns.resolver, comment });
    }

    const luid = net.luid(iface);
    let searched = false;
    if (dns.search === undefined) {
      // An older client may have set the zone as this adapter's suffix, and a
      // suffix is searched -- and so catches bare names -- until it is cleared.
      // Best effort: the routing is in, and that is what was asked.
      try {
        net.setDnsSuffix(luid, "");
      } catch {}
    } else {
      searched = net.setDnsSuffix(luid, dns.search);
    }
    // Names asked before the rules were in may be cached with the answer of
    // the system's own resolver.
    net.flushDns();
    return { routed: true, searched };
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
    // NET_FW_PROFILE2: domain 1, private 2, public 4.
    const check =
      rules === null
        ? ""
        : "\n$off = @(foreach ($profile in @(@(1, 'Domain'), @(2, 'Private'), @(4, 'Public'))) " +
          "{ if (-not $fw.FirewallEnabled($profile[0])) { $profile[1] } })" +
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

  async revertDns(iface: string): Promise<void> {
    // Never fails, like the other backends: this runs on the way down, where a
    // missing rule -- or a missing adapter -- is the state we wanted anyway.
    try {
      const net = await this.native();
      try {
        WindowsLink.removeRules(net, WindowsLink.comment(iface));
      } catch {}
      try {
        net.setDnsSuffix(net.luid(iface), "");
      } catch {}
      try {
        net.flushDns();
      } catch {}
    } catch {}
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
