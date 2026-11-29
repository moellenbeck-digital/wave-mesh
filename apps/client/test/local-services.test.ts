import { afterEach, expect, test } from "bun:test";
import { connect, createServer, type Socket } from "node:net";
import { Netmap } from "@wave/proto";
import { LocalServiceListeners, localServiceAllowed, localServiceTarget } from "../src/local-services.ts";

const cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn();
});
const peer = {
  id: "peer",
  nodeKey: `${"A".repeat(43)}=`,
  discoKey: `${"B".repeat(43)}=`,
  hostname: "peer",
  dnsName: "peer.wave.internal",
  ipv4: "10.64.0.2",
  ipv6: "fd7a::2",
  allowedIps: ["10.64.0.2/32", "fd7a::2/128"],
  candidates: [],
  online: true,
  keyExpiresAt: null,
};
const map = () =>
  Netmap.parse({
    version: 1,
    waveId: "wave-one",
    issuedAt: "2026-11-28T10:00:00Z",
    self: {
      ...peer,
      id: "self",
      ipv4: "10.64.0.1",
      ipv6: "fd7a::1",
      allowedIps: ["10.64.0.1/32", "fd7a::1/128"],
      addresses: ["10.64.0.1/32"],
    },
    peers: [peer],
    services: [
      {
        name: "app",
        dnsName: "app.wave.internal",
        ipv4: "127.0.0.1",
        ipv6: "::1",
        viaNodeId: "self",
        url: "http://app.wave.internal",
      },
    ],
    dns: { suffix: "wave.internal", routes: [], upstream: [] },
    relays: [],
  });

test("private targets stay on loopback and preserve explicit ports", () => {
  for (const url of ["http://localhost:3000", "https://127.0.0.1:443", "http://[::1]:8080"])
    expect(localServiceTarget(url)).not.toBeNull();
  for (const url of [
    "http://192.168.1.2:80",
    "http://example.com:80",
    "http://169.254.169.254:80",
    "http://localhost",
    "http://localhost:80/path",
    "http://user:pass@localhost:80",
  ])
    expect(localServiceTarget(url)).toBeNull();
});

test("a peer must belong to this wave and match the signed service/port rule", () => {
  const netmap = map();
  expect(localServiceAllowed(netmap, "10.64.0.2", "127.0.0.1")).toBe(true);
  expect(localServiceAllowed(netmap, "10.65.0.2", "127.0.0.1")).toBe(false);
  expect(localServiceAllowed(netmap, "192.168.1.2", "127.0.0.1")).toBe(false);
  netmap.packetFilter = [];
  expect(localServiceAllowed(netmap, "10.64.0.2", "127.0.0.1")).toBe(false);
  netmap.packetFilter = [
    {
      src: ["10.64.0.2/32", "fd7a::2/128"],
      dst: ["127.0.0.1/32", "::1/128"],
      ports: [{ proto: "tcp", from: 80, to: 80 }],
    },
  ];
  expect(localServiceAllowed(netmap, "10.64.0.2", "127.0.0.1")).toBe(true);
  expect(localServiceAllowed(netmap, "fd7a:0:0:0:0:0:0:2", "::1")).toBe(true);
  expect(localServiceAllowed(netmap, "10.64.0.2", "127.0.0.1", 443)).toBe(false);
  expect(localServiceAllowed(netmap, "10.64.0.2", "10.64.0.1")).toBe(false);
});

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}
async function socket(port: number, host = "127.0.0.1"): Promise<Socket> {
  const client = connect({ host, port });
  client.on("error", () => {});
  cleanup.push(() => {
    client.destroy();
  });
  await new Promise<void>((resolve, reject) => {
    client.once("connect", resolve);
    client.once("error", reject);
  });
  return client;
}

test("real IPv4/IPv6 sockets proxy loopback bytes and revoke open streams on a policy change", async () => {
  const upstreams = new Set<Socket>();
  const backend = createServer((client) => {
    upstreams.add(client);
    client.pipe(client);
    client.on("close", () => upstreams.delete(client));
  });
  await new Promise<void>((resolve) => backend.listen(0, "127.0.0.1", resolve));
  cleanup.push(async () => {
    for (const socket of upstreams) socket.destroy();
    await new Promise<void>((resolve) => backend.close(() => resolve()));
  });
  const port = await freePort();
  const proxy = new LocalServiceListeners(() => {}, port);
  cleanup.push(() => proxy.close());
  const netmap = map();
  const remote = netmap.peers[0];
  if (!remote) throw new Error("missing fixture peer");
  remote.allowedIps = ["127.0.0.1/32", "::1/128"];
  await proxy.reconcile(
    [{ name: "app", localUrl: `http://localhost:${(backend.address() as { port: number }).port}` }],
    netmap,
  );
  expect(proxy.states[0]?.state).toBe("listening");
  for (const host of ["127.0.0.1", "::1"]) {
    const client = await socket(port, host);
    const data = new Promise<string>((resolve) => client.once("data", (data) => resolve(data.toString())));
    client.write("unchanged Host and bytes");
    expect(await data).toBe("unchanged Host and bytes");
  }
  netmap.packetFilter = [];
  proxy.policy(netmap);
  await Bun.sleep(20);
  expect(upstreams.size).toBe(0);
  const denied = await socket(port);
  await new Promise<void>((resolve) => denied.once("close", resolve));
  expect(upstreams.size).toBe(0);
  // A withdrawn address must refuse new connections immediately, even while
  // interface reconciliation has not yet closed the old listening socket.
  netmap.packetFilter = undefined;
  netmap.services = [];
  proxy.policy(netmap);
  const withdrawn = await socket(port);
  await new Promise<void>((resolve) => withdrawn.once("close", resolve));
  expect(upstreams.size).toBe(0);
  await proxy.reconcile([], netmap);
  expect(proxy.states).toEqual([]);
  expect(
    await new Promise<boolean>((resolve) => {
      const attempt = connect({ host: "127.0.0.1", port });
      attempt.on("error", () => resolve(true));
      attempt.on("connect", () => {
        attempt.destroy();
        resolve(false);
      });
    }),
  ).toBe(true);
}, 10_000);
