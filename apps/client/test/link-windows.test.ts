import { describe, expect, test } from "bun:test";
import type { CommandRunner } from "../src/link.ts";
import { isLinkLocal, managedAddresses, psQuote, WindowsLink } from "../src/link-windows.ts";
import type { AddressRow, NrptRule, RouteRow, WinNet } from "../src/winnet.ts";

const LUID = 0x35008001000000n;

/**
 * What a live wave0 reported (02.01.2027), trimmed: Windows derives most routes
 * from the addresses themselves and marks them Local (2); only NetMgmt (3)
 * ones were put there by us.
 */
const ADDRESSES: AddressRow[] = [
  { address: "10.77.0.2", prefixLength: 16, prefixOrigin: 1, suffixOrigin: 1 },
  { address: "fd7a:1:2::2", prefixLength: 48, prefixOrigin: 1, suffixOrigin: 1 },
  { address: "fe80::e42a:1c7d:9b3f:2a01", prefixLength: 64, prefixOrigin: 2, suffixOrigin: 4 },
];

const ROUTES: RouteRow[] = [
  { destination: "10.77.0.0/16", protocol: 3 },
  { destination: "10.77.0.2/32", protocol: 2 },
  { destination: "255.255.255.255/32", protocol: 2 },
  { destination: "fd7a:1:2::/48", protocol: 3 },
  { destination: "ff00::/8", protocol: 2 },
];

/** Records every call; what it lists is what the test gave it. */
class FakeNet implements WinNet {
  calls: string[] = [];
  rules: Array<{ key: string; comment: string; rule?: NrptRule }> = [];
  added: NrptRule[] = [];
  suffix: string | undefined;
  hasDnsSettings = true;
  refuse?: string;

  constructor(
    private readonly addressRows: AddressRow[] = [],
    private readonly routeRows: RouteRow[] = [],
  ) {}

  private call(what: string): void {
    this.calls.push(what);
    if (this.refuse && what.startsWith(this.refuse))
      throw new Error(`${what} failed: Windows error 5 (access denied)`);
  }

  luid(alias: string): bigint {
    this.call(`luid ${alias}`);
    return LUID;
  }
  setMtu(luid: bigint, mtu: number): void {
    expect(luid).toBe(LUID);
    this.call(`mtu ${mtu}`);
  }
  addresses(): AddressRow[] {
    this.call("addresses");
    return this.addressRows;
  }
  addAddress(_luid: bigint, cidr: string): void {
    this.call(`add address ${cidr}`);
  }
  removeAddress(_luid: bigint, address: string): void {
    this.call(`remove address ${address}`);
  }
  routes(): RouteRow[] {
    this.call("routes");
    return this.routeRows;
  }
  addRoute(_luid: bigint, cidr: string): void {
    this.call(`add route ${cidr}`);
  }
  removeRoute(_luid: bigint, cidr: string): void {
    this.call(`remove route ${cidr}`);
  }
  setDnsSuffix(_luid: bigint, suffix: string): boolean {
    this.call(`suffix '${suffix}'`);
    if (!this.hasDnsSettings) return false;
    this.suffix = suffix;
    return true;
  }
  nrptRules(): Array<{ key: string; comment: string }> {
    this.call("nrpt rules");
    return this.rules.map(({ key, comment }) => ({ key, comment }));
  }
  removeNrptRule(key: string): void {
    this.call(`remove nrpt ${key}`);
    this.rules = this.rules.filter((rule) => rule.key !== key);
  }
  addNrptRule(rule: NrptRule): void {
    this.call(`add nrpt ${rule.namespace}`);
    this.added.push(rule);
    this.rules.push({ key: `{${this.rules.length}}`, comment: rule.comment, rule });
  }
  flushDns(): void {
    this.call("flush");
  }
}

const noShell: CommandRunner = async () => {
  throw new Error("nothing but the firewall may start PowerShell");
};

const linkWith = (net: WinNet): WindowsLink => new WindowsLink({ net, powershell: noShell });

