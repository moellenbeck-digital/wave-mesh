import { describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Daemon, type DaemonOptions } from "../src/daemon.ts";
import { type CommandResult, LinkCommandError } from "../src/link.ts";
import { LinuxLink } from "../src/link-linux.ts";
import { ensureProfile } from "../src/state.ts";

/**
 * A fresh pod's first start (07.12.2026): `ip` answered "address already
 * assigned" and "No such process" for changes that were already there, and the
 * wave stayed "failed" until a restart.
 */

const ok = (stdout = ""): CommandResult => ({ code: 0, stdout, stderr: "" });
const fail = (stderr: string): CommandResult => ({ code: 2, stdout: "", stderr });

/** A fake `ip` with addresses and routes it holds, and answers that can be scripted per call. */
function fakeIp(answers: (args: string[]) => CommandResult | undefined = () => undefined) {
  const addresses = new Set<string>();
  const routes = new Set<string>();
  const calls: string[] = [];
  const run = async (args: string[]): Promise<CommandResult> => {
    calls.push(args.join(" "));
    // A pause on every call, so that two syncs would interleave if they could.
    await Bun.sleep(1);
    const scripted = answers(args);
    if (scripted) return scripted;
    const line = args.join(" ");
    if (line.startsWith("-o addr show")) {
      return ok(
        [...addresses]
          .map((a) => `5: wave0 ${a.includes(":") ? "inet6" : "inet"} ${a} scope global`)
          .join("\n"),
      );
    }
    if (/^-[46] route show/.test(line)) {
      const v6 = args[0] === "-6";
      return ok(
        [...routes]
          .filter((r) => r.includes(":") === v6)
          .map((r) => `${r} proto static`)
          .join("\n"),
      );
    }
    const [, verb, target] = args;
    if (args[0] === "addr" && verb === "add") {
      if (addresses.has(target as string)) return fail("Error: ipv6: address already assigned.");
      addresses.add(target as string);
      return ok();
    }
    if (args[0] === "addr" && verb === "del") {
      if (!addresses.delete(target as string))
        return fail("RTNETLINK answers: Cannot assign requested address");
      return ok();
    }
    if (args[0] === "route" && verb === "replace") {
      routes.add(target as string);
      return ok();
    }
    if (args[0] === "route" && verb === "del") {
      if (!routes.delete(target as string)) return fail("RTNETLINK answers: No such process");
      return ok();
    }
    return ok();
  };
  return { run, addresses, routes, calls };
}

