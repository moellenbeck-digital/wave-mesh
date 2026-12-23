import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Daemon } from "../src/daemon.ts";
import {
  applyNetmap,
  describeEnd,
  ensureWireguard,
  isDebugLine,
  type SpawnWireguard,
  type Tunnel,
  type WireguardProcess,
  watchOutput,
} from "../src/engine.ts";
import { finishRun, tunnelLoss, tunnelNeedsService } from "../src/run-here.ts";
import { ensureProfile } from "../src/state.ts";
import { harness, latch, netmapWith, rules, until } from "./gate-harness.ts";

/**
 * @t222 wireguard.exe ends with code 1 after the tunnel came up. The reason has
 * to be in the text (not only wireguard-go's debug chatter), and a tunnel whose
 * process is gone must not be reported as connected.
 */

const encode = (lines: string[]) => new TextEncoder().encode(lines.map((l) => `${l}\n`).join(""));

/** A wireguard.exe that says `lines`, then lives until `end(code)` is called. */
function fakeProcess(lines: string[] = []) {
  let finish: (code: number) => void = () => {};
  const exited = new Promise<number>((resolve) => {
    finish = resolve;
  });
  let killed = 0;
  const stdout = new ReadableStream<Uint8Array>({
    start(controller) {
      if (lines.length > 0) controller.enqueue(encode(lines));
      void exited.then(() => controller.close());
    },
  });
  const proc: WireguardProcess = {
    pid: 4242,
    stdout,
    stderr: null,
    exited,
    kill: () => {
      killed++;
      finish(1); // TerminateProcess: what Node and Bun report on Windows.
    },
  };
  return { proc, end: (code: number) => finish(code), killed: () => killed };
}

const debug = (n: number) =>
  Array.from(
    { length: n },
    (_, i) => `DEBUG: (wave0) 2026/12/07 10:01:46 peer(++oM…w90c) - UAPI: Created ${i}`,
  );

describe("@t222 what the end of wireguard.exe says", () => {
  test("@t222 debug lines are told apart from what it complains about", () => {
    expect(isDebugLine("DEBUG: (wave0) 2026/12/07 peer(x) - UAPI: Created")).toBe(true);
    expect(isDebugLine("ERROR: (wave0) Failed to create adapter")).toBe(false);
    expect(isDebugLine("Failed to listen on uapi socket")).toBe(false);
  });

  test("@t222 an error line survives any amount of debug output after it", async () => {
    const said: string[] = [];
    const problems: string[] = [];
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encode(["ERROR: (wave0) Unable to set up the adapter", ...debug(30)]));
        controller.close();
      },
    });
    await watchOutput(stream, () => {}, said, 10, problems);
    // The old tail: debug lines only, the reason long gone.
    expect(said.every(isDebugLine)).toBe(true);
    expect(problems).toEqual(["ERROR: (wave0) Unable to set up the adapter"]);
  });

  test("@t222 names the error line, not the debug tail", () => {
    const text = describeEnd(debug(10), ["ERROR: (wave0) Unable to set up the adapter"], 1, "win32");
    expect(text).toBe(": ERROR: (wave0) Unable to set up the adapter");
    expect(text).not.toContain("DEBUG");
  });

  test("@t222 without an error line it says so, and why a 1 on Windows proves little", () => {
    const text = describeEnd(debug(10), [], 1, "win32");
    expect(text).toContain("no error line");
    expect(text).toContain("ended from outside");
    // Linux and macOS have no such ambiguity.
    expect(describeEnd(debug(10), [], 1, "linux")).not.toContain("from outside");
    expect(describeEnd([], [], 1, "win32")).toContain("printed nothing");
  });
});

