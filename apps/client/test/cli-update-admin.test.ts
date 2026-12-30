import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Daemon } from "../src/daemon.ts";
import type { Updater } from "../src/update.ts";

/**
 * @t184 `wave update` as someone who is not root: installing goes through; a
 * change to the settings gets a clear refusal in their language, the update
 * status still on screen, a failing exit status, and nothing changed.
 */

const CLI = join(import.meta.dir, "..", "src", "cli.ts");

const cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const fn of cleanup.splice(0)) await fn();
});

async function daemonFor(admin: boolean) {
  const dir = await mkdtemp(join(tmpdir(), "wave-cli-update-"));
  const calls: string[] = [];
  const updater = {
    status: () => ({
      autoUpdate: true,
      wish: null,
      channels: [],
      available: "9.9.9",
      state: "idle",
      message: null,
      notice: null,
      scheduledAt: null,
    }),
    configure: async () => {
      calls.push("configure");
    },
    installNow: async () => {
      calls.push("install");
      return null;
    },
    stop: () => {},
  } as unknown as Updater;
  const socket = join(dir, "waved.sock");
  const daemon = new Daemon({
    statePath: join(dir, "state.json"),
    controlSocketPath: socket,
    log: () => {},
    updater,
    callerCheck: async () => admin,
  });
  await daemon.listen();
  cleanup.push(() => daemon.stop());
  return { socket, calls };
}

async function wave(socket: string, args: string[], lang = "en") {
  const child = Bun.spawn(["bun", CLI, "--daemon", socket, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, WAVE_LANG: lang },
  });
  const [out, err] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  return { out, err, code: await child.exited };
}

describe("@t184 wave update as a non-admin", () => {
  test("@t184 a plain `wave update` asks the daemon to install, no Administrator needed", async () => {
    const { socket, calls } = await daemonFor(false);
    const { err, code } = await wave(socket, ["update"]);
    expect(err).not.toContain("Administrator");
    expect(code).toBe(0);
    expect(calls).toEqual(["install"]);
  });

  test("@t184 a channel change is refused with a message, the status is shown, the exit status is 1", async () => {
    const { socket, calls } = await daemonFor(false);
    const { out, err, code } = await wave(socket, ["update", "--channel", "insiders"]);
    expect(code).toBe(1);
    expect(err).toContain("needs root or an Administrator");
    expect(out).toContain("9.9.9");
    expect(calls).toEqual([]);
  });

  test("@t184 the refusal is in German for a German reader", async () => {
    const { socket } = await daemonFor(false);
    const { err, code } = await wave(socket, ["update", "--auto-update", "off"], "de");
    expect(code).toBe(1);
    expect(err).toContain("Administrator");
    expect(err).toContain("vorbehalten");
  });

  test("@t184 root is not turned away", async () => {
    const { socket, calls } = await daemonFor(true);
    const { err, code } = await wave(socket, ["update", "--channel", "insiders"]);
    expect(err).not.toContain("Administrator");
    expect(code).toBe(0);
    expect(calls).toEqual(["configure"]);
  });
});