describe("LinuxLink: what is already so is not a failure", () => {
  test("an address the kernel reports as already assigned counts as added", async () => {
    const ip = fakeIp((args) =>
      args[0] === "addr" && args[1] === "add" ? fail("Error: ipv6: address already assigned.") : undefined,
    );
    const link = new LinuxLink(ip.run);
    const result = await link.syncAddresses("wave0", ["fd7a:afa9:424f::2/128"]);
    expect(result.added).toEqual(["fd7a:afa9:424f::2/128"]);
  });

  test("an IPv4 address that exists (File exists) counts as added", async () => {
    const ip = fakeIp((args) =>
      args[0] === "addr" && args[1] === "add" ? fail("RTNETLINK answers: File exists") : undefined,
    );
    await new LinuxLink(ip.run).syncAddresses("wave0", ["10.64.0.2/32"]);
  });

  test("a route that is gone before its deletion (No such process) counts as removed", async () => {
    const ip = fakeIp((args) => {
      if (args[0] === "-6" && args[1] === "route") return ok("fd7a:afa9:424f::3 proto static metric 1024");
      if (args[0] === "route" && args[1] === "del") return fail("RTNETLINK answers: No such process");
      return undefined;
    });
    const result = await new LinuxLink(ip.run).syncRoutes("wave0", []);
    expect(result.removed).toEqual(["fd7a:afa9:424f::3"]);
  });

  test("an address that is gone before its deletion counts as removed", async () => {
    const ip = fakeIp((args) => {
      if (args[0] === "-o") return ok("5: wave0 inet 10.64.0.9/32 scope global");
      if (args[0] === "addr" && args[1] === "del")
        return fail("RTNETLINK answers: Cannot assign requested address");
      return undefined;
    });
    const result = await new LinuxLink(ip.run).syncAddresses("wave0", []);
    expect(result.removed).toEqual(["10.64.0.9/32"]);
  });

  test("any other answer of ip is still a failure, and one the daemon can tell apart", async () => {
    const ip = fakeIp((args) =>
      args[0] === "addr" && args[1] === "add" ? fail("RTNETLINK answers: Permission denied") : undefined,
    );
    const error = await new LinuxLink(ip.run).syncAddresses("wave0", ["10.64.0.2/32"]).catch((e) => e);
    expect(error).toBeInstanceOf(LinkCommandError);
    expect(String(error.message)).toContain("Permission denied");
  });

  test("two syncs of one interface at the same time run one after the other", async () => {
    const ip = fakeIp();
    ip.routes.add("fd7a:afa9:424f::3");
    ip.routes.add("10.64.0.3");
    const link = new LinuxLink(ip.run);

    // Both read the same state if they could overlap, and both delete ::3.
    await Promise.all([
      link.syncRoutes("wave0", ["10.64.0.4"]),
      link.syncRoutes("wave0", ["10.64.0.4"]),
      link.syncAddresses("wave0", ["10.64.0.2/32", "fd7a:afa9:424f::2/128"]),
      link.syncAddresses("wave0", ["10.64.0.2/32", "fd7a:afa9:424f::2/128"]),
    ]);
    expect([...ip.routes]).toEqual(["10.64.0.4"]);
    expect([...ip.addresses].sort()).toEqual(["10.64.0.2/32", "fd7a:afa9:424f::2/128"]);
    // Each one read after the other had written: one deletion of each route, one add of each address.
    expect(ip.calls.filter((c) => c.startsWith("route del"))).toHaveLength(2);
    expect(ip.calls.filter((c) => c.startsWith("addr add"))).toHaveLength(2);
  });

  test("a failed sync does not hold up the next one", async () => {
    let first = true;
    const ip = fakeIp((args) => {
      if (args[0] === "-4" && first) {
        first = false;
        return fail('Cannot find device "wave0"');
      }
      return undefined;
    });
    const link = new LinuxLink(ip.run);
    const [a, b] = await Promise.allSettled([
      link.syncRoutes("wave0", ["10.64.0.4"]),
      link.syncRoutes("wave0", ["10.64.0.4"]),
    ]);
    expect(a.status).toBe("rejected");
    expect(b.status).toBe("fulfilled");
  });
});

describe("daemon: a start that failed at the interface is tried again", () => {
  const fakeTunnel = {
    linkName: "wave0",
    currentNetmap: () => undefined,
    snapshot: async () => undefined,
    stop: async () => {},
  };

  async function daemonWith(bringUp: () => Promise<unknown>, lines: string[]) {
    const statePath = join(await mkdtemp(join(tmpdir(), "wave-link-retry-")), "state.json");
    await ensureProfile(statePath, "http://c.example");
    return new Daemon({
      statePath,
      log: (line) => void lines.push(line),
      link: { remove: async () => {} } as never,
      linkRetryDelaysMs: [1, 1, 1],
      bringUp: bringUp as unknown as DaemonOptions["bringUp"],
    });
  }

  test("up after one link failure: the second start brings the wave up", async () => {
    let starts = 0;
    const lines: string[] = [];
    const daemon = await daemonWith(async () => {
      starts++;
      if (starts === 1) {
        throw new LinkCommandError(
          "ip addr add fd7a:afa9:424f::2/128 dev wave0 failed: Error: ipv6: address already assigned.",
        );
      }
      return fakeTunnel;
    }, lines);

    await daemon.up();
    expect(starts).toBe(2);
    expect((await daemon.status()).profiles[0]?.state).toBe("up");
    expect(lines.some((line) => line.includes("trying again"))).toBe(true);
    expect(lines.some((line) => line.includes("could not come up"))).toBe(false);
  });

  test("a link failure that stays ends in failed after the last retry", async () => {
    let starts = 0;
    const lines: string[] = [];
    const daemon = await daemonWith(async () => {
      starts++;
      throw new LinkCommandError("ip link set dev wave0 mtu 1280 up failed: no device");
    }, lines);

    await daemon.up();
    expect(starts).toBe(4);
    const profile = (await daemon.status()).profiles[0];
    expect(profile?.state).toBe("failed");
    expect(profile?.message).toContain("no device");
  });

  test("any other failure is not tried again", async () => {
    let starts = 0;
    const daemon = await daemonWith(async () => {
      starts++;
      throw new Error("netmap signature does not verify");
    }, []);

    await daemon.up();
    expect(starts).toBe(1);
    expect((await daemon.status()).profiles[0]?.state).toBe("failed");
  });
});