describe("@t222 wireguard.exe on Windows", () => {
  let dir: string;
  let listener: Server | undefined;
  const programFiles = process.env.PROGRAMFILES;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "wave-t222-"));
    // The pid file and run directory live under the install directory.
    process.env.PROGRAMFILES = dir;
  });
  afterEach(() => {
    listener?.close();
    listener = undefined;
    if (programFiles === undefined) delete process.env.PROGRAMFILES;
    else process.env.PROGRAMFILES = programFiles;
    rmSync(dir, { recursive: true, force: true });
  });

  /**
   * The UAPI pipe, stood in for by a unix socket the probe can connect to. It
   * appears only once the process is started: one that is there before is taken
   * for a tunnel that is running already.
   */
  const serveUapi = (path: string) => {
    listener = createServer((socket) => socket.destroy());
    listener.listen(path);
  };

  const start = async (
    spawned: ReturnType<typeof fakeProcess>,
    socketPath: string,
    log: string[] = [],
    serve = false,
    options: { serveAfterMs?: number; readyTimeoutMs?: number } = {},
  ) =>
    ensureWireguard({
      interfaceName: "wave0",
      socketPath,
      binary: "C:\\Program Files\\wave\\wireguard.exe",
      platform: "win32",
      spawn: (() => {
        if (options.serveAfterMs) setTimeout(() => serveUapi(socketPath), options.serveAfterMs);
        else if (serve) serveUapi(socketPath);
        return spawned.proc;
      }) as SpawnWireguard,
      readyTimeoutMs: options.readyTimeoutMs,
      log: (message) => log.push(message),
    });

  test("the first start, which installs the driver, gets more than five seconds", async () => {
    const spawned = fakeProcess(["Installing driver 0.14", "Creating adapter"]);
    const socket = join(dir, "wave0.sock");
    const handle = await start(spawned, socket, [], true, { serveAfterMs: 5_500 });
    expect(handle.socketPath).toBe(socket);
    expect(spawned.killed()).toBe(0);
  }, 15_000);

  test("login and up need the service on Windows, and only there", () => {
    expect(tunnelNeedsService("login", "win32")).toBe(true);
    expect(tunnelNeedsService("up", "win32")).toBe(true);
    expect(tunnelNeedsService("status", "win32")).toBe(false);
    expect(tunnelNeedsService("login", "linux")).toBe(false);
  });

  test("@t222 a start that dies before the pipe is there names the error line", async () => {
    const spawned = fakeProcess([...debug(12), "ERROR: (wave0) Failed to create TUN device: wintun.dll"]);
    spawned.end(1);
    const message = await start(spawned, join(dir, "never.sock")).then(
      () => "started",
      (error: Error) => error.message,
    );
    expect(message).toContain("exited with code 1");
    expect(message).toContain("Failed to create TUN device: wintun.dll");
    expect(message).not.toContain("UAPI: Created");
  });

  test("@t222 a process that ends after the start is handed on, with its reason", async () => {
    const socket = join(dir, "wave0.sock");
    const spawned = fakeProcess(debug(3));
    const handle = await start(spawned, socket, [], true);

    expect(handle.exited).toBeDefined();
    let settled = false;
    void handle.exited?.then(() => {
      settled = true;
    });
    await Bun.sleep(30);
    expect(settled).toBe(false); // alive: nothing to report

    spawned.end(1);
    const error = await (handle.exited as Promise<Error>);
    expect(error.message).toContain("exited with code 1 after the tunnel was up");
    expect(error.message).toContain("Windows also reports 1");
  });

  test("@t222 a failed start that ends the process itself does not read as a crash", async () => {
    // Nothing answers on the pipe: the start gives up after its time and kills
    // the process, which on Windows leaves exit code 1.
    const spawned = fakeProcess(debug(2));
    const log: string[] = [];
    const outcome = await start(spawned, join(dir, "never.sock"), log, false, { readyTimeoutMs: 200 }).then(
      () => "started",
      (error: Error) => error.message,
    );
    expect(outcome).toContain("did not appear");
    expect(spawned.killed()).toBe(1);
    await until(() => spawned.killed() === 1);
  }, 10_000);
});

