import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { connect, createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { adminPipePath } from "@wave/ipc";
import { Daemon } from "../src/daemon.ts";
import {
  callerCheckFor,
  defaultGetsockopt,
  handleOf,
  peerUid,
  uidFromPeerCred,
  unixCaller,
} from "../src/peer.ts";
import type { Updater } from "../src/update.ts";

/**
 * @t184 Changing how updates work is root's. With the socket open to a group of
 * ordinary accounts (macOS, Windows) the daemon asks who is calling, and a
 * caller it cannot place gets the status and a refusal. Installing the release
 * the daemon picks itself is free for everyone who may use the socket.
 */

const cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const fn of cleanup.splice(0)) await fn();
});

/** An updater that only records what it was asked to do. */
function fakeUpdater() {
  const calls: string[] = [];
  const updater = {
    status: () => ({ version: "1.2.3" }),
    configure: async (settings: unknown) => {
      calls.push(`configure ${JSON.stringify(settings)}`);
    },
    installNow: async () => {
      calls.push("install");
      return null;
    },
    stop: () => {},
  };
  return { calls, updater: updater as unknown as Updater };
}

type Check = (socket: Socket) => Promise<boolean | null>;

async function daemonWith(callerCheck: Check | null | undefined) {
  const dir = await mkdtemp(join(tmpdir(), "wave-admin-"));
  const { calls, updater } = fakeUpdater();
  const logs: string[] = [];
  const daemon = new Daemon({
    statePath: join(dir, "state.json"),
    controlSocketPath: join(dir, "waved.sock"),
    log: (message) => logs.push(message),
    updater,
    ...(callerCheck === undefined ? {} : { callerCheck }),
  });
  const path = await daemon.listen();
  cleanup.push(() => daemon.stop());
  return { path, calls, logs };
}

/** One request, one answer, straight off the wire so no schema gets between. */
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

describe("@t184 update settings need root or an Administrator where the socket is a group's", () => {
  const requests: Array<[string, Record<string, unknown>]> = [
    ["a channel change", { command: "update", channel: "insiders" }],
    ["handing the channel back to the servers", { command: "update", channel: null }],
    ["switching automatic updates", { command: "update", autoUpdate: false }],
  ];

  for (const [name, request] of requests) {
    test(`@t184 ${name} by someone else is refused, with the status and the reason`, async () => {
      const { path, calls, logs } = await daemonWith(async () => false);
      const answer = await ask(path, request);
      expect(answer.type).toBe("update");
      expect(noticeOf(answer)).toBe("update-admin-only");
      expect(String(answer.message)).toContain("root or an Administrator");
      expect(answer.update).toEqual({ version: "1.2.3" });
      // Nothing was changed, nothing was installed.
      expect(calls).toEqual([]);
      expect(logs.join("\n")).toContain("update refused");
    });
  }

  test("@t184 a caller that cannot be told is refused too (fail closed)", async () => {
    const unknown = await daemonWith(async () => null);
    expect(noticeOf(await ask(unknown.path, { command: "update", autoUpdate: false }))).toBe(
      "update-admin-only",
    );
    expect(unknown.calls).toEqual([]);

    const broken = await daemonWith(async () => {
      throw new Error("OpenProcess failed");
    });
    expect(noticeOf(await ask(broken.path, { command: "update", channel: "stable" }))).toBe(
      "update-admin-only",
    );
    expect(broken.calls).toEqual([]);
  });

  test("@t184 root or an Administrator installs and configures as before", async () => {
    const { path, calls } = await daemonWith(async () => true);
    const configured = await ask(path, { command: "update", channel: "insiders", autoUpdate: true });
    expect(noticeOf(configured)).toBeUndefined();
    const installed = await ask(path, { command: "update", install: true });
    expect(installed.type).toBe("update");
    expect(noticeOf(installed)).toBeUndefined();
    expect(calls).toEqual(['configure {"channel":"insiders","autoUpdate":true}', "install"]);
  });

  test("@t184 installing what the daemon picks is free for everyone, settings in the same request are not", async () => {
    const { path, calls } = await daemonWith(async () => false);
    const installed = await ask(path, { command: "update", install: true });
    expect(installed.type).toBe("update");
    expect(noticeOf(installed)).toBeUndefined();
    expect(calls).toEqual(["install"]);
    const mixed = await ask(path, { command: "update", install: true, channel: "develop" });
    expect(noticeOf(mixed)).toBe("update-admin-only");
    expect(calls).toEqual(["install"]);
  });

  test("@t184 an install needs no answer to who is calling", async () => {
    const { path, calls } = await daemonWith(async () => {
      throw new Error("OpenProcess failed");
    });
    expect(noticeOf(await ask(path, { command: "update", install: true }))).toBeUndefined();
    expect(calls).toEqual(["install"]);
  });

  test("@t184 reading the update status stays free for everyone", async () => {
    const { path, calls } = await daemonWith(async () => false);
    const answer = await ask(path, { command: "update" });
    expect(answer.type).toBe("update");
    expect(noticeOf(answer)).toBeUndefined();
    expect(answer.update).toEqual({ version: "1.2.3" });
    expect(calls).toEqual([]);
  });

  test("@t184 no check at all (Linux): the socket's group decides, as it always did", async () => {
    const { path, calls } = await daemonWith(null);
    expect(noticeOf(await ask(path, { command: "update", install: true }))).toBeUndefined();
    expect(calls).toEqual(["install"]);
  });

  test("@t184 left to itself the daemon asks on macOS and Windows and on nothing else", () => {
    expect(callerCheckFor("linux")).toBeNull();
    expect(callerCheckFor("freebsd")).toBeNull();
    expect(callerCheckFor("darwin")).toBeFunction();
    expect(callerCheckFor("win32")).toBeFunction();
  });

  test("@t184 the default on this machine does not stand between a Linux user and update", async () => {
    // process.platform is linux in CI; the daemon built without a check there
    // must behave exactly as before.
    if (process.platform !== "linux") return;
    const { path, calls } = await daemonWith(undefined);
    expect(noticeOf(await ask(path, { command: "update", install: true }))).toBeUndefined();
    expect(calls).toEqual(["install"]);
  });
});

