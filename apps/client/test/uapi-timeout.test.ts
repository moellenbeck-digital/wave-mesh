import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { uapiExchange } from "../src/wgctl.ts";

test("an unresponsive UAPI cannot leave status collection pending forever", async () => {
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
  // Its own guard: without the timeout this would hang, and `finally` never run.
  let guard: ReturnType<typeof setTimeout> | undefined;
  const hung = new Promise<never>((_, reject) => {
    guard = setTimeout(() => reject(new Error("the exchange never ended")), 2_000);
  });
  try {
    await expect(Promise.race([uapiExchange(path, "get=1\n\n", 30), hung])).rejects.toThrow(
      "did not answer in time",
    );
    await closed.promise;
    expect(sockets.size).toBe(0);
  } finally {
    clearTimeout(guard);
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
  }
});