describe("@t222 a tunnel whose WireGuard process is gone", () => {
  test("@t222 is down: the callback hears why, and it is logged", async () => {
    const { tunnel, logged } = harness(() => ({ enforced: true }));
    const heard: Array<[string, Tunnel]> = [];
    let end: (error: Error) => void = () => {};
    tunnel.watchWireguard(
      new Promise<Error>((resolve) => {
        end = resolve;
      }),
      (message, lost) => heard.push([message, lost]),
    );
    end(new Error("wireguard.exe exited with code 1 after the tunnel was up: ERROR: adapter removed"));
    await until(() => heard.length === 1);
    expect(heard[0]?.[0]).toContain("ERROR: adapter removed");
    expect(heard[0]?.[1]).toBe(tunnel);
    expect(tunnel.lostReason()).toContain("adapter removed");
    expect(logged.join("\n")).toContain("is down: wireguard.exe exited with code 1");
  });

  test("@t222 is not lost when this client stopped it", async () => {
    const { tunnel, logged } = harness(() => ({ enforced: true }));
    const heard: string[] = [];
    let end: (error: Error) => void = () => {};
    tunnel.watchWireguard(
      new Promise<Error>((resolve) => {
        end = resolve;
      }),
      (message) => heard.push(message),
    );
    await tunnel.stop();
    end(new Error("wireguard.exe was ended by this client (exit code 1)"));
    await until(() => logged.some((line) => line.includes("ended after the tunnel was stopped")));
    expect(heard).toEqual([]);
    expect(tunnel.lostReason()).toBeUndefined();
  });
});

describe("@t222 the daemon after the process is gone", () => {
  type Report = (message: string, tunnel: Tunnel) => void;

  async function daemonWith(
    bringUp: (options: { onTunnelLost?: Report }) => Promise<Tunnel>,
    stopped: string[],
  ) {
    const statePath = join(mkdtempSync(join(tmpdir(), "wave-t222-d-")), "state.json");
    await ensureProfile(statePath, "http://c.example");
    return new Daemon({
      statePath,
      log: () => {},
      link: { remove: async (name: string) => void stopped.push(`remove ${name}`) } as never,
      bringUp: bringUp as never,
    });
  }

  const tunnelOf = (stop: () => Promise<void>) =>
    ({
      state: { controlUrl: "http://c.example" },
      linkName: "wave0",
      currentNetmap: () => undefined,
      snapshot: async () => undefined,
      isRunning: () => true,
      stop,
    }) as unknown as Tunnel;

  test("@t222 shows the wave as failed with the reason, not as up", async () => {
    const stopped: string[] = [];
    let report: Report | undefined;
    const tunnel = tunnelOf(async () => void stopped.push("stop"));
    const daemon = await daemonWith(async (options) => {
      report = options.onTunnelLost;
      return tunnel;
    }, stopped);
    await daemon.up();
    expect((await daemon.status()).profiles[0]?.state).toBe("up");

    report?.("wireguard.exe exited with code 1 after the tunnel was up: ERROR: adapter removed", tunnel);
    await until(() => stopped.includes("remove wave0"));

    const after = (await daemon.status()).profiles[0];
    expect(after?.state).toBe("failed");
    expect(after?.message).toContain("ERROR: adapter removed");
    // Stopped, so the control connection does not go on saying "connected".
    expect(stopped[0]).toBe("stop");
  });

  test("@t222 a process lost while the tunnel is still being built is a failed start", async () => {
    const stopped: string[] = [];
    const building = latch();
    let report: Report | undefined;
    const tunnel = tunnelOf(async () => void stopped.push("stop"));
    const daemon = await daemonWith(async (options) => {
      report = options.onTunnelLost;
      await building.waiting;
      return tunnel;
    }, stopped);
    const up = daemon.up();
    await until(() => report !== undefined);
    report?.("wireguard.exe exited with code 1: ERROR: no adapter", tunnel);
    building.release();
    await up;

    const after = (await daemon.status()).profiles[0];
    expect(after?.state).toBe("failed");
    expect(after?.message).toContain("ERROR: no adapter");
    expect(stopped).toContain("stop");
  });
});

