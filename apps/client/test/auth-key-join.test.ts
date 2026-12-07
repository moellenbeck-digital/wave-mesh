import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateKeyPair } from "@wave/crypto";
import { Daemon, type DaemonOptions } from "../src/daemon.ts";
import { enrol } from "../src/engine.ts";
import { ensureProfile, loadProfiles } from "../src/state.ts";
import { signedNetmap } from "./fake-control.ts";

/**
 * A connector joins with a pre-auth key and nobody at a browser. On 07.12.2026
 * the control server's name did not resolve for a moment: `login --auth-key`
 * gave up on ENOTFOUND, the wave came back after the restart without its key,
 * and stood on "waiting-for-approval" with a link for good -- through restarts,
 * because the half-done enrolment was on the volume.
 */
const restore: Array<() => void> = [];
afterEach(() => {
  for (const fn of restore.splice(0)) fn();
});

const netmapKey = generateKeyPair("ed25519");
const fast = { minBackoffMs: 5, maxBackoffMs: 20, pollMs: 5 };

/** `fetch` that fails like an unresolvable name the first `failures` times. */
function resolverDownFor(failures: number, answer: () => unknown) {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls++;
    if (calls <= failures) {
      throw Object.assign(new Error("getaddrinfo ENOTFOUND wave.example.com"), { code: "ENOTFOUND" });
    }
    return Response.json(answer());
  }) as unknown as typeof fetch;
  restore.push(() => {
    globalThis.fetch = original;
  });
  return { calls: () => calls };
}

describe("enrolling with a pre-auth key", () => {
  test("a name that does not resolve is waited out, not reported as a typo", async () => {
    const statePath = join(await mkdtemp(join(tmpdir(), "wave-key-")), "state.json");
    const profile = await ensureProfile(statePath, "https://wave.example.com");
    const fetches = resolverDownFor(3, () => ({
      status: "authorized",
      nodeId: "n_1",
      netmap: signedNetmap(netmapKey, { nodeKey: profile.nodeKey.publicKey }),
      netmapPublicKey: netmapKey.publicKey,
    }));
    const lines: string[] = [];
    const links: string[] = [];

    const { state } = await enrol(
      profile,
      statePath,
      (line) => lines.push(line),
      (url) => links.push(url),
      "key_1",
      fast,
    );

    expect(state.nodeId).toBe("n_1");
    expect(fetches.calls()).toBe(4);
    expect(lines.filter((line) => line.startsWith("control server not reachable"))).toHaveLength(3);
    expect(links).toEqual([]);
  });

  test("without a key the same name is a typo, and reported at once", async () => {
    const statePath = join(await mkdtemp(join(tmpdir(), "wave-key-")), "state.json");
    const profile = await ensureProfile(statePath, "https://wave.example.com");
    resolverDownFor(3, () => ({}));
    await expect(enrol(profile, statePath, () => {}, undefined, undefined, fast)).rejects.toThrow(
      /ENOTFOUND/,
    );
  });

  test("a server that asks for a browser despite the key is an error, never a link", async () => {
    const statePath = join(await mkdtemp(join(tmpdir(), "wave-key-")), "state.json");
    const profile = await ensureProfile(statePath, "https://wave.example.com");
    resolverDownFor(0, () => ({ status: "pending", authUrl: "https://x/authorize", pollSecret: "s" }));
    const links: string[] = [];
    await expect(
      enrol(
        profile,
        statePath,
        () => {},
        (url) => links.push(url),
        "key_1",
        fast,
      ),
    ).rejects.toThrow(/pre-auth key/);
    expect(links).toEqual([]);
  });
});

type Attempt = { authKey?: string; signal?: AbortSignal };

