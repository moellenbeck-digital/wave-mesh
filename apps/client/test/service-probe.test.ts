import { expect, test } from "bun:test";
import { createServer } from "node:net";
import { probeService } from "../src/service-probe.ts";

test("local diagnosis establishes a connection without sending application bytes", async () => {
  let bytes = 0;
  const server = createServer((socket) =>
    socket.on("data", (data) => {
      bytes += data.length;
    }),
  );
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  try {
    expect(await probeService(`http://localhost:${port}`, "private")).toEqual({
      state: "reachable",
      detail: null,
    });
    expect(bytes).toBe(0);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  expect((await probeService(`http://127.0.0.1:${port}`, "private")).state).toBe("failed");
});

test("diagnosis refuses metadata targets and private targets outside loopback", async () => {
  expect((await probeService("http://169.254.169.254:80", "public")).state).toBe("failed");
  expect((await probeService("http://192.168.1.1:80", "private")).state).toBe("failed");
});