describe("managedAddresses", () => {
  test("drops APIPA, link-local and system-assigned addresses", () => {
    expect(
      managedAddresses([
        { address: "169.254.50.251", prefixLength: 16, prefixOrigin: 2, suffixOrigin: 4 },
        { address: "fe80::1", prefixLength: 64, prefixOrigin: 2, suffixOrigin: 4 },
        { address: "192.168.1.5", prefixLength: 24, prefixOrigin: 3, suffixOrigin: 3 },
        { address: "10.77.0.2", prefixLength: 16, prefixOrigin: 1, suffixOrigin: 1 },
        { address: "fd7a:1:2::2", prefixLength: 48, prefixOrigin: 1, suffixOrigin: 1 },
      ]),
    ).toEqual(["10.77.0.2/16", "fd7a:1:2::2/48"]);
  });

  test("drops link-local even when its origin says manual", () => {
    expect(
      managedAddresses([{ address: "fe80::9", prefixLength: 64, prefixOrigin: 1, suffixOrigin: 1 }]),
    ).toEqual([]);
  });
});

describe("isLinkLocal", () => {
  test("covers 169.254.0.0/16 and fe80::/10, not look-alikes", () => {
    expect(isLinkLocal("169.254.50.251/16")).toBe(true);
    expect(isLinkLocal("fe80::1%14")).toBe(true);
    expect(isLinkLocal("febf::1")).toBe(true);
    expect(isLinkLocal("fec0::1")).toBe(false);
    expect(isLinkLocal("169.255.0.1")).toBe(false);
    expect(isLinkLocal("10.77.0.2/16")).toBe(false);
  });
});

describe("psQuote", () => {
  test("doubles a quote rather than letting it end the string", () => {
    expect(psQuote("wave0")).toBe("'wave0'");
    expect(psQuote("it's")).toBe("'it''s'");
    // PowerShell ends a single-quoted string at the typographic quotes too.
    expect(psQuote("x\u2019;calc #")).toBe("'x\u2019\u2019;calc #'");
    expect(psQuote("\u2018\u201A\u201B")).toBe("'\u2018\u2018\u201A\u201A\u201B\u201B'");
  });
});

describe("WindowsLink without PowerShell", () => {
  test("a whole bring-up starts no process: MTU, addresses, routes and names", async () => {
    // Each powershell.exe cost about two seconds; seven of them made a wave
    // take 17 s to come up (measured 02.01.2027).
    const net = new FakeNet();
    const link = linkWith(net);

    await link.setUp("wave0", 1280);
    await link.syncAddresses("wave0", ["10.77.0.2/32", "fd7a:1:2::2/128"]);
    await link.syncRoutes("wave0", ["10.77.1.0/24"]);
    await link.configureDns("wave0", { resolver: "10.77.0.2", suffixes: ["rl.wave.internal"] });

    expect(net.calls).toContain("mtu 1280");
    expect(net.calls).toContain("add address 10.77.0.2/32");
    expect(net.calls).toContain("add route 10.77.1.0/24");
    expect(net.calls).toContain("add nrpt .rl.wave.internal");
  });

  test("a change Windows refuses is reported", async () => {
    const net = new FakeNet();
    net.refuse = "add route";
    await expect(linkWith(net).syncRoutes("wave0", ["10.88.0.0/16"])).rejects.toThrow("access denied");
  });
});

describe("WindowsLink.syncAddresses", () => {
  test("adds what is missing and removes what is not wanted", async () => {
    const net = new FakeNet(ADDRESSES);

    const result = await linkWith(net).syncAddresses("wave0", ["10.77.0.2/16", "fd7a:1:2::9/48"]);

    expect(result.added).toEqual(["fd7a:1:2::9/48"]);
    expect(result.removed).toEqual(["fd7a:1:2::2/48"]);
    expect(net.calls).toContain("add address fd7a:1:2::9/48");
    // By address alone: that is what names it on the interface.
    expect(net.calls).toContain("remove address fd7a:1:2::2");
  });

  test("leaves the kernel's link-local address alone", async () => {
    const net = new FakeNet(ADDRESSES);

    const result = await linkWith(net).syncAddresses("wave0", ["10.77.0.2/16", "fd7a:1:2::2/48"]);

    expect(result).toEqual({ added: [], removed: [] });
    expect(net.calls.some((call) => call.startsWith("remove"))).toBe(false);
  });

  test("still removes our own stale address next to an APIPA one, and adds the new one", async () => {
    const net = new FakeNet([
      { address: "169.254.50.251", prefixLength: 16, prefixOrigin: 2, suffixOrigin: 4 },
      { address: "10.77.0.2", prefixLength: 16, prefixOrigin: 1, suffixOrigin: 1 },
    ]);

    const result = await linkWith(net).syncAddresses("wave0", ["10.77.0.9/16"]);

    expect(result).toEqual({ added: ["10.77.0.9/16"], removed: ["10.77.0.2/16"] });
    expect(net.calls.some((call) => call.includes("169.254"))).toBe(false);
  });

  test("reads a v6 address in any spelling as the same address", async () => {
    const net = new FakeNet(ADDRESSES);

    const result = await linkWith(net).syncAddresses("wave0", ["10.77.0.2/16", "fd7a:1:2:0::2/48"]);

    expect(result).toEqual({ added: [], removed: [] });
  });
});

