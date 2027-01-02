import { describe, expect, test } from "bun:test";
import {
  AF_INET,
  AF_INET6,
  DNS_SETTINGS,
  dnsDomainSettings,
  FORWARD_ROW,
  forwardRow,
  INTERFACE_ROW,
  interfaceRowQuery,
  ipBytes,
  ipText,
  nrptValues,
  parseForwardTable,
  parseUnicastTable,
  ROUTE_PROTOCOL_NETMGMT,
  splitCidr,
  UNICAST_ROW,
  unicastRow,
  withMtu,
} from "../src/winnet.ts";

const LUID = 0x35008001000000n;
const OTHER = 0x6008001000000n;

/** A MIB table as Windows hands it out: a count, padding to eight, the rows. */
function table(rows: Uint8Array[], size: number): Uint8Array {
  const out = new Uint8Array(8 + rows.length * size);
  new DataView(out.buffer).setUint32(0, rows.length, true);
  for (const [index, row] of rows.entries()) out.set(row, 8 + index * size);
  return out;
}

describe("ipBytes and ipText", () => {
  test("read and write both families", () => {
    expect(Array.from(ipBytes("10.193.0.9"))).toEqual([10, 193, 0, 9]);
    expect(ipText(ipBytes("10.193.0.9"))).toBe("10.193.0.9");
    expect(ipText(ipBytes("fd7a:d58b:a8c0::9"))).toBe("fd7a:d58b:a8c0::9");
    expect(ipText(ipBytes("::"))).toBe("::");
    expect(ipText(ipBytes("fe80::a31c:98b7:bff0:47b2%42"))).toBe("fe80::a31c:98b7:bff0:47b2");
  });

  test("write IPv6 in its one canonical spelling", () => {
    expect(ipText(ipBytes("fd7a:0001:0:0::2"))).toBe("fd7a:1::2");
    expect(ipText(ipBytes("::ffff:10.0.0.1"))).toBe("::ffff:a00:1");
  });

  test("refuse what is not an address", () => {
    for (const bad of ["10.0.0", "10.0.0.256", "1::2::3", "fd7a:1:2:3:4:5:6:7:8", "g::1", "10.0.0.1x"]) {
      expect(() => ipBytes(bad)).toThrow("not an address");
    }
  });
});

describe("splitCidr", () => {
  test("a bare address is a host", () => {
    expect(splitCidr("10.0.0.1")).toEqual({ address: "10.0.0.1", length: 32, v6: false });
    expect(splitCidr("fd7a::1")).toEqual({ address: "fd7a::1", length: 128, v6: true });
    expect(splitCidr("10.0.0.0/8").length).toBe(8);
  });

  test("refuses a length the family does not have", () => {
    expect(() => splitCidr("10.0.0.0/33")).toThrow("not a prefix");
    expect(() => splitCidr("fd7a::/129")).toThrow("not a prefix");
  });
});

describe("MIB_UNICASTIPADDRESS_ROW", () => {
  test("is 80 bytes with the LUID at 32 and the prefix length at 60", () => {
    const row = unicastRow(LUID, "10.193.0.9/32");
    const view = new DataView(row.buffer);
    expect(row.byteLength).toBe(80);
    expect(view.getUint16(0, true)).toBe(AF_INET);
    expect(Array.from(row.subarray(4, 8))).toEqual([10, 193, 0, 9]);
    expect(view.getBigUint64(UNICAST_ROW.luid, true)).toBe(LUID);
    expect(view.getUint8(UNICAST_ROW.onLinkPrefixLength)).toBe(32);
    // Manual, as New-NetIPAddress made them -- and what keeps them ours.
    expect(view.getUint32(UNICAST_ROW.prefixOrigin, true)).toBe(1);
    expect(view.getUint32(UNICAST_ROW.suffixOrigin, true)).toBe(1);
    expect(view.getUint32(UNICAST_ROW.validLifetime, true)).toBe(0xffffffff);
  });

  test("puts an IPv6 address at 8", () => {
    const row = unicastRow(LUID, "fd7a:d58b:a8c0::9/128");
    expect(new DataView(row.buffer).getUint16(0, true)).toBe(AF_INET6);
    expect(ipText(row.subarray(8, 24))).toBe("fd7a:d58b:a8c0::9");
  });

  test("a table yields the rows of one interface only", () => {
    const rows = parseUnicastTable(
      table(
        [
          unicastRow(LUID, "10.193.0.9/32"),
          unicastRow(OTHER, "192.168.1.5/24"),
          unicastRow(LUID, "fd7a::9/128"),
        ],
        UNICAST_ROW.size,
      ),
      LUID,
    );
    expect(rows).toEqual([
      { address: "10.193.0.9", prefixLength: 32, prefixOrigin: 1, suffixOrigin: 1 },
      { address: "fd7a::9", prefixLength: 128, prefixOrigin: 1, suffixOrigin: 1 },
    ]);
  });
});

