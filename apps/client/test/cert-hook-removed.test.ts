import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Daemon } from "../src/daemon.ts";

/**
 * `wave cert --hook` was removed: a shell command the daemon ran as root on
 * every renewal, set through a socket open to ordinary accounts on macOS and
 * Windows, was a way to root. An older CLI still sends the field; the daemon
 * refuses it out loud, for everybody, instead of dropping it.
 */

const cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const fn of cleanup.splice(0)) await fn();
});

async function daemonWith(callerCheck: ((socket: Socket) => Promise<boolean | null>) | null) {
  const dir = await mkdtemp(join(tmpdir(), "wave-cert-hook-"));
  const logs: string[] = [];
  const daemon = new Daemon({
    statePath: join(dir, "state.json"),
    controlSocketPath: join(dir, "waved.sock"),
    log: (message) => logs.push(message),
    callerCheck,
  });
  const path = await daemon.listen();
  cleanup.push(() => daemon.stop());
  return { path, logs };
}

function ask(path: string, request: unknown): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const socket = connect(path);
    let buffer = "";
    socket.setEncoding("utf8");
    socket.on("connect", () => socket.write(`${JSON.stringify(request)}\n`));
    socket.on("data", (chunk: string) => {
      buffer += chunk;
      const end = buffer.indexOf("\n");
      if (end < 0) return;
      socket.destroy();
      resolve(JSON.parse(buffer.slice(0, end)) as Record<string, unknown>);
    });
    socket.on("error", reject);
  });
}

const noticeOf = (answer: Record<string, unknown>): string | undefined =>
  (answer.notice as { code?: string } | null)?.code;

describe("cert --hook is gone", () => {
  for (const [who, check] of [
    ["someone else", async () => false],
    ["root or an Administrator", async () => true],
    ["anyone where no check applies (Linux)", null],
  ] as const) {
    test(`a hook from ${who} is refused with a reason, before anything is asked for`, async () => {
      const { path } = await daemonWith(check);
      const answer = await ask(path, { command: "cert", hook: "systemctl reload caddy" });
      expect(answer.type).toBe("error");
      expect(noticeOf(answer)).toBe("cert-hook-removed");
      expect(String(answer.message)).toContain("--hook was removed");
    });
  }

  test("without a hook the request goes on as before (here: no enrolment yet)", async () => {
    const { path } = await daemonWith(async () => false);
    expect(noticeOf(await ask(path, { command: "cert" }))).toBe("not-enrolled");
  });
});