describe("WindowsLink.syncRoutes", () => {
  test("adds what is missing", async () => {
    const net = new FakeNet([], ROUTES);

    const result = await linkWith(net).syncRoutes("wave0", ["10.77.0.0/16", "fd7a:1:2::/48", "10.88.0.0/16"]);

    expect(result).toEqual({ added: ["10.88.0.0/16"], removed: [] });
  });

  test("adds nothing for a prefix the kernel already routes here", async () => {
    // The host route Windows derives from our own address is such a prefix,
    // and asking for it again would be refused as already there.
    const net = new FakeNet([], ROUTES);

    const result = await linkWith(net).syncRoutes("wave0", ["10.77.0.0/16", "fd7a:1:2::/48", "10.77.0.2/32"]);

    expect(result.added).toEqual([]);
    expect(net.calls.some((call) => call.startsWith("add route"))).toBe(false);
  });

  test("asks once for a prefix two peers name", async () => {
    const net = new FakeNet();

    const result = await linkWith(net).syncRoutes("wave0", ["10.88.0.0/16", "10.88.0.0/16"]);

    expect(result.added).toEqual(["10.88.0.0/16"]);
    expect(net.calls.filter((call) => call.startsWith("add route"))).toHaveLength(1);
  });

  test("removes ours and never the kernel's", async () => {
    const net = new FakeNet([], ROUTES);

    const result = await linkWith(net).syncRoutes("wave0", ["10.77.0.0/16"]);

    expect(result.removed).toEqual(["fd7a:1:2::/48"]);
    expect(net.calls.filter((call) => call.startsWith("remove route"))).toEqual([
      "remove route fd7a:1:2::/48",
    ]);
  });
});

describe("WindowsLink.configureDns", () => {
  const settings = {
    resolver: "10.77.0.2",
    suffixes: ["rl.wave.internal", "corp.example.com"],
    search: "rl.wave.internal",
  };

  test("sends each suffix to our resolver and nothing else", async () => {
    const net = new FakeNet();

    const result = await linkWith(net).configureDns("wave0", settings);

    expect(result).toEqual({ routed: true, searched: true });
    // The leading dot is what makes a namespace mean "and everything under it".
    expect(net.added).toEqual([
      { namespace: ".rl.wave.internal", server: "10.77.0.2", comment: "wave:wave0" },
      { namespace: ".corp.example.com", server: "10.77.0.2", comment: "wave:wave0" },
    ]);
  });

  test("makes the wave's own zone the adapter's suffix, and only that one", async () => {
    const net = new FakeNet();

    await linkWith(net).configureDns("wave0", settings);

    expect(net.calls.filter((call) => call.startsWith("suffix"))).toEqual(["suffix 'rl.wave.internal'"]);
  });

  test("routes a name alone, without the leading dot, under a zone the user owns", async () => {
    const net = new FakeNet();

    const result = await linkWith(net).configureDns("wave0", {
      resolver: "10.77.0.2",
      suffixes: ["corp.example.com"],
      names: ["nas.rolenz-digital.de", "laptop.rolenz-digital.de"],
    });

    expect(result).toEqual({ routed: true, searched: false });
    // No dot: an NRPT rule for an FQDN matches that name only, not the zone
    // above it (rolenz-digital.de, www) and not what lies beneath.
    expect(net.added.map((rule) => rule.namespace)).toEqual([
      ".corp.example.com",
      "nas.rolenz-digital.de",
      "laptop.rolenz-digital.de",
    ]);
  });

  test("replaces the interface's rules first, and leaves another wave's alone", async () => {
    const net = new FakeNet();
    net.rules = [
      { key: "{old}", comment: "wave:wave0" },
      { key: "{other}", comment: "wave:wave1" },
      { key: "{someone}", comment: "" },
    ];

    await linkWith(net).configureDns("wave0", {
      resolver: "10.77.0.2",
      suffixes: [],
      names: ["nas.rolenz-digital.de"],
    });

    expect(net.calls.indexOf("remove nrpt {old}")).toBeLessThan(
      net.calls.indexOf("add nrpt nas.rolenz-digital.de"),
    );
    expect(net.calls.some((call) => call === "remove nrpt {other}" || call === "remove nrpt {someone}")).toBe(
      false,
    );
  });

  test("clears an adapter suffix an older client set when there is no search domain now", async () => {
    const net = new FakeNet();

    await linkWith(net).configureDns("wave0", {
      resolver: "10.77.0.2",
      suffixes: [],
      names: ["nas.rolenz-digital.de"],
    });

    expect(net.calls.filter((call) => call.startsWith("suffix"))).toEqual(["suffix ''"]);
  });

  test("routes but says it cannot search where Windows cannot set a suffix", async () => {
    const net = new FakeNet();
    net.hasDnsSettings = false;

    expect(await linkWith(net).configureDns("wave0", settings)).toEqual({ routed: true, searched: false });
  });

  test("drops what was cached under the old rules", async () => {
    const net = new FakeNet();

    await linkWith(net).configureDns("wave0", settings);

    expect(net.calls.at(-1)).toBe("flush");
  });

  test("asks for nothing when nothing was asked of it", async () => {
    const net = new FakeNet();

    expect(await linkWith(net).configureDns("wave0", { resolver: "10.77.0.2", suffixes: [] })).toEqual({
      routed: true,
      searched: false,
    });
    expect(net.calls).toEqual([]);
  });
});

