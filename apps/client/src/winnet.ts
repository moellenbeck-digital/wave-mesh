/**
 * Windows' network configuration, called directly instead of through
 * PowerShell.
 *
 * Every `powershell.exe` that loads the NetTCPIP module costs about two
 * seconds before it does anything (measured 02.01.2027: 2.4 s for one
 * `Get-NetIPAddress`, 0.47 s for the same cmdlet in a session already
 * running). A bring-up asked seven of them, one after the other. The functions
 * behind those cmdlets are the IP Helper API's, and they answer in
 * milliseconds:
 *
 *  - addresses, routes and the MTU: iphlpapi.dll, the same calls
 *    wireguard-windows makes;
 *  - the connection-specific DNS suffix: `SetInterfaceDnsSettings`
 *    (Windows 10 2004 and later);
 *  - NRPT rules: the registry key the DNS client reads them from, which is
 *    where `Add-DnsClientNrptRule` writes them too. The layout of a rule is the
 *    one that cmdlet leaves there.
 *
 * Everything written here lives in the active store only: addresses and routes
 * belong to the adapter and disappear with it, as `-PolicyStore ActiveStore`
 * had them do before.
 *
 * What is pure -- the structures, their encoding and decoding -- is tested on
 * every platform. {@link windowsNet} touches Windows and runs only there.
 */

import { canonicalAddress } from "./link.ts";

// ---- addresses ---------------------------------------------------------------

export const AF_UNSPEC = 0;
export const AF_INET = 2;
export const AF_INET6 = 23;