describe("MIB_IPFORWARD_ROW2", () => {
  test("is 104 bytes: prefix at 12, its length at 40, next hop at 44, protocol at 88", () => {
    const row = forwardRow(LUID, "10.88.0.0/16");
    const view = new DataView(row.buffer);
    expect(row.byteLength).toBe(104);
    expect(view.getBigUint64(FORWARD_ROW.luid, true)).toBe(LUID);
    expect(view.getUint16(FORWARD_ROW.prefix, true)).toBe(AF_INET);
    expect(Array.from(row.subarray(16, 20))).toEqual([10, 88, 0, 0]);
    expect(view.getUint8(FORWARD_ROW.prefixLength)).toBe(16);
    expect(view.getUint32(FORWARD_ROW.protocol, true)).toBe(ROUTE_PROTOCOL_NETMGMT);
  });

  test("is on-link: the next hop is the unspecified address of the family", () => {
    for (const [route, family] of [
      ["10.88.0.0/16", AF_INET],
      ["fd7a:1:2::/48", AF_INET6],
    ] as const) {
      const row = forwardRow(LUID, route);
      const view = new DataView(row.buffer);
      expect(view.getUint16(FORWARD_ROW.nextHop, true)).toBe(family);
      expect(
        row.subarray(FORWARD_ROW.nextHop + 4, FORWARD_ROW.nextHop + 24).every((byte) => byte === 0),
      ).toBe(true);
    }
  });

  test("a table yields destination and protocol of one interface", () => {
    const local = forwardRow(LUID, "10.193.0.9/32");
    new DataView(local.buffer).setUint32(FORWARD_ROW.protocol, 2, true);
    const rows = parseForwardTable(
      table(
        [
          forwardRow(LUID, "10.193.0.1"),
          local,
          forwardRow(OTHER, "0.0.0.0/0"),
          forwardRow(LUID, "fd7a::/48"),
        ],
        104,
      ),
      LUID,
    );
    expect(rows).toEqual([
      { destination: "10.193.0.1/32", protocol: 3 },
      { destination: "10.193.0.9/32", protocol: 2 },
      { destination: "fd7a::/48", protocol: 3 },
    ]);
  });
});

describe("MIB_IPINTERFACE_ROW", () => {
  test("asks by family and LUID", () => {
    const row = interfaceRowQuery(LUID, AF_INET6);
    const view = new DataView(row.buffer);
    expect(row.byteLength).toBe(168);
    expect(view.getUint16(INTERFACE_ROW.family, true)).toBe(AF_INET6);
    expect(view.getBigUint64(INTERFACE_ROW.luid, true)).toBe(LUID);
  });

  test("sets the MTU, and clears the site prefix length IPv4 refuses", () => {
    // Windows reports 64 there for IPv4 as well (seen on a live wave0), and
    // hands the row back as an invalid parameter if it stays.
    for (const family of [AF_INET, AF_INET6]) {
      const row = interfaceRowQuery(LUID, family);
      new DataView(row.buffer).setUint32(INTERFACE_ROW.sitePrefixLength, 64, true);
      const set = new DataView(withMtu(row, 1380).buffer);
      expect(set.getUint32(INTERFACE_ROW.nlMtu, true)).toBe(1380);
      expect(set.getUint32(INTERFACE_ROW.sitePrefixLength, true)).toBe(family === AF_INET ? 0 : 64);
    }
  });
});

describe("DNS_INTERFACE_SETTINGS", () => {
  test("version 1, only the domain flag, the string at 16", () => {
    const view = new DataView(dnsDomainSettings(0x1234n).buffer);
    expect(view.byteLength).toBe(DNS_SETTINGS.size);
    expect(view.getUint32(0, true)).toBe(1);
    expect(view.getBigUint64(8, true)).toBe(0x20n);
    expect(view.getBigUint64(16, true)).toBe(0x1234n);
    // Name servers and search list stay untouched: their pointers are null.
    expect(view.getBigUint64(24, true)).toBe(0n);
    expect(view.getBigUint64(32, true)).toBe(0n);
  });
});

describe("nrptValues", () => {
  test("are what Add-DnsClientNrptRule leaves in the registry", () => {
    // Read from a rule the cmdlet wrote (02.01.2027).
    expect(nrptValues({ namespace: "nas.example.com", server: "10.193.0.9", comment: "wave:wave0" })).toEqual(
      [
        { name: "Version", type: "dword", value: 2 },
        { name: "ConfigOptions", type: "dword", value: 8 },
        { name: "Name", type: "multi", value: "nas.example.com" },
        { name: "GenericDNSServers", type: "sz", value: "10.193.0.9" },
        { name: "IPSECCARestriction", type: "sz", value: "" },
        { name: "Comment", type: "sz", value: "wave:wave0" },
        { name: "DisplayName", type: "sz", value: "" },
      ],
    );
  });
});
