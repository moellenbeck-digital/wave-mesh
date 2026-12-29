/** The iproute2 backend. */

import type { FilterRule } from "@wave/proto";
import {
  type Forwards,
  gateChainName,
  gateTableName,
  lacksDnatStatus,
  nftGate,
  shutIptablesGate,
  systemForwards,
  withoutInputDrop,
} from "./forward-gate.ts";
import { askedOnce, type HostFirewallBlock, linuxHostFirewall } from "./host-firewall.ts";
import {
  type CommandRunner,
  canonicalAddress,
  type DnsResult,
  type DnsSettings,
  diffAddresses,
  type FilterOptions,
  type FilterResult,
  firstLine,
  type InputRunner,
  type LinkBackend,
  LinkCommandError,
  normalizeRoute,
  spawnRunner,
  spawnWithInputFile,
} from "./link.ts";
import { type Netfilter, netfilterSelector } from "./netfilter.ts";
import { ipv6Present, nftFilterRuleset, syncIptablesFilter } from "./packet-filter.ts";

export function parseAddresses(output: string): string[] {
  const found: string[] = [];
  for (const line of output.split("\n")) {
    const match = /\s(?:inet6?)\s(\S+)/.exec(line);
    if (match?.[1]) found.push(match[1]);
  }
  return found;
}

export function parseRoutes(output: string): string[] {
  const routes: string[] = [];
  for (const line of output.split("\n")) {
    const destination = line.trim().split(/\s+/)[0];
    if (destination && destination !== "default") routes.push(destination);
  }
  return routes;
}

/**
 * What `ip` says when an address is already on the interface: "File exists"
 * (EEXIST, IPv4) and "address already assigned" (IPv6). The kernel can put one
 * there between our reading and our writing -- or did, on a fresh pod's first
 * start (07.12.2026), and the whole wave stayed down until a restart.
 */
const ALREADY_THERE = /File exists|already assigned/i;

/**
 * What `ip` says when there is nothing to delete: "No such process" (ESRCH,
 * routes), "Cannot assign requested address" (EADDRNOTAVAIL, addresses) and
 * the "Address not found" of newer iproute2.
 */
const ALREADY_GONE = /No such process|Cannot assign requested address|Address not found/i;

export class LinuxLink implements LinkBackend {
  constructor(
    private readonly run: CommandRunner = spawnRunner("ip"),
    private readonly resolvectl: CommandRunner = spawnRunner("resolvectl"),
    private readonly nft: InputRunner = spawnWithInputFile("nft"),
    // C locale: ufw translates its status, and the parser reads the English one.
    private readonly tool: (binary: string) => CommandRunner = (binary) =>
      spawnRunner(binary, { LC_ALL: "C", LANG: "C" }),
    private readonly netfilter: () => Promise<Netfilter> = netfilterSelector(),
    private readonly hasIpv6: () => boolean = ipv6Present,
    private readonly forwards: Forwards = systemForwards,
    private readonly log: (message: string) => void = console.log,
  ) {}

  async hostFirewall(iface: string, port: number): Promise<HostFirewallBlock | null> {
    return linuxHostFirewall(this.tool, iface, port).catch(() => null);
  }

  async hostFirewalls(ifaces: string[], port: number): Promise<Map<string, HostFirewallBlock>> {
    const tool = askedOnce(this.tool);
    const blocks = new Map<string, HostFirewallBlock>();
    for (const iface of ifaces) {
      const block = await linuxHostFirewall(tool, iface, port).catch(() => null);
      if (block) blocks.set(iface, block);
    }
    return blocks;
  }

  private forwardsAny(iface: string): boolean {
    return this.forwards("ip", iface) || this.forwards("ip6", iface);
  }

  /**
   * What a gate that was not written amounts to: where something is forwarded,
   * the problem to wait on; elsewhere nothing to wait for, but not nothing to
   * say -- a held lock is worth knowing about before forwarding is switched on.
   */
  private notShut(iface: string, forwarding: boolean, problem: string): string | null {
    if (forwarding) return problem;
    this.log(
      `the forwarding gate for ${iface} was not written (${problem}); ` +
        "nothing is forwarded here, so it goes on without",
    );
    return null;
  }

  /** The nft gate shut; a kernel that cannot match the DNAT status still gets the forward drop. */
  private async shutNftGate(iface: string) {
    const first = await this.nft(["-f", "-"], nftGate(iface, true));
    if (first.code === 0 || first.code === 127 || !lacksDnatStatus(first)) return first;
    const second = await this.nft(["-f", "-"], nftGate(iface, true, false));
    if (second.code === 0) this.log(withoutInputDrop("nft", iface, firstLine(first.stderr)));
    return second;
  }

  async forwardingHeld(iface: string): Promise<boolean | null> {
    try {
      const backend = await this.netfilter();
      if (backend.kind === "none") return false;
      if (backend.kind === "nft") {
        const listed = await this.nft(["list", "table", "inet", gateTableName(iface)], "");
        if (listed.code === 0) return true;
        return /No such file|does not exist/i.test(listed.stderr) ? false : null;
      }
      let unknown = false;
      for (const tool of [backend.v4, backend.v6]) {
        if (!tool) continue;
        const listed = await tool.run(["-t", "filter", "-S", gateChainName(iface)]);
        if (listed.code === 0) return true;
        if (!/No chain|does not exist/i.test(listed.stderr)) unknown = true;
      }
      return unknown ? null : false;
    } catch {
      return null;
    }
  }

