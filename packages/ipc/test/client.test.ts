import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DAEMON_CLOSED, DaemonClient } from "../src/client.ts";
import { encodeMessage, LineReader, type Request } from "../src/protocol.ts";

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function fixture(handle: (socket: Socket, request: Request) => void) {
  const dir = await mkdtemp(join(tmpdir(), "wave-ipc-"));
  const path = join(dir, "s");
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    socket.setEncoding("utf8");
    const reader = new LineReader();
    socket.on("data", (chunk: string) => {
      for (const line of reader.push(chunk)) handle(socket, JSON.parse(line));
    });
  });
  await new Promise<void>((resolve) => server.listen(path, resolve));
  const client = await DaemonClient.connect(path);
  if (!client) throw new Error("fixture socket did not open");
  cleanups.push(async () => {
    client.close();
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
  });
  return client;
}

const status = { type: "status", status: { profiles: [], events: [] } };

test("simultaneous watch calls share one stream and retain the latest subscriber", async () => {
  let watches = 0;
  const got = Promise.withResolvers<void>();
  const client = await fixture((socket, request) => {
    if (request.command === "watch") {
      watches++;
      socket.write(encodeMessage(status));
    }
  });
  let obsolete = 0;
  await Promise.all([client.watch(() => obsolete++), client.watch(() => got.resolve())]);
  await got.promise;
  expect(watches).toBe(1);
  expect(obsolete).toBe(0);
});

test("a push cannot complete a command on a watching client", async () => {
  let stream: Socket | undefined;
  const subscribed = Promise.withResolvers<void>();
  const client = await fixture((socket, request) => {
    if (request.command === "watch") {
      stream = socket;
      subscribed.resolve();
    } else if (request.command === "certs") {
      stream?.write(encodeMessage(status));
      setTimeout(() => socket.write(encodeMessage({ type: "certs", certs: [] })), 30);
    }
  });
  let pushes = 0;
  await client.watch(() => pushes++);
  await subscribed.promise;
  expect(await client.request({ command: "certs" }, 1000)).toEqual({ type: "certs", certs: [] });
  expect(pushes).toBe(1);
});

test("concurrent commands are sent in order, with one response in flight", async () => {
  let active = 0;
  let peak = 0;
  const commands: string[] = [];
  const client = await fixture((socket, request) => {
    commands.push(request.command);
    peak = Math.max(peak, ++active);
    setTimeout(
      () => {
        active--;
        socket.write(encodeMessage(request.command === "certs" ? { type: "certs", certs: [] } : status));
      },
      request.command === "certs" ? 30 : 0,
    );
  });
  const replies = await Promise.all([
    client.request({ command: "certs" }, 1000),
    client.request({ command: "status" }, 1000),
  ]);
  expect(replies.map((reply) => reply.type)).toEqual(["certs", "status"]);
  expect(commands).toEqual(["certs", "status"]);
  expect(peak).toBe(1);
});

test("a timeout retires the socket so a late reply cannot answer the next command", async () => {
  const commands: string[] = [];
  const client = await fixture((socket, request) => {
    commands.push(request.command);
    setTimeout(() => {
      if (!socket.destroyed) socket.write(encodeMessage(status));
    }, 60);
  });
  const first = client.request({ command: "status" }, 10);
  const second = client.request({ command: "certs" }, 1000);
  const replies = await Promise.all([first, second]);
  expect(replies.every((reply) => reply.type === "error")).toBe(true);
  expect(commands).toEqual(["status"]);
  expect(replies[0]).toEqual(replies[1]);
});

test("closing a client resolves pending commands immediately", async () => {
  const client = await fixture(() => {});
  const pending = client.request({ command: "status" }, 1000);
  client.close();
  expect(await pending).toEqual({ type: "error", message: DAEMON_CLOSED, notice: null });
});

test("a lost watch stream also retires the command channel", async () => {
  const ended = Promise.withResolvers<void>();
  const client = await fixture((socket, request) => {
    if (request.command === "watch") {
      socket.destroy();
      ended.resolve();
    }
  });
  await client.watch(() => {});
  await ended.promise;
  await Bun.sleep(20);
  expect((await client.request({ command: "status" }, 100)).type).toBe("error");
});

test("malformed JSON closes the channel instead of throwing from the socket callback", async () => {
  const client = await fixture((socket) => socket.write("not JSON\n"));
  const reply = await client.request({ command: "status" }, 1000);
  expect(reply.type).toBe("error");
});