/** An address as the bytes of its family: 4 for IPv4, 16 for IPv6. */
export function ipBytes(address: string): Uint8Array {
  const bare = address.split("%")[0] ?? address;
  if (!bare.includes(":")) {
    const parts = bare.split(".");
    if (parts.length !== 4) throw new Error(`not an address: ${address}`);
    const bytes = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : Number.NaN));
    if (bytes.some((byte) => !(byte >= 0 && byte <= 255))) throw new Error(`not an address: ${address}`);
    return Uint8Array.from(bytes);
  }
  // An embedded IPv4 tail (::ffff:10.0.0.1) is two groups.
  let text = bare;
  const tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(text)?.[1];
  if (tail) {
    const v4 = ipBytes(tail);
    text = `${text.slice(0, -tail.length)}${(((v4[0] ?? 0) << 8) | (v4[1] ?? 0)).toString(16)}:${(((v4[2] ?? 0) << 8) | (v4[3] ?? 0)).toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) throw new Error(`not an address: ${address}`);
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - left.length - right.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) throw new Error(`not an address: ${address}`);
  const groups = [...left, ...Array<string>(halves.length === 2 ? missing : 0).fill("0"), ...right];
  const bytes = new Uint8Array(16);
  groups.forEach((group, index) => {
    if (!/^[0-9a-f]{1,4}$/i.test(group)) throw new Error(`not an address: ${address}`);
    const value = Number.parseInt(group, 16);
    bytes[index * 2] = value >> 8;
    bytes[index * 2 + 1] = value & 255;
  });
  return bytes;
}

/** The text of an address, IPv6 in its one canonical spelling. */
export function ipText(bytes: Uint8Array): string {
  if (bytes.length === 4) return Array.from(bytes).join(".");
  const groups: string[] = [];
  for (let index = 0; index < 16; index += 2) {
    groups.push((((bytes[index] ?? 0) << 8) | (bytes[index + 1] ?? 0)).toString(16));
  }
  return canonicalAddress(groups.join(":"));
}

/** `10.0.0.0/8` as address and length; a bare address is a host. */
export function splitCidr(cidr: string): { address: string; length: number; v6: boolean } {
  const [address = "", prefix] = cidr.split("/");
  const v6 = address.includes(":");
  const length = prefix === undefined ? (v6 ? 128 : 32) : Number(prefix);
  if (!Number.isInteger(length) || length < 0 || length > (v6 ? 128 : 32)) {
    throw new Error(`not a prefix: ${cidr}`);
  }
  return { address, length, v6 };
}

// ---- SOCKADDR_INET -----------------------------------------------------------

/**
 * SOCKADDR_INET, the union of sockaddr_in and sockaddr_in6: 28 bytes. The
 * family comes first in both; the IPv4 address sits at 4, the IPv6 one at 8.
 */
export const SOCKADDR_INET_SIZE = 28;

export function writeSockaddr(view: DataView, offset: number, address: string): void {
  const bytes = ipBytes(address);
  const v6 = bytes.length === 16;
  view.setUint16(offset, v6 ? AF_INET6 : AF_INET, true);
  const at = offset + (v6 ? 8 : 4);
  for (let index = 0; index < bytes.length; index++) view.setUint8(at + index, bytes[index] ?? 0);
}

/** Null for a family that is neither IPv4 nor IPv6. */
export function readSockaddr(view: DataView, offset: number): string | null {
  const family = view.getUint16(offset, true);
  if (family === AF_INET) return ipText(new Uint8Array(view.buffer, view.byteOffset + offset + 4, 4).slice());
  if (family === AF_INET6)
    return ipText(new Uint8Array(view.buffer, view.byteOffset + offset + 8, 16).slice());
  return null;
}

// ---- MIB_UNICASTIPADDRESS_ROW -------------------------------------------------

/**
 * Offsets on 64-bit Windows, x64 and arm64 alike (netioapi.h). Those of this
 * row, the route row and the interface row were checked on 02.01.2027 against
 * a live wave0 (Windows 11, x64): every address with its origins, every route
 * with its protocol, index and MTU read as Get-NetIPAddress, Get-NetRoute and
 * Get-NetIPInterface report them.
 */
export const UNICAST_ROW = {
  size: 80,
  address: 0,
  luid: 32,
  ifIndex: 40,
  prefixOrigin: 44,
  suffixOrigin: 48,
  validLifetime: 52,
  preferredLifetime: 56,
  onLinkPrefixLength: 60,
  skipAsSource: 61,
  dadState: 64,
} as const;

/** NL_PREFIX_ORIGIN and NL_SUFFIX_ORIGIN: Manual is 1 in both. */
const ORIGIN_MANUAL = 1;
/** IpDadStatePreferred: usable at once, as wireguard-windows sets it -- the address is ours alone. */
const DAD_PREFERRED = 4;
const INFINITE = 0xffffffff;

export interface AddressRow {
  /** Without a zone or a prefix. */
  address: string;
  prefixLength: number;
  /** NL_PREFIX_ORIGIN: Other 0, Manual 1, WellKnown 2, Dhcp 3, RouterAdvertisement 4. */
  prefixOrigin: number;
  /** NL_SUFFIX_ORIGIN: Other 0, Manual 1, WellKnown 2, Dhcp 3, LinkLayerAddress 4, Random 5. */
  suffixOrigin: number;
}

/** A row for CreateUnicastIpAddressEntry, as InitializeUnicastIpAddressEntry leaves it and then some. */
export function unicastRow(luid: bigint, cidr: string): Uint8Array {
  const { address, length } = splitCidr(cidr);
  const row = new Uint8Array(UNICAST_ROW.size);
  const view = new DataView(row.buffer);
  writeSockaddr(view, UNICAST_ROW.address, address);
  view.setBigUint64(UNICAST_ROW.luid, luid, true);
  view.setUint32(UNICAST_ROW.prefixOrigin, ORIGIN_MANUAL, true);
  view.setUint32(UNICAST_ROW.suffixOrigin, ORIGIN_MANUAL, true);
  view.setUint32(UNICAST_ROW.validLifetime, INFINITE, true);
  view.setUint32(UNICAST_ROW.preferredLifetime, INFINITE, true);
  view.setUint8(UNICAST_ROW.onLinkPrefixLength, length);
  view.setUint32(UNICAST_ROW.dadState, DAD_PREFERRED, true);
  return row;
}

/**
 * The rows of a MIB_UNICASTIPADDRESS_TABLE that belong to one interface.
 * The table is a count, padded to eight, then the rows.
 */
export function parseUnicastTable(table: Uint8Array, luid: bigint): AddressRow[] {
  const view = new DataView(table.buffer, table.byteOffset, table.byteLength);
  const count = view.getUint32(0, true);
  const rows: AddressRow[] = [];
  for (let index = 0; index < count; index++) {
    const at = 8 + index * UNICAST_ROW.size;
    if (view.getBigUint64(at + UNICAST_ROW.luid, true) !== luid) continue;
    const address = readSockaddr(view, at + UNICAST_ROW.address);
    if (address === null) continue;
    rows.push({
      address,
      prefixLength: view.getUint8(at + UNICAST_ROW.onLinkPrefixLength),
      prefixOrigin: view.getUint32(at + UNICAST_ROW.prefixOrigin, true),
      suffixOrigin: view.getUint32(at + UNICAST_ROW.suffixOrigin, true),
    });
  }
  return rows;
}

// ---- MIB_IPFORWARD_ROW2 -------------------------------------------------------

export const FORWARD_ROW = {
  size: 104,
  luid: 0,
  ifIndex: 8,
  prefix: 12,
  prefixLength: 40,
  nextHop: 44,
  sitePrefixLength: 72,
  validLifetime: 76,
  preferredLifetime: 80,
  metric: 84,
  protocol: 88,
  loopback: 92,
  autoconfigureAddress: 93,
  publish: 94,
  immortal: 95,
  age: 96,
  origin: 100,
} as const;

/** MIB_IPPROTO_LOCAL: what Windows derives from an address. Ours are NETMGMT. */
export const ROUTE_PROTOCOL_LOCAL = 2;
export const ROUTE_PROTOCOL_NETMGMT = 3;

export interface RouteRow {
  /** `prefix/length`. */
  destination: string;
  protocol: number;
}

/**
 * An on-link route into the tunnel: no gateway, so the next hop is the
 * unspecified address of the family -- what `-NextHop 0.0.0.0` / `::` said.
 * Metric 0 is the interface's own, as New-NetRoute's default.
 */
export function forwardRow(luid: bigint, cidr: string): Uint8Array {
  const { address, length, v6 } = splitCidr(cidr);
  const row = new Uint8Array(FORWARD_ROW.size);
  const view = new DataView(row.buffer);
  view.setBigUint64(FORWARD_ROW.luid, luid, true);
  writeSockaddr(view, FORWARD_ROW.prefix, address);
  view.setUint8(FORWARD_ROW.prefixLength, length);
  writeSockaddr(view, FORWARD_ROW.nextHop, v6 ? "::" : "0.0.0.0");
  view.setUint32(FORWARD_ROW.validLifetime, INFINITE, true);
  view.setUint32(FORWARD_ROW.preferredLifetime, INFINITE, true);
  view.setUint32(FORWARD_ROW.protocol, ROUTE_PROTOCOL_NETMGMT, true);
  return row;
}

export function parseForwardTable(table: Uint8Array, luid: bigint): RouteRow[] {
  const view = new DataView(table.buffer, table.byteOffset, table.byteLength);
  const count = view.getUint32(0, true);
  const rows: RouteRow[] = [];
  for (let index = 0; index < count; index++) {
    const at = 8 + index * FORWARD_ROW.size;
    if (view.getBigUint64(at + FORWARD_ROW.luid, true) !== luid) continue;
    const prefix = readSockaddr(view, at + FORWARD_ROW.prefix);
    if (prefix === null) continue;
    rows.push({
      destination: `${prefix}/${view.getUint8(at + FORWARD_ROW.prefixLength)}`,
      protocol: view.getUint32(at + FORWARD_ROW.protocol, true),
    });
  }
  return rows;
}

// ---- MIB_IPINTERFACE_ROW ------------------------------------------------------

export const INTERFACE_ROW = {
  size: 168,
  family: 0,
  luid: 8,
  ifIndex: 16,
  sitePrefixLength: 144,
  nlMtu: 152,
} as const;

/** A row for GetIpInterfaceEntry: family and interface, the rest is filled in. */
export function interfaceRowQuery(luid: bigint, family: number): Uint8Array {
  const row = new Uint8Array(INTERFACE_ROW.size);
  const view = new DataView(row.buffer);
  view.setUint16(INTERFACE_ROW.family, family, true);
  view.setBigUint64(INTERFACE_ROW.luid, luid, true);
  return row;
}

/**
 * The row GetIpInterfaceEntry returned, made ready for SetIpInterfaceEntry
 * with the new MTU. IPv4 takes no site prefix length, and a row that still
 * carries one is refused as an invalid parameter.
 */
export function withMtu(row: Uint8Array, mtu: number): Uint8Array {
  const copy = row.slice();
  const view = new DataView(copy.buffer);
  view.setUint32(INTERFACE_ROW.nlMtu, mtu, true);
  if (view.getUint16(INTERFACE_ROW.family, true) === AF_INET)
    view.setUint32(INTERFACE_ROW.sitePrefixLength, 0, true);
  return copy;
}

// ---- DNS_INTERFACE_SETTINGS ---------------------------------------------------

/** DNS_INTERFACE_SETTINGS_VERSION1, 64 bytes: version, flags, then the strings. */
export const DNS_SETTINGS = { size: 64, version: 0, flags: 8, domain: 16 } as const;
/** The connection-specific suffix: `Set-DnsClient -ConnectionSpecificSuffix`. */
export const DNS_SETTING_DOMAIN = 0x20n;

export function dnsDomainSettings(domainPointer: bigint): Uint8Array {
  const settings = new Uint8Array(DNS_SETTINGS.size);
  const view = new DataView(settings.buffer);
  view.setUint32(DNS_SETTINGS.version, 1, true);
  view.setBigUint64(DNS_SETTINGS.flags, DNS_SETTING_DOMAIN, true);
  view.setBigUint64(DNS_SETTINGS.domain, domainPointer, true);
  return settings;
}

// ---- NRPT ---------------------------------------------------------------------

/** Where the DNS client keeps the local NRPT -- and where Add-DnsClientNrptRule writes. */
export const NRPT_KEY = "SYSTEM\\CurrentControlSet\\Services\\Dnscache\\Parameters\\DnsPolicyConfig";

export interface NrptRule {
  /** `.zone` for the zone and everything under it, `host.zone` for that name alone. */
  namespace: string;
  server: string;
  comment: string;
}

/**
 * The values of one rule, as Add-DnsClientNrptRule leaves them: version 2,
 * ConfigOptions 8 (generic DNS servers, nothing else), the namespace as a
 * multi-string, and empty strings where the cmdlet writes empty strings.
 */
export function nrptValues(
  rule: NrptRule,
): Array<{ name: string; type: "sz" | "multi" | "dword"; value: string | number }> {
  return [
    { name: "Version", type: "dword", value: 2 },
    { name: "ConfigOptions", type: "dword", value: 8 },
    { name: "Name", type: "multi", value: rule.namespace },
    { name: "GenericDNSServers", type: "sz", value: rule.server },
    { name: "IPSECCARestriction", type: "sz", value: "" },
    { name: "Comment", type: "sz", value: rule.comment },
    { name: "DisplayName", type: "sz", value: "" },
  ];
}

// ---- errors -------------------------------------------------------------------

export const ERROR_FILE_NOT_FOUND = 2;
export const ERROR_NOT_FOUND = 1168;
export const ERROR_NO_MORE_ITEMS = 259;
export const ERROR_OBJECT_ALREADY_EXISTS = 5010;
export const ERROR_INVALID_PARAMETER = 87;
const ERROR_ACCESS_DENIED = 5;

export function win32Error(what: string, code: number): Error {
  const known: Record<number, string> = {
    [ERROR_FILE_NOT_FOUND]: "not found",
    [ERROR_ACCESS_DENIED]: "access denied",
    [ERROR_INVALID_PARAMETER]: "invalid parameter",
    [ERROR_NOT_FOUND]: "element not found",
    [ERROR_OBJECT_ALREADY_EXISTS]: "already exists",
  };
  return new Error(`${what} failed: Windows error ${code}${known[code] ? ` (${known[code]})` : ""}`);
}

// ---- the real thing (Windows only) -----------------------------------------

/** What WindowsLink needs of the network stack; a test passes a fake. */
export interface WinNet {
  /** The interface by its alias (`wave0`); throws when there is none. */
  luid(alias: string): bigint;
  /** On both families; a family the adapter does not run is left out. */
  setMtu(luid: bigint, mtu: number): void;
  addresses(luid: bigint): AddressRow[];
  /** An address that is already there is the state we want, not an error. */
  addAddress(luid: bigint, cidr: string): void;
  /** An address that has gone already is removed, not an error. */
  removeAddress(luid: bigint, address: string): void;
  routes(luid: bigint): RouteRow[];
  addRoute(luid: bigint, cidr: string): void;
  removeRoute(luid: bigint, cidr: string): void;
  /**
   * The connection-specific suffix; empty clears it. False where this Windows
   * has no way to set one (before 10 2004).
   */
  setDnsSuffix(luid: bigint, suffix: string): boolean;
  /** Every local NRPT rule: its key and its comment. */
  nrptRules(): Array<{ key: string; comment: string }>;
  removeNrptRule(key: string): void;
  addNrptRule(rule: NrptRule): void;
  /** Has the DNS client drop what it resolved under the old rules. */
  flushDns(): void;
}

const wide = (text: string): Buffer => Buffer.from(`${text}\0`, "utf16le");
/** REG_MULTI_SZ: each string ends in a NUL, and the list in one more. */
const wideMulti = (items: string[]): Buffer =>
  Buffer.from(`${items.map((item) => `${item}\0`).join("")}\0`, "utf16le");

/** HKEY_LOCAL_MACHINE: (HKEY)(ULONG_PTR)(LONG)0x80000002, sign-extended to 64 bits. */
const HKLM = 0xffffffff80000002n;
const KEY_READ = 0x20019;
const KEY_ALL_ACCESS = 0xf003f;
const REG_SZ = 1;
const REG_DWORD = 4;
const REG_MULTI_SZ = 7;
const RRF_RT_REG_SZ = 0x2;

/**
 * Loads iphlpapi, advapi32 and dnsapi on first use.
 *
 * `SetInterfaceDnsSettings` takes the adapter's GUID *by value*. On x64 a
 * 16-byte struct travels as a pointer to a copy; on arm64 it travels in two
 * registers -- so the declaration differs by architecture, and the GUID is
 * passed as a pointer there and as two 64-bit halves here.
 */
export async function windowsNet(arch: string = process.arch): Promise<WinNet> {
  const { dlopen, FFIType, ptr, read, toArrayBuffer } = await import("bun:ffi");
  const { ptr: P, u32, u64, i32 } = FFIType;

  const ip = dlopen("iphlpapi.dll", {
    ConvertInterfaceAliasToLuid: { args: [P, P], returns: u32 },
    ConvertInterfaceLuidToGuid: { args: [P, P], returns: u32 },
    GetUnicastIpAddressTable: { args: [u32, P], returns: u32 },
    CreateUnicastIpAddressEntry: { args: [P], returns: u32 },
    DeleteUnicastIpAddressEntry: { args: [P], returns: u32 },
    GetIpForwardTable2: { args: [u32, P], returns: u32 },
    CreateIpForwardEntry2: { args: [P], returns: u32 },
    DeleteIpForwardEntry2: { args: [P], returns: u32 },
    GetIpInterfaceEntry: { args: [P], returns: u32 },
    SetIpInterfaceEntry: { args: [P], returns: u32 },
    FreeMibTable: { args: [P], returns: FFIType.void },
  });
  const arm = arch === "arm64";
  // Its own handle: it came with Windows 10 2004, and an older system lacks it.
  let dnsSettings: ((guid: Uint8Array, settings: Uint8Array) => number) | null = null;
  try {
    const lib = dlopen("iphlpapi.dll", {
      SetInterfaceDnsSettings: { args: arm ? [u64, u64, P] : [P, P], returns: u32 },
    });
    const call = lib.symbols.SetInterfaceDnsSettings as (...args: unknown[]) => number;
    dnsSettings = (guid, settings) => {
      if (!arm) return call(ptr(guid), ptr(settings));
      const view = new DataView(guid.buffer, guid.byteOffset, 16);
      return call(view.getBigUint64(0, true), view.getBigUint64(8, true), ptr(settings));
    };
  } catch {
    dnsSettings = null;
  }
  const reg = dlopen("advapi32.dll", {
    RegCreateKeyExW: { args: [u64, P, u32, P, u32, u32, P, P, P], returns: i32 },
    RegOpenKeyExW: { args: [u64, P, u32, u32, P], returns: i32 },
    RegEnumKeyExW: { args: [u64, u32, P, P, P, P, P, P], returns: i32 },
    RegGetValueW: { args: [u64, P, P, u32, P, P, P], returns: i32 },
    RegSetValueExW: { args: [u64, P, u32, u32, P, u32], returns: i32 },
    RegDeleteKeyW: { args: [u64, P], returns: i32 },
    RegCloseKey: { args: [u64], returns: i32 },
  });
  const dns = dlopen("dnsapi.dll", { DnsFlushResolverCache: { args: [], returns: i32 } });

  const check = (what: string, code: number, ...fine: number[]): void => {
    if (code !== 0 && !fine.includes(code)) throw win32Error(what, code);
  };

  /** A MIB table, copied out before the memory goes back to Windows. */
  const table = (
    fetch: (family: number, out: ReturnType<typeof ptr>) => number,
    rowSize: number,
    what: string,
  ): Uint8Array => {
    const out = new BigUint64Array(1);
    check(what, fetch(AF_UNSPEC, ptr(out)));
    const at = Number(out[0] ?? 0n);
    try {
      const count = read.u32(at as never, 0);
      return new Uint8Array(toArrayBuffer(at as never, 0, 8 + count * rowSize)).slice();
    } finally {
      ip.symbols.FreeMibTable(at as never);
    }
  };

  const luidBuffer = (luid: bigint): BigUint64Array => BigUint64Array.of(luid);

  /** Opens HKLM\<path>; null where the key does not exist. */
  const openKey = (path: string, access: number, create: boolean): bigint | null => {
    const out = new BigUint64Array(1);
    const code = create
      ? reg.symbols.RegCreateKeyExW(HKLM, ptr(wide(path)), 0, null, 0, access, null, ptr(out), null)
      : reg.symbols.RegOpenKeyExW(HKLM, ptr(wide(path)), 0, access, ptr(out));
    if (!create && code === ERROR_FILE_NOT_FOUND) return null;
    check(`opening HKLM\\${path}`, code);
    return out[0] ?? 0n;
  };

  return {
    luid(alias) {
      const out = new BigUint64Array(1);
      check(`finding interface ${alias}`, ip.symbols.ConvertInterfaceAliasToLuid(ptr(wide(alias)), ptr(out)));
      return out[0] ?? 0n;
    },

    setMtu(luid, mtu) {
      let set = 0;
      for (const family of [AF_INET, AF_INET6]) {
        const row = interfaceRowQuery(luid, family);
        const code = ip.symbols.GetIpInterfaceEntry(ptr(row));
        // The adapter does not run this family (IPv6 switched off, say).
        if (code === ERROR_NOT_FOUND || code === ERROR_FILE_NOT_FOUND) continue;
        check("reading the interface", code);
        check("setting the MTU", ip.symbols.SetIpInterfaceEntry(ptr(withMtu(row, mtu))));
        set++;
      }
      // Neither family: the adapter is gone. Its alias still resolves to a LUID
      // for a while after (seen 02.01.2027), so this is the first place to tell.
      if (set === 0) throw win32Error("setting the MTU: the interface runs no IP", ERROR_NOT_FOUND);
    },

    addresses(luid) {
      const rows = table(
        (family, out) => ip.symbols.GetUnicastIpAddressTable(family, out),
        UNICAST_ROW.size,
        "listing addresses",
      );
      return parseUnicastTable(rows, luid);
    },

    addAddress(luid, cidr) {
      check(
        `adding address ${cidr}`,
        ip.symbols.CreateUnicastIpAddressEntry(ptr(unicastRow(luid, cidr))),
        ERROR_OBJECT_ALREADY_EXISTS,
      );
    },

    removeAddress(luid, address) {
      const code = ip.symbols.DeleteUnicastIpAddressEntry(ptr(unicastRow(luid, address)));
      if (code === 0 || code === ERROR_NOT_FOUND || code === ERROR_FILE_NOT_FOUND) return;
      // An address that is gone already is answered with "invalid parameter",
      // not "not found" (seen 02.01.2027, a second delete of the same address).
      // So that answer is believed only while the address is still there.
      if (code === ERROR_INVALID_PARAMETER) {
        const wanted = ipText(ipBytes(address));
        const rows = table(
          (family, out) => ip.symbols.GetUnicastIpAddressTable(family, out),
          UNICAST_ROW.size,
          "listing addresses",
        );
        if (!parseUnicastTable(rows, luid).some((row) => row.address === wanted)) return;
      }
      throw win32Error(`removing address ${address}`, code);
    },

    routes(luid) {
      const rows = table(
        (family, out) => ip.symbols.GetIpForwardTable2(family, out),
        FORWARD_ROW.size,
        "listing routes",
      );
      return parseForwardTable(rows, luid);
    },

    addRoute(luid, cidr) {
      check(
        `adding route ${cidr}`,
        ip.symbols.CreateIpForwardEntry2(ptr(forwardRow(luid, cidr))),
        ERROR_OBJECT_ALREADY_EXISTS,
      );
    },

    removeRoute(luid, cidr) {
      check(
        `removing route ${cidr}`,
        ip.symbols.DeleteIpForwardEntry2(ptr(forwardRow(luid, cidr))),
        ERROR_NOT_FOUND,
        ERROR_FILE_NOT_FOUND,
      );
    },

    setDnsSuffix(luid, suffix) {
      if (!dnsSettings) return false;
      const guid = new Uint8Array(16);
      check(
        "finding the adapter's GUID",
        ip.symbols.ConvertInterfaceLuidToGuid(ptr(luidBuffer(luid)), ptr(guid)),
      );
      const domain = wide(suffix);
      const settings = dnsDomainSettings(BigInt(ptr(domain)));
      check("setting the DNS suffix", dnsSettings(guid, settings));
      return true;
    },

    nrptRules() {
      const key = openKey(NRPT_KEY, KEY_READ, false);
      if (key === null) return [];
      try {
        const rules: Array<{ key: string; comment: string }> = [];
        for (let index = 0; ; index++) {
          const name = new Uint16Array(256);
          const length = new Uint32Array([name.length]);
          const code = reg.symbols.RegEnumKeyExW(key, index, ptr(name), ptr(length), null, null, null, null);
          if (code === ERROR_NO_MORE_ITEMS) break;
          check("listing NRPT rules", code);
          const sub = Buffer.from(name.buffer, 0, (length[0] ?? 0) * 2).toString("utf16le");
          const value = new Uint16Array(1024);
          const size = new Uint32Array([value.byteLength]);
          const got = reg.symbols.RegGetValueW(
            key,
            ptr(wide(sub)),
            ptr(wide("Comment")),
            RRF_RT_REG_SZ,
            null,
            ptr(value),
            ptr(size),
          );
          const comment =
            got === 0
              ? Buffer.from(value.buffer, 0, Math.max(0, (size[0] ?? 0) - 2)).toString("utf16le")
              : "";
          rules.push({ key: sub, comment });
        }
        return rules;
      } finally {
        reg.symbols.RegCloseKey(key);
      }
    },

    removeNrptRule(sub) {
      const key = openKey(NRPT_KEY, KEY_ALL_ACCESS, false);
      if (key === null) return;
      try {
        check(
          `removing NRPT rule ${sub}`,
          reg.symbols.RegDeleteKeyW(key, ptr(wide(sub))),
          ERROR_FILE_NOT_FOUND,
        );
      } finally {
        reg.symbols.RegCloseKey(key);
      }
    },

    addNrptRule(rule) {
      const sub = `{${crypto.randomUUID().toUpperCase()}}`;
      const key = openKey(`${NRPT_KEY}\\${sub}`, KEY_ALL_ACCESS, true) as bigint;
      let written = false;
      try {
        for (const { name, type, value } of nrptValues(rule)) {
          const data =
            type === "dword"
              ? Buffer.from(new Uint32Array([value as number]).buffer)
              : type === "multi"
                ? wideMulti([value as string])
                : wide(value as string);
          const kind = type === "dword" ? REG_DWORD : type === "multi" ? REG_MULTI_SZ : REG_SZ;
          check(
            `writing NRPT rule ${rule.namespace}`,
            reg.symbols.RegSetValueExW(key, ptr(wide(name)), 0, kind, ptr(data), data.byteLength),
          );
        }
        written = true;
      } finally {
        reg.symbols.RegCloseKey(key);
        // Half a rule is a rule the DNS client may read; it goes whole or not at all.
        if (!written) {
          const parent = openKey(NRPT_KEY, KEY_ALL_ACCESS, false);
          if (parent !== null) {
            reg.symbols.RegDeleteKeyW(parent, ptr(wide(sub)));
            reg.symbols.RegCloseKey(parent);
          }
        }
      }
    },

    flushDns() {
      dns.symbols.DnsFlushResolverCache();
    },
  };
}
