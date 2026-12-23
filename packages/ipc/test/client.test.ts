import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectFailure, DAEMON_CLOSED, DaemonClient } from "../src/client.ts";
import { encodeMessage, LineReader, MAX_REQUEST_LINE, type Request } from "../src/protocol.ts";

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

test("a reader stops at a line that never ends, and keeps nothing of it", () => {
  const reader = new LineReader(1000);
  expect(reader.push('{"command":"status"}\n')).toEqual(['{"command":"status"}']);
  for (let sent = 0; sent < 900; sent += 100) expect(reader.push("x".repeat(100))).toEqual([]);
  expect(reader.overflowed).toBe(false);
  expect(reader.push("x".repeat(200))).toEqual([]);
  expect(reader.overflowed).toBe(true);
  // Done for good: what follows is not read, a well-formed line included.
  expect(reader.push('\n{"command":"status"}\n')).toEqual([]);
});

test("a line too long is too long in one piece as well", () => {
  const reader = new LineReader(1000);
  expect(reader.push(`${"x".repeat(2000)}\n`)).toEqual([]);
  expect(reader.overflowed).toBe(true);
});

test("the limit a daemon reads requests under is the default, and no request is near it", () => {
  const reader = new LineReader();
  const login = encodeMessage({ command: "login", controlUrl: `https://${"a".repeat(2000)}.example.com` });
  expect(reader.push(login)).toHaveLength(1);
  expect(reader.push("x".repeat(MAX_REQUEST_LINE + 1))).toEqual([]);
  expect(reader.overflowed).toBe(true);
});

test("a status of a thousand peers passes the client's limit", async () => {
  const peers = Array.from({ length: 1000 }, (_, index) => ({
    hostname: `device-${index}`,
    dnsName: `device-${index}.wave.example.com`,
    ipv4: `10.64.${index % 250}.1`,
    ipv6: `fd7a::${index.toString(16)}`,
    services: Array.from({ length: 20 }, (_, n) => ({
      name: `service-${n}`,
      dnsName: `service-${n}.wave.example.com`,
      ipv4: `10.64.${index % 250}.${n + 2}`,
      url: `https://service-${n}.wave.example.com`,
    })),
  }));
  const big = {
    type: "status",
    status: { profiles: [{ controlUrl: "https://control.example.com", state: "up", peers }], events: [] },
  };
  const client = await fixture((socket) => socket.write(encodeMessage(big)));
  const reply = await client.request({ command: "status" }, 5000);
  if (reply.type !== "status")
    throw new Error(`expected a status, got ${JSON.stringify(reply).slice(0, 200)}`);
  expect(reply.status.profiles[0]?.peers).toHaveLength(1000);
});

test("a response that never ends retires the channel instead of filling memory", async () => {
  const client = await fixture((socket) => {
    // 33 MiB without a newline, in pieces as a socket would deliver them.
    const piece = "x".repeat(1024 * 1024);
    for (let sent = 0; sent < 33; sent++) socket.write(piece);
  });
  const reply = await client.request({ command: "status" }, 10_000);
  expect(reply).toEqual({
    type: "error",
    message: "the daemon sent a line too long to be a response",
    notice: null,
  });
}, 20_000);

test("a pipe that turns the account away is denied, not silent; one nobody serves is no daemon", () => {
  expect(connectFailure("EACCES")).toBe("denied");
  // What Windows says where a unix socket says EACCES.
  expect(connectFailure("EPERM")).toBe("denied");
  expect(connectFailure("ENOENT")).toBe("no-daemon");
  expect(connectFailure("ECONNREFUSED")).toBe("unreachable");
});
