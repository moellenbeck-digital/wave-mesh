import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Daemon } from "../src/daemon.ts";

/**
 * A certificate's hook is a shell command the daemon runs as root after every
 * renewal. Where the socket is open to a group of ordinary accounts (macOS,
 * Windows), only root or an elevated Administrator may set one; a certificate
 * without a hook stays the group's to ask for.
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

describe("cert --hook needs root or an Administrator where the socket is a group's", () => {
  test("a hook from someone else is refused before anything is asked for", async () => {
    const { path, logs } = await daemonWith(async () => false);
    const answer = await ask(path, { command: "cert", hook: "touch /tmp/pwned" });
    expect(answer.type).toBe("error");
    expect(noticeOf(answer)).toBe("cert-hook-admin-only");
    expect(String(answer.message)).toContain("root or an Administrator");
    expect(logs.join("\n")).toContain("cert refused");
  });

  test("a caller that cannot be told is refused too (fail closed)", async () => {
    const unknown = await daemonWith(async () => null);
    expect(noticeOf(await ask(unknown.path, { command: "cert", hook: "id" }))).toBe("cert-hook-admin-only");
    const broken = await daemonWith(async () => {
      throw new Error("OpenProcess failed");
    });
    expect(noticeOf(await ask(broken.path, { command: "cert", hook: "id" }))).toBe("cert-hook-admin-only");
  });

  test("without a hook the request goes on as before (here: no enrolment yet)", async () => {
    const { path } = await daemonWith(async () => false);
    const answer = await ask(path, { command: "cert" });
    expect(noticeOf(answer)).toBe("not-enrolled");
  });

  test("root or an Administrator may set a hook", async () => {
    const { path } = await daemonWith(async () => true);
    const answer = await ask(path, { command: "cert", hook: "systemctl reload caddy" });
    expect(noticeOf(answer)).toBe("not-enrolled");
  });

  test("where no check applies (Linux), the group decides as it always has", async () => {
    const { path } = await daemonWith(null);
    const answer = await ask(path, { command: "cert", hook: "systemctl reload caddy" });
    expect(noticeOf(answer)).toBe("not-enrolled");
  });
});