/** A daemon whose tunnels wait for a browser without a key and come up with one. */
async function daemonWith(join?: DaemonOptions["join"]) {
  const statePath = `${await mkdtemp(`${tmpdir()}/wave-join-`)}/state.json`;
  const attempts: Attempt[] = [];
  const daemon = new Daemon({
    statePath,
    log: () => {},
    link: { remove: async () => {} } as never,
    join,
    bringUp: (async (options: Attempt & { onAuthUrl?: (url: string) => void }) => {
      attempts.push({ authKey: options.authKey, signal: options.signal });
      if (!options.authKey) {
        options.onAuthUrl?.("https://wave.example.com/machine/authorize?request=r_1");
        // Waits for a human, until the attempt is called off.
        await new Promise<void>((_, reject) => {
          options.signal?.addEventListener("abort", () =>
            reject(Object.assign(new Error("aborted"), { name: "AbortError" })),
          );
        });
      }
      return {
        state: { controlUrl: "https://wave.example.com" },
        linkName: "wave0",
        currentNetmap: () => undefined,
        snapshot: async () => undefined,
        stop: async () => {},
      };
    }) as unknown as DaemonOptions["bringUp"],
  });
  return { daemon, attempts, statePath };
}

async function until(check: () => boolean | Promise<boolean>): Promise<void> {
  for (let i = 0; i < 400; i++) {
    if (await check()) return;
    await Bun.sleep(5);
  }
  throw new Error("condition never held");
}

describe("the daemon and a pre-auth key", () => {
  test("a login with the key ends an attempt that waits for a browser, and comes up", async () => {
    const { daemon, attempts } = await daemonWith();
    // What a restart without the key does: the wave comes up and waits.
    void daemon.login("https://wave.example.com");
    await until(async () => (await daemon.status()).profiles[0]?.state === "waiting-for-approval");

    await daemon.login("https://wave.example.com", "key_1");

    const status = (await daemon.status()).profiles[0];
    expect(status?.state).toBe("up");
    expect(status?.authUrl).toBeNull();
    expect(attempts.map((attempt) => attempt.authKey)).toEqual([undefined, "key_1"]);
    expect(attempts[0]?.signal?.aborted).toBe(true);
  });

  test("a login without a key leaves an attempt with one alone", async () => {
    const { daemon, attempts } = await daemonWith({
      controlUrl: "https://wave.example.com",
      authKey: "key_1",
    });
    await daemon.join();
    await daemon.login("https://wave.example.com");
    await daemon.login("https://wave.example.com");
    expect(attempts.map((attempt) => attempt.authKey)).toEqual(["key_1"]);
  });

  test("--join writes the enrolment, and every start of it carries the key", async () => {
    const { daemon, attempts, statePath } = await daemonWith({
      controlUrl: "https://wave.example.com/",
      authKey: "key_1",
    });
    await daemon.join();
    expect((await loadProfiles(statePath)).map((profile) => profile.controlUrl)).toEqual([
      "https://wave.example.com",
    ]);

    // `up` at the start -- no login, no key on the call, and still no browser.
    await daemon.up();
    await until(async () => (await daemon.status()).profiles[0]?.state === "up");
    expect(attempts.map((attempt) => attempt.authKey)).toEqual(["key_1"]);
  });

  test("--join leaves an enrolment that is already there as it is", async () => {
    const { daemon, statePath } = await daemonWith({ controlUrl: "https://wave.example.com", authKey: "k" });
    const before = await ensureProfile(statePath, "https://wave.example.com");
    await daemon.join();
    const after = await loadProfiles(statePath);
    expect(after).toHaveLength(1);
    expect(after[0]?.machineKey.publicKey).toBe(before.machineKey.publicKey);
  });

  test("the key is for the wave --join names, not for another one", async () => {
    const { daemon, attempts, statePath } = await daemonWith({
      controlUrl: "https://wave.example.com",
      authKey: "key_1",
    });
    await ensureProfile(statePath, "https://other.example.com");
    void daemon.up();
    await until(() => attempts.length === 1);
    expect(attempts[0]?.authKey).toBeUndefined();
    await daemon.down();
  });
});
