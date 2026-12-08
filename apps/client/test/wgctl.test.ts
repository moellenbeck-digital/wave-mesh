import { describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { keyToHex } from "@wave/crypto";
import {
  buildSetRequest,
  defaultSocketPath,
  hybridProbeRequest,
  parseDeviceState,
  parseErrno,
  uapiExchange,
  WgControl,
} from "../src/wgctl.ts";

const KEY = "xTIBA5rboUvnH4htodjb6e697QjLERt1NAB4mZqp8Dg=";
const PRIVATE = "yAnz5TF+lXXJte14tji3zlMNq+hd2rYUIgJBgB3fBmk=";

describe("parseDeviceState", () => {
  const response = [
    `private_key=${keyToHex(PRIVATE)}`,
    "listen_port=41641",
    `public_key=${keyToHex(KEY)}`,
    "endpoint=192.168.1.20:41641",
    "allowed_ip=100.64.0.2/32",
    "allowed_ip=fd7a:1:2::2/128",
    "persistent_keepalive_interval=25",
    "last_handshake_time_sec=1780000000",
    "rx_bytes=2048",
    "tx_bytes=1024",
    "errno=0",
    "",
    "",
  ].join("\n");

  test("reads the device", () => {
    const device = parseDeviceState(response);
    expect(device.listenPort).toBe(41641);
    expect(device.privateKey).toBe(PRIVATE);
  });

  test("reads the peer, converting keys back to base64", () => {
    const peer = parseDeviceState(response).peers[0];
    expect(peer?.publicKey).toBe(KEY);
    expect(peer?.endpoint).toBe("192.168.1.20:41641");
    expect(peer?.allowedIps).toEqual(["100.64.0.2/32", "fd7a:1:2::2/128"]);
    expect(peer?.persistentKeepalive).toBe(25);
    expect(peer?.rxBytes).toBe(2048);
  });

  test("treats an all-zero private key as unset", () => {
    expect(parseDeviceState(`private_key=${"0".repeat(64)}\nerrno=0\n\n`).privateKey).toBeUndefined();
  });

  test("reads a hybrid handshake (D17), and anything but true as classical", () => {
    expect(parseDeviceState(response).peers[0]?.hybrid).toBe(false);
    const hybrid = response.replace("rx_bytes", "hybrid=true\nrx_bytes");
    expect(parseDeviceState(hybrid).peers[0]?.hybrid).toBe(true);
  });

  test("handles a device without peers", () => {
    expect(parseDeviceState("listen_port=1\nerrno=0\n\n").peers).toEqual([]);
  });
});

describe("buildSetRequest", () => {
  test("writes keys as hex and terminates with a blank line", () => {
    const request = buildSetRequest({
      privateKey: PRIVATE,
      listenPort: 41641,
      upsert: [
        {
          publicKey: KEY,
          endpoint: "192.168.1.20:41641",
          allowedIps: ["100.64.0.2/32"],
          persistentKeepalive: 25,
        },
      ],
      remove: [],
    });
    expect(request).toBe(
      [
        "set=1",
        `private_key=${keyToHex(PRIVATE)}`,
        "listen_port=41641",
        `public_key=${keyToHex(KEY)}`,
        "endpoint=192.168.1.20:41641",
        "persistent_keepalive_interval=25",
        "replace_allowed_ips=true",
        "allowed_ip=100.64.0.2/32",
        "",
        "",
      ].join("\n"),
    );
  });

  test("replaces allowed IPs rather than appending to them", () => {
    const request = buildSetRequest({
      upsert: [{ publicKey: KEY, allowedIps: ["100.64.0.2/32"], persistentKeepalive: 25 }],
      remove: [],
    });
    expect(request).toContain("replace_allowed_ips=true");
  });

  // An upstream wireguard-go refuses the whole set over a key it does not
  // know; no line unless the caller asked for one.
  test("writes hybrid only when it is said, false included", () => {
    const base = { publicKey: KEY, allowedIps: ["100.64.0.2/32"], persistentKeepalive: 0 };
    expect(buildSetRequest({ upsert: [base], remove: [] })).not.toContain("hybrid");
    expect(buildSetRequest({ upsert: [{ ...base, hybrid: true }], remove: [] })).toContain("hybrid=true\n");
    expect(buildSetRequest({ upsert: [{ ...base, hybrid: false }], remove: [] })).toContain("hybrid=false\n");
  });

  test("emits removals", () => {
    const request = buildSetRequest({ upsert: [], remove: [KEY] });
    expect(request).toContain(`public_key=${keyToHex(KEY)}\nremove=true`);
  });
});

describe("parseErrno", () => {
  test("reads success and failure", () => {
    expect(parseErrno("errno=0\n\n")).toBe(0);
    expect(parseErrno("errno=-22\n\n")).toBe(-22);
  });

  test("reports a missing errno as a failure", () => {
    expect(parseErrno("garbage")).toBe(-1);
  });
});

describe("defaultSocketPath", () => {
  test("is a socket file where there are socket files", () => {
    expect(defaultSocketPath("wave0", "linux")).toBe("/var/run/wireguard/wave0.sock");
    expect(defaultSocketPath("utun7", "darwin")).toBe("/var/run/wireguard/utun7.sock");
  });

  test("is the pipe wireguard-go serves on Windows, under the admin-only prefix", () => {
    // Nothing else has to guard this: the prefix's ACL is what keeps an
    // unprivileged process from reconfiguring the tunnel.
    expect(defaultSocketPath("wave0", "win32")).toBe(
      "\\\\.\\pipe\\ProtectedPrefix\\Administrators\\WireGuard\\wave0",
    );
  });
});

describe("@t172 uapiExchange", () => {
  // A call that never returns would hold up every later netmap.
  test("gives up on a wireguard-go that does not answer", async () => {
    const path =
      process.platform === "win32"
        ? "\\\\.\\pipe\\wave-uapi-silent"
        : join(await mkdtemp(join(tmpdir(), "wave-uapi-")), "wg.sock");
    const open: Socket[] = [];
    const server = createServer((socket) => {
      socket.on("error", () => {});
      open.push(socket);
    });
    await new Promise<void>((resolve) => server.listen(path, resolve));
    // A watchdog of its own: without the timeout the call never returns, the
    // test runner's limit would skip `finally`, and the open server would keep
    // the whole run alive.
    let watchdog: ReturnType<typeof setTimeout> | undefined;
    const stuck = new Promise<never>((_, reject) => {
      watchdog = setTimeout(() => reject(new Error("still waiting for an answer after 2 s")), 2_000);
    });
    try {
      const call = uapiExchange(path, "get=1\n\n", 30);
      await expect(Promise.race([call, stuck])).rejects.toThrow("did not answer in time");
    } finally {
      clearTimeout(watchdog);
      for (const socket of open) socket.destroy();
      server.close();
    }
  });
});

describe("probeHybrid", () => {
  test("asks with the own key and update_only, so it can create nothing", () => {
    expect(hybridProbeRequest(KEY)).toBe(
      `set=1\npublic_key=${keyToHex(KEY)}\nupdate_only=true\nhybrid=false\n\n`,
    );
  });

  // A stand-in for wireguard-go that answers every request with one errno.
  const answering = async (errno: number) => {
    const path =
      process.platform === "win32"
        ? `\\\\.\\pipe\\wave-uapi-probe-${errno}`
        : join(await mkdtemp(join(tmpdir(), "wave-uapi-")), "wg.sock");
    const server = createServer((socket) => {
      socket.on("error", () => {});
      socket.on("data", () => socket.end(`errno=${errno}\n\n`));
    });
    await new Promise<void>((resolve) => server.listen(path, resolve));
    return { path, close: () => server.close() };
  };

  test("is capable where the fork answers errno 0", async () => {
    const uapi = await answering(0);
    try {
      const wg = new WgControl(uapi.path);
      expect(await wg.probeHybrid(KEY)).toBe(true);
      expect(wg.hybridCapable).toBe(true);
    } finally {
      uapi.close();
    }
  });

  test("is not where upstream refuses the key", async () => {
    const uapi = await answering(-22);
    try {
      const wg = new WgControl(uapi.path);
      expect(await wg.probeHybrid(KEY)).toBe(false);
      expect(wg.hybridCapable).toBe(false);
    } finally {
      uapi.close();
    }
  });
});
