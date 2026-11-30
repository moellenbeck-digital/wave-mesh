import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { uapiExchange } from "../src/wgctl.ts";

/** How long this test may wait for anything: it must fail by itself, not hang. */
const GUARD_MS = 3_000;

/** Rejects with `what` when `work` has not settled after `ms`. */
function guarded<T>(work: Promise<T>, what: string, ms = GUARD_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timeout: ${what} did not happen within ${ms} ms`)), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

test(
  "an unresponsive UAPI cannot leave status collection pending forever",
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "wave-uapi-"));
    const path = join(dir, "s");
    const sockets = new Set<Socket>();
    const closed = Promise.withResolvers<void>();
    const server = createServer((socket) => {
      sockets.add(socket);
      socket.on("data", () => {});
      socket.on("close", () => {
        sockets.delete(socket);
        closed.resolve();
      });
    });
    await new Promise<void>((resolve) => server.listen(path, resolve));
    try {
      await expect(guarded(uapiExchange(path, "get=1\n\n", 30), "the exchange giving up")).rejects.toThrow(
        "did not answer in time",
      );
      await guarded(closed.promise, "the socket being closed");
      expect(sockets.size).toBe(0);
    } finally {
      for (const socket of sockets) socket.destroy();
      await guarded(new Promise<void>((resolve) => server.close(() => resolve())), "the server closing");
      await rm(dir, { recursive: true, force: true });
    }
  },
  // The test's own limit, above the guards: the failure is then the guard's message.
  2 * GUARD_MS + 1_000,
);