describe("@t222 a stop the client orders says why, first", () => {
  const tunnelNamed = (stop: () => Promise<void>) =>
    ({
      state: { controlUrl: "http://c.example" },
      linkName: "wave0",
      currentNetmap: () => undefined,
      snapshot: async () => undefined,
      isRunning: () => true,
      stop,
    }) as unknown as Tunnel;

  const daemonLogging = async (lines: string[], bringUp: (options: never) => Promise<Tunnel>) => {
    const statePath = join(mkdtempSync(join(tmpdir(), "wave-t222-k1-")), "state.json");
    await ensureProfile(statePath, "http://c.example");
    return new Daemon({
      statePath,
      log: (message) => void lines.push(message),
      link: { remove: async () => {} } as never,
      bringUp: bringUp as never,
    });
  };

  test("@t222 `down` writes `stopping wave0: <reason>` before the tunnel is stopped", async () => {
    const lines: string[] = [];
    const tunnel = tunnelNamed(async () => void lines.push("tunnel.stop called"));
    const daemon = await daemonLogging(lines, async () => tunnel);
    await daemon.up();
    await daemon.down();

    const said = lines.findIndex((line) => line.startsWith("stopping wave0: "));
    expect(said).toBeGreaterThanOrEqual(0);
    expect(lines[said]).toBe("stopping wave0: `down`");
    // Before the stop: after it, the exit code would be all the journal had.
    expect(said).toBeLessThan(lines.indexOf("tunnel.stop called"));
  });

  test("@t222 a lost WireGuard process is named as the reason", async () => {
    const lines: string[] = [];
    let report: ((message: string, tunnel: Tunnel) => void) | undefined;
    const tunnel = tunnelNamed(async () => {});
    const daemon = await daemonLogging(lines, async (options: { onTunnelLost?: typeof report }) => {
      report = options.onTunnelLost;
      return tunnel;
    });
    await daemon.up();
    report?.("wireguard.exe exited with code 1: ERROR: gone", tunnel);
    await until(() => lines.includes("stopping wave0: its WireGuard process ended"));
  });
});

describe("@t222 what a netmap leaves in the log", () => {
  test("@t222 one that arrives while the tunnel is stopping is not applied, and no peer count is claimed", async () => {
    const { tunnel } = harness(() => ({ enforced: true }));
    await tunnel.stop();
    const lines: string[] = [];
    await applyNetmap(tunnel, netmapWith(rules(80), 17246, ["a", "b", "c"]), (line) => lines.push(line));
    expect(lines).toEqual(["netmap v17246: not applied, the tunnel is stopping"]);
    expect(lines.join("\n")).not.toContain("peer(s)");
  });

  test("@t222 one on a running tunnel logs the peers that really are there", async () => {
    const { tunnel, peers } = harness(() => ({ enforced: true }));
    const lines: string[] = [];
    await applyNetmap(tunnel, netmapWith(rules(80), 17247, ["a", "b", "c"]), (line) => lines.push(line));
    expect(peers.size).toBe(3);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^netmap v17247: 3 peer\(s\), 3 changed, 0 removed \(applied in \d+ms\)$/);
    await tunnel.stop();
  });

  test("@t222 nothing is logged before there is a tunnel", async () => {
    const lines: string[] = [];
    await applyNetmap(undefined, netmapWith(rules(80)), (line) => lines.push(line));
    expect(lines).toEqual([]);
  });
});

describe("@t222 `wave up` without a daemon when wireguard.exe ends", () => {
  test("@t222 prints the reason, stops the tunnel and ends with exit code 1", async () => {
    const loss = tunnelLoss();
    const printed: string[] = [];
    let stops = 0;
    const tunnel = { stop: async () => void stops++ };

    // The engine reports it; that is what ends the wait in `runHere`.
    let waited = false;
    void loss.lost.then(() => {
      waited = true;
    });
    loss.report("wireguard.exe exited with code 1 after the tunnel was up: ERROR: adapter removed");
    await until(() => waited);

    const code = await finishRun(tunnel, loss, (message) => printed.push(message));
    expect(code).toBe(1);
    expect(stops).toBe(1);
    expect(printed).toEqual([
      "wireguard.exe exited with code 1 after the tunnel was up: ERROR: adapter removed",
    ]);
  });

  test("@t222 an end the person asked for (Ctrl-C) is exit code 0 and says nothing", async () => {
    const printed: string[] = [];
    let stops = 0;
    const code = await finishRun({ stop: async () => void stops++ }, tunnelLoss(), (m) => printed.push(m));
    expect(code).toBe(0);
    expect(stops).toBe(1);
    expect(printed).toEqual([]);
  });
});