describe("@t184 finding out who is calling: unix", () => {
  /** What the kernel writes for a peer with this uid. */
  const answerWith = (platform: "darwin" | "linux", uid: number, version = 0) => {
    const bytes = new Uint8Array(platform === "darwin" ? 76 : 12);
    const view = new DataView(bytes.buffer);
    // xucred: version, uid. ucred: pid, uid, gid. Either way the uid is word two.
    view.setUint32(0, platform === "darwin" ? version : 4242, true);
    view.setUint32(4, uid, true);
    return bytes;
  };

  /** A connected socket, whose descriptor is a real one. */
  async function connected(): Promise<{ server: Socket; close: () => void }> {
    const dir = await mkdtemp(join(tmpdir(), "wave-peer-"));
    const path = join(dir, "s.sock");
    const accepted = Promise.withResolvers<Socket>();
    const listener = createServer((socket) => accepted.resolve(socket));
    await new Promise<void>((resolve) => listener.listen(path, resolve));
    const client = connect(path);
    const server = await accepted.promise;
    return {
      server,
      close: () => {
        client.destroy();
        server.destroy();
        listener.close();
      },
    };
  }

  test("@t184 the uid is the second word of what the kernel answers", () => {
    expect(uidFromPeerCred("darwin", answerWith("darwin", 501))).toBe(501);
    expect(uidFromPeerCred("darwin", answerWith("darwin", 0))).toBe(0);
    expect(uidFromPeerCred("linux", answerWith("linux", 1000))).toBe(1000);
    // A structure version that is not the one this reads is not to be trusted.
    expect(uidFromPeerCred("darwin", answerWith("darwin", 0, 1))).toBeNull();
    expect(uidFromPeerCred("darwin", new Uint8Array(4))).toBeNull();
  });

  test("@t184 root is an admin, a standard account is not, a failed call is neither", async () => {
    const { server, close } = await connected();
    cleanup.push(close);
    expect(handleOf(server)).toBeGreaterThan(0);
    // unixCaller takes the system call as a promise or a function; a promise
    // that resolves later is what the real one is.
    const resolved = (uid: number) =>
      Promise.resolve((_fd: number, _level: number, _option: number, out: Uint8Array) => {
        out.set(answerWith("darwin", uid));
        return 0;
      });
    expect(await unixCaller(server, "darwin", resolved(0))).toBe(true);
    expect(await unixCaller(server, "darwin", resolved(501))).toBe(false);
    expect(await unixCaller(server, "darwin", () => -1)).toBeNull();
    expect(
      await unixCaller(server, "darwin", () => {
        throw new Error("no libc");
      }),
    ).toBeNull();
    expect(await unixCaller(server, "darwin", Promise.reject(new Error("dlopen failed")))).toBeNull();
  });

  test("@t184 a socket without a descriptor cannot be placed", async () => {
    const stranger = { _handle: {} } as unknown as Socket;
    expect(handleOf(stranger)).toBeNull();
    expect(peerUid(stranger, "darwin", () => 0)).toBeNull();
    expect(await unixCaller(stranger, "darwin", () => 0)).toBeNull();
  });

  test("@t184 the real system call returns this process's own uid (Linux stands in for macOS)", async () => {
    if (process.platform !== "linux") return;
    const { server, close } = await connected();
    cleanup.push(close);
    const uid = peerUid(server, "linux", await defaultGetsockopt("linux"));
    expect(uid).toBe(process.getuid?.() ?? -1);
  });
});

