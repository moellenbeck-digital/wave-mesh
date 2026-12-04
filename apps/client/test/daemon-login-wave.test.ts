import { describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Daemon, type DaemonOptions, withWave } from "../src/daemon.ts";
import { ensureProfile } from "../src/state.ts";

/** @t183 `login` with a `waveId` puts it on the approval link the status shows. */

const AUTH = "https://control.example/machine/authorize?request=r_1";

async function daemonAsking(): Promise<{ daemon: Daemon; finish: () => void }> {
  const statePath = join(await mkdtemp(join(tmpdir(), "wave-login-wave-")), "state.json");
  await ensureProfile(statePath, "http://c.example");
  let finish = () => {};
  const daemon = new Daemon({
    statePath,
    log: () => {},
    link: { remove: async () => {} } as never,
    // Like the engine: the link is announced, then the attempt waits for a human.
    bringUp: (async (options: { onAuthUrl?: (url: string) => void }) => {
      options.onAuthUrl?.(AUTH);
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      return {
        state: { controlUrl: "http://c.example" },
        linkName: "wave0",
        currentNetmap: () => undefined,
        snapshot: async () => undefined,
        stop: async () => {},
      };
    }) as unknown as DaemonOptions["bringUp"],
  });
  return { daemon, finish: () => finish() };
}

async function waitingStatus(daemon: Daemon) {
  for (let i = 0; i < 200; i++) {
    const profile = (await daemon.status()).profiles[0];
    if (profile?.authUrl) return profile;
    await Bun.sleep(5);
  }
  throw new Error("no approval link appeared");
}

describe("@t183 login with a waveId", () => {
  test("@t183 the link carries the wave, URL-encoded, and the status says which", async () => {
    const { daemon, finish } = await daemonAsking();
    const login = daemon.login("http://c.example", undefined, false, "w_a&b=c d");

    const profile = await waitingStatus(daemon);
    const url = new URL(profile.authUrl ?? "");
    expect(url.searchParams.get("request")).toBe("r_1");
    expect(url.searchParams.get("wave")).toBe("w_a&b=c d");
    expect(profile.authUrl).toContain("wave=w_a%26b%3Dc+d");
    expect(profile.waveId).toBe("w_a&b=c d");

    finish();
    await login;
  });

  test("@t183 without a waveId the link is exactly what the server gave", async () => {
    const { daemon, finish } = await daemonAsking();
    const login = daemon.login("http://c.example");

    const profile = await waitingStatus(daemon);
    expect(profile.authUrl).toBe(AUTH);
    expect(profile.waveId).toBeUndefined();

    finish();
    await login;
  });
});

describe("@t183 withWave", () => {
  test("@t183 adds the parameter and keeps the rest", () => {
    expect(withWave(AUTH, "w_1")).toBe(`${AUTH}&wave=w_1`);
  });
  test("@t183 replaces a wave the link already had", () => {
    expect(withWave(`${AUTH}&wave=w_old`, "w_new")).toBe(`${AUTH}&wave=w_new`);
  });
  test("@t183 leaves the link alone without a wave, or when it is not a URL", () => {
    expect(withWave(AUTH, undefined)).toBe(AUTH);
    expect(withWave(AUTH, "")).toBe(AUTH);
    expect(withWave("nonsense", "w_1")).toBe("nonsense");
  });
});
