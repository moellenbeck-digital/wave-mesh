import { afterEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateKeyPair } from "@wave/crypto";
import { Daemon, type DaemonOptions } from "../src/daemon.ts";
import { startDaemon } from "../src/daemon-main.ts";
import { unwind, up } from "../src/engine.ts";
import type { LinkBackend } from "../src/link.ts";
import { ensureProfile } from "../src/state.ts";
import { signedNetmap } from "./fake-control.ts";

/**
 * Where the forwarding gate is wired in: a start of the daemon, and `up()`.
 * What the gate does is in forward-gate.test.ts; here it is only *when* it is
 * asked for -- which no other test would miss.
 */

const cleanup: Array<() => unknown> = [];
afterEach(async () => {
  for (const fn of cleanup.splice(0)) await fn();
});

const until = async (condition: () => boolean) => {
  for (let i = 0; i < 400 && !condition(); i++) await Bun.sleep(5);
  expect(condition()).toBe(true);
};

describe("up()", () => {
  test("shuts forwarding before it enrols and before it touches wireguard-go", async () => {
    const dir = await mkdtemp(join(tmpdir(), "wave-up-"));
    const events: string[] = [];

    const netmapKey = generateKeyPair("ed25519");
    const control = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: () => {
        events.push("control server");
        return Response.json({
          status: "authorized",
          nodeId: "n_1",
          netmap: signedNetmap(netmapKey),
          netmapPublicKey: netmapKey.publicKey,
        });
      },
    });
    cleanup.push(() => control.stop(true));

    // A wireguard-go that already runs: it is found by its socket, and hangs up
    // on the first command, which ends the start there.
    const socketPath = join(dir, "wg.sock");
    const wireguard = createServer((socket) => {
      events.push("wireguard-go");
      socket.on("error", () => {});
      socket.end();
    });
    await new Promise<void>((resolve) => wireguard.listen(socketPath, resolve));
    cleanup.push(() => wireguard.close());

    let shuttable = false;
    const link = {
      holdForwarding: async () => {
        events.push(shuttable ? "shut" : "cannot shut");
        return shuttable ? null : "lock";
      },
      remove: async () => {},
    } as unknown as LinkBackend;

    const attempt = up({
      statePath: join(dir, "state.json"),
      controlUrl: `http://127.0.0.1:${control.port}`,
      link,
      socketPath,
      // A name that macOS takes as it is: nothing under /var/run/wireguard,
      // where a wave installed on this machine has files of its own, is read.
      interfaceName: "utun-gate",
      dns: false,
      minBackoffMs: 5,
      maxBackoffMs: 5,
    });
    attempt.catch(() => {});

    // For as long as it cannot be shut, neither of the two is reached.
    await until(() => events.length >= 4);
    expect(new Set(events)).toEqual(new Set(["cannot shut"]));
    shuttable = true;
    await expect(attempt).rejects.toThrow();

    const after = events.filter((event) => event !== "cannot shut");
    expect(after.slice(0, 3)).toEqual(["shut", "control server", "wireguard-go"]);
  });
});

describe("up() while an earlier tunnel's interface is being removed", () => {
  // The removal takes the interface, and the gate with it: the start waits for
  // it and shuts again before it touches wireguard-go.
  test("waits for the removal, then shuts forwarding anew", async () => {
    const dir = await mkdtemp(join(tmpdir(), "wave-up-"));
    const events: string[] = [];
    const netmapKey = generateKeyPair("ed25519");
    let release = () => {};
    const removing = new Promise<void>((resolve) => {
      release = resolve;
    });
    let removal: Promise<void> | undefined;
    const link = {
      holdForwarding: async () => {
        events.push("shut");
        return null;
      },
      remove: async () => {
        await removing;
        events.push("removed");
      },
    } as unknown as LinkBackend;
    const control = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: () => {
        // The removal begins while this start is still enrolling.
        removal ??= unwind({ linkName: "utun-wait" }, link, () => {});
        events.push("control server");
        return Response.json({
          status: "authorized",
          nodeId: "n_1",
          netmap: signedNetmap(netmapKey),
          netmapPublicKey: netmapKey.publicKey,
        });
      },
    });
    cleanup.push(() => control.stop(true));
    const socketPath = join(dir, "wg.sock");
    const wireguard = createServer((socket) => {
      events.push("wireguard-go");
      socket.on("error", () => {});
      socket.end();
    });
    await new Promise<void>((resolve) => wireguard.listen(socketPath, resolve));
    cleanup.push(() => wireguard.close());

    const attempt = up({
      statePath: join(dir, "state.json"),
      controlUrl: `http://127.0.0.1:${control.port}`,
      link,
      socketPath,
      interfaceName: "utun-wait",
      dns: false,
    });
    attempt.catch(() => {});
    await until(() => events.includes("control server"));
    await Bun.sleep(40);
    expect(events).toEqual(["shut", "control server"]);
    release();
    await expect(attempt).rejects.toThrow();
    await removal;
    // Shut anew, then wireguard-go; the failed start takes its own interface away.
    expect(events.slice(0, 5)).toEqual(["shut", "control server", "removed", "shut", "wireguard-go"]);
    expect(events.at(-1)).toBe("removed");
  });
});

describe("a start of the daemon", () => {
  test("shuts every wave's forwarding before it listens and before any tunnel comes up", async () => {
    const dir = await mkdtemp(join(tmpdir(), "wave-start-"));
    const statePath = join(dir, "state.json");
    await ensureProfile(statePath, "http://one.example");
    await ensureProfile(statePath, "http://two.example");
    const controlSocketPath = join(dir, "waved.sock");
    const events: string[] = [];

    const daemon = new Daemon({
      statePath,
      controlSocketPath,
      log: () => {},
      link: {
        holdForwarding: async (iface: string) => {
          // Slow, so that a start which does not wait for it shows.
          await Bun.sleep(20);
          events.push(`shut ${iface}${existsSync(controlSocketPath) ? " while listening" : ""}`);
          return null;
        },
        remove: async () => {},
      } as unknown as LinkBackend,
      bringUp: (async (options: { controlUrl: string }) => {
        events.push(`up ${options.controlUrl}`);
        return {
          linkName: "wave0",
          currentNetmap: () => undefined,
          snapshot: async () => undefined,
          stop: async () => {},
        };
      }) as unknown as DaemonOptions["bringUp"],
    });
    cleanup.push(() => daemon.stop());

    await startDaemon(daemon);
    expect(existsSync(controlSocketPath)).toBe(true);
    await until(() => events.length === 4);
    expect(events).toEqual(["shut wave0", "shut wave1", "up http://one.example", "up http://two.example"]);
  });

  test("says when the state cannot be read, instead of shutting nothing in silence", async () => {
    const dir = await mkdtemp(join(tmpdir(), "wave-start-"));
    const statePath = join(dir, "state.json");
    await writeFile(statePath, "{ not json");
    const logged: string[] = [];
    const asked: string[] = [];
    const daemon = new Daemon({
      statePath,
      controlSocketPath: join(dir, "waved.sock"),
      log: (line) => void logged.push(line),
      link: {
        holdForwarding: async (iface: string) => {
          asked.push(iface);
          return null;
        },
      } as unknown as LinkBackend,
    });
    await daemon.shutForwarding();
    expect(asked).toEqual([]);
    expect(logged).toHaveLength(1);
    expect(logged[0]).toStartWith(
      "the state could not be read, so no forwarding gate was shut at the start: ",
    );
  });
});