describe("@t184 finding out who is calling: Windows", () => {
  /** A daemon on real pipes; `setDacl` null leaves the ACLs to Windows. */
  async function onPipes(setDacl: ((path: string) => void) | null) {
    const dir = await mkdtemp(join(tmpdir(), "wave-admin-"));
    const { calls, updater } = fakeUpdater();
    const logs: string[] = [];
    const daemon = new Daemon({
      statePath: join(dir, "state.json"),
      controlSocketPath: `\\\\.\\pipe\\wave-test-${process.pid}-${Math.random().toString(36).slice(2)}`,
      log: (message) => logs.push(message),
      updater,
      ...(setDacl ? { pipeNative: { groupSid: () => null, setDacl } } : {}),
    });
    const path = await daemon.listen();
    cleanup.push(() => daemon.stop());
    return { path, calls, logs };
  }
  const install = { command: "update", autoUpdate: true };

  test("@t184 the shared pipe never says who is an Administrator", async () => {
    expect(await callerCheckFor("win32")?.({} as Socket)).toBeNull();
  });

  test.if(process.platform === "win32")("@t184 whoever is let into the second pipe may", async () => {
    // The ACL is left out, or this would need an elevated test run.
    const { path, calls } = await onPipes(() => {});
    expect(noticeOf(await ask(path, install))).toBe("update-admin-only");
    expect(calls).toEqual([]);
    expect(noticeOf(await ask(adminPipePath(path), install))).toBeUndefined();
    expect(calls).toEqual(['configure {"autoUpdate":true}']);
  });

  test.if(process.platform === "win32")("@t184 and Windows lets in only who is elevated", async () => {
    const { path, calls, logs } = await onPipes(null);
    expect(logs.join("\n")).not.toContain("no control pipe for Administrators");
    const elevated = Bun.spawnSync(["net", "session"], { stdout: "ignore", stderr: "ignore" }).exitCode === 0;
    const answer = ask(adminPipePath(path), install);
    if (elevated) await answer;
    else await expect(answer).rejects.toThrow();
    expect(calls).toEqual(elevated ? ['configure {"autoUpdate":true}'] : []);
  });

  test.if(process.platform === "win32")("@t184 without its ACL the second pipe is not there", async () => {
    const { path, logs } = await onPipes(() => {
      throw new Error("SetSecurityInfo returned 5");
    });
    expect(logs.join("\n")).toContain("no control pipe for Administrators");
    await expect(ask(adminPipePath(path), install)).rejects.toThrow();
    expect(noticeOf(await ask(path, install))).toBe("update-admin-only");
  });
});