describe("WindowsLink.revertDns", () => {
  test("removes this interface's rules by the comment it wrote, and the suffix", async () => {
    const net = new FakeNet();
    net.rules = [
      { key: "{a}", comment: "wave:wave0" },
      { key: "{b}", comment: "wave:wave1" },
    ];

    await linkWith(net).revertDns("wave0");

    // A second wave's rules carry a different comment and must survive.
    expect(net.rules.map((rule) => rule.key)).toEqual(["{b}"]);
    expect(net.suffix).toBe("");
  });

  test("never fails, not even on an adapter that is gone", async () => {
    const net = new FakeNet();
    net.refuse = "luid";

    await linkWith(net).revertDns("wave0");

    expect(net.calls).toContain("flush");
  });
});

describe("WindowsLink.remove", () => {
  const firewall: CommandRunner = async () => ({ code: 0, stdout: "", stderr: "" });

  test("signals the process that owns the adapter, then drops the pid file", async () => {
    const killed: number[] = [];
    const removed: string[] = [];
    const link = new WindowsLink({
      net: new FakeNet(),
      powershell: firewall,
      readPid: () => "4242",
      pidFile: () => "C:\\ProgramData\\wave\\run\\wave0.pid",
      kill: (pid) => killed.push(pid),
      removeFile: async (path) => {
        removed.push(path);
      },
    });

    await link.remove("wave0");

    expect(killed).toEqual([4242]);
    expect(removed).toEqual(["C:\\ProgramData\\wave\\run\\wave0.pid"]);
  });

  test("does nothing when no run of ours left a pid behind", async () => {
    const killed: number[] = [];
    const link = new WindowsLink({
      net: new FakeNet(),
      powershell: firewall,
      readPid: () => null,
      kill: (pid) => killed.push(pid),
    });

    await link.remove("wave0");

    expect(killed).toEqual([]);
  });

  test("drops the pid file even when the process is already gone", async () => {
    // Windows reuses process ids, so one kept past the kill would eventually
    // name a stranger's process.
    const removed: string[] = [];
    const link = new WindowsLink({
      net: new FakeNet(),
      powershell: firewall,
      readPid: () => "4242",
      pidFile: () => "run/wave0.pid",
      kill: () => {
        const error = new Error("no such process") as NodeJS.ErrnoException;
        error.code = "ESRCH";
        throw error;
      },
      removeFile: async (path) => {
        removed.push(path);
      },
    });

    await link.remove("wave0");

    expect(removed).toEqual(["run/wave0.pid"]);
  });
});

describe("WindowsLink.resolverEndpoint", () => {
  test("puts the resolver on the tunnel address at 53", () => {
    // An NRPT rule names a server but has no field for a port, so a resolver
    // anywhere else would simply never be asked.
    const link = linkWith(new FakeNet());
    expect(link.resolverEndpoint("10.77.0.2", 0)).toEqual({ address: "10.77.0.2", port: 53 });
    expect(link.resolverEndpoint("10.88.0.2", 1)).toEqual({ address: "10.88.0.2", port: 53 });
  });
});