  async holdForwarding(iface: string): Promise<string | null> {
    try {
      const backend = await this.netfilter();
      if (backend.kind === "none") {
        return backend.transient ? this.notShut(iface, this.forwardsAny(iface), backend.reason) : null;
      }
      if (backend.kind === "nft") {
        const result = await this.shutNftGate(iface);
        // Without nft there is nothing here that could forward by rule either.
        if (result.code === 0 || result.code === 127) return null;
        return this.notShut(
          iface,
          this.forwardsAny(iface),
          `nft refused the gate: ${firstLine(result.stderr)}`,
        );
      }
      const problems: string[] = [];
      for (const [fam, tool] of [
        ["ip", backend.v4],
        ["ip6", backend.v6],
      ] as const) {
        let problem: string | undefined;
        try {
          if (tool) await shutIptablesGate(tool, iface, this.log);
          else if (backend.v6Transient) problem = backend.v6Problem ?? "ip6tables is not usable";
        } catch (error) {
          problem = error instanceof Error ? error.message : String(error);
        }
        if (problem === undefined) continue;
        const waited = this.notShut(iface, this.forwards(fam, iface), problem);
        if (waited !== null) problems.push(waited);
      }
      return problems.length > 0 ? problems.join("; ") : null;
    } catch (error) {
      return this.notShut(
        iface,
        this.forwardsAny(iface),
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  /** Whatever is on the interface is replaced whole; see packet-filter.ts. */
  async syncFilter(
    iface: string,
    rules: FilterRule[] | null,
    { keepShut = false, mayOpen = () => true }: FilterOptions = {},
  ): Promise<FilterResult> {
    let backend: Netfilter;
    try {
      backend = await this.netfilter();
    } catch (error) {
      // A WAVE_NETFILTER nobody understands: the tunnel stays, and it is said.
      // The gate was never open then: the same error kept holdForwarding waiting
      // wherever this machine forwards.
      return rules === null
        ? { enforced: true }
        : { enforced: false, reason: error instanceof Error ? error.message : String(error) };
    }
    if (backend.kind === "iptables") {
      return syncIptablesFilter(
        backend,
        iface,
        rules,
        this.hasIpv6,
        this.forwards,
        this.log,
        keepShut,
        mayOpen,
      );
    }
    if (backend.kind === "none") {
      if (backend.transient && this.forwardsAny(iface)) {
        return { enforced: false, reason: backend.reason, forwarding: "open" };
      }
      // Nothing usable, so nothing an earlier policy could have left behind.
      return rules === null ? { enforced: true } : { enforced: false, reason: backend.reason };
    }
    // One document: the gate opens in the commit that installs the policy.
    const opening = keepShut || !mayOpen() ? "" : nftGate(iface, false);
    const result = await this.nft(["-f", "-"], nftFilterRuleset(iface, rules) + opening);
    if (result.code === 0) return { enforced: true };
    // Without nft there is no table an earlier policy could have left, so
    // "no policy" is already true -- and saying otherwise would have the
    // engine try again with every netmap on every machine without nftables.
    if (rules === null && result.code === 127) return { enforced: true };
    if (result.code === 127) return { enforced: false, reason: "nft is not installed" };
    const shut = await this.shutNftGate(iface);
    const refused = `nft refused the rules: ${firstLine(result.stderr)}`;
    if (shut.code === 0) return { enforced: false, reason: refused, forwarding: "held" };
    if (this.forwardsAny(iface)) return { enforced: false, reason: refused, forwarding: "open" };
    return {
      enforced: false,
      // In the reason, which is said once per change: a retry does not repeat it.
      reason: `${refused}; gate not written, nothing is forwarded here anyway: ${firstLine(shut.stderr)}`,
      forwarding: "held",
    };
  }

  /**
   * `done` names the answers that mean the change is already there: adding what
   * exists or deleting what is gone is what was asked for, not a failure.
   */
  private async ip(args: string[], done?: RegExp): Promise<string> {
    const result = await this.run(args);
    if (result.code === 0) return result.stdout;
    if (done?.test(result.stderr)) return "";
    throw new LinkCommandError(`ip ${args.join(" ")} failed: ${result.stderr.trim()}`);
  }

  /**
   * Everything that reads the interface and then writes to it, one at a time per
   * interface: two netmaps (or a netmap and a retry) reading the same state and
   * both acting on it is how one deletes what the other already deleted.
   */
  private inTurn<T>(iface: string, work: () => Promise<T>): Promise<T> {
    const next = (this.turns.get(iface) ?? Promise.resolve()).then(work);
    const settled = next.then(
      () => {},
      () => {},
    );
    this.turns.set(iface, settled);
    // Forgotten once nothing waits behind it, so the map does not grow with
    // every interface a machine has ever had.
    void settled.then(() => {
      if (this.turns.get(iface) === settled) this.turns.delete(iface);
    });
    return next;
  }

  private readonly turns = new Map<string, Promise<void>>();

  /**
   * Linux routes an interface's own address through lo, so it reaches us -- and
   * because each wave has an address of its own, port 53 is free on every one
   * of them and no wave has to move.
   */
  resolverEndpoint(tunnelAddress: string, _index = 0): { address: string; port: number } {
    return { address: tunnelAddress, port: 53 };
  }

  async setUp(iface: string, mtu: number): Promise<void> {
    await this.ip(["link", "set", "dev", iface, "mtu", String(mtu), "up"]);
  }

  syncAddresses(iface: string, desired: string[]) {
    return this.inTurn(iface, async () => {
      const current = parseAddresses(await this.ip(["-o", "addr", "show", "dev", iface]));
      const { add, remove } = diffAddresses(current, desired);
      for (const address of add) await this.ip(["addr", "add", address, "dev", iface], ALREADY_THERE);
      for (const address of remove) await this.ip(["addr", "del", address, "dev", iface], ALREADY_GONE);
      return { added: add, removed: remove };
    });
  }

  syncRoutes(iface: string, desired: string[]) {
    return this.inTurn(iface, () => this.writeRoutes(iface, desired));
  }

  private async writeRoutes(iface: string, desired: string[]) {
    const added: string[] = [];
    const removed: string[] = [];

    for (const family of ["-4", "-6"] as const) {
      const current = parseRoutes(await this.ip([family, "route", "show", "dev", iface]));
      const currentCanonical = new Set(current.map(canonicalAddress));
      const wanted = desired.filter((route) => (family === "-6") === route.includes(":"));
      const wantedCanonical = new Set(wanted.map((route) => canonicalAddress(normalizeRoute(route))));

      for (const route of wanted) {
        if (currentCanonical.has(canonicalAddress(normalizeRoute(route)))) continue;
        await this.ip(["route", "replace", route, "dev", iface]);
        added.push(route);
      }
      for (const route of current) {
        if (wantedCanonical.has(canonicalAddress(route))) continue;
        // The kernel takes a route away with its address, so it may be gone
        // between the reading above and this.
        await this.ip(["route", "del", route, "dev", iface], ALREADY_GONE);
        removed.push(route);
      }
    }
    return { added, removed };
  }

  /**
   * systemd-resolved can route single domains to one interface's resolver. The
   * "~" prefix makes a domain routing-only: names under it are asked here,
   * everything else keeps going to the machine's usual resolvers. Without
   * resolved there is no way to do that short of rewriting /etc/resolv.conf,
   * which would capture every name on the system -- so we decline instead.
   *
   * The wave's own zone is listed *without* the "~" when it is a search
   * domain, which makes it a search domain on top of a routing one: that is
   * what lets `ping laptop` find laptop.rl.wave.internal. A search domain is
   * only ever appended to a name that is not already qualified, so nothing
   * outside the wave changes meaning; an unqualified name that also exists
   * elsewhere now has one more candidate, and our resolver answers NXDOMAIN
   * for anything the wave does not know. A zone somebody owns is never a
   * search domain -- a search entry routes the whole domain as well -- and its
   * wave names are listed one by one, each with the "~".
   *
   * `resolvectl domain` replaces the interface's list, so a name that has left
   * the netmap, or a whole zone from an older client, goes with the next call.
   */
  async configureDns(iface: string, dns: DnsSettings): Promise<DnsResult> {
    const entries = [...dns.suffixes, ...(dns.names ?? [])];
    // Nothing asked for, so nothing failed.
    if (entries.length === 0) return { routed: true, searched: dns.search !== undefined };
    if ((await this.resolvectl(["--version"])).code !== 0) return { routed: false, searched: false };

    const server = await this.resolvectl(["dns", iface, dns.resolver]);
    if (server.code !== 0) return { routed: false, searched: false };

    const domains = await this.resolvectl([
      "domain",
      iface,
      ...entries.map((entry) => (entry === dns.search ? entry : `~${entry}`)),
    ]);
    if (domains.code !== 0) return { routed: false, searched: false };
    // Only a search domain that is in the list is one.
    return { routed: true, searched: dns.search !== undefined && entries.includes(dns.search) };
  }

  async revertDns(iface: string): Promise<void> {
    await this.resolvectl(["revert", iface]);
  }

  async remove(iface: string): Promise<void> {
    // Shut before anything is taken away: as long as the interface is there,
    // removing its policy must not open it. If the deletion fails, both stay.
    await this.holdForwarding(iface);
    const result = await this.run(["link", "del", "dev", iface]);
    if (result.code !== 0 && !result.stderr.includes("Cannot find device")) {
      throw new Error(`ip link del ${iface} failed: ${result.stderr.trim()}`);
    }
    // Neither table is part of the interface and both would outlive it. Harmless
    // -- they match a name that no longer exists -- but leftovers all the same.
    await this.syncFilter(iface, null);
  }
}
