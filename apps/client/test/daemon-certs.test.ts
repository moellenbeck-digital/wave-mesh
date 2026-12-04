import { afterEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateKeyPair } from "@wave/crypto";
import { englishText } from "@wave/ipc";
import { Daemon } from "../src/daemon.ts";
import { loadProfiles, type Profile, saveProfiles } from "../src/state.ts";
import { type FakeControl, fakeControl } from "./fake-control.ts";

/**
 * Renewal is the half of D7 nobody runs: a service that stops serving HTTPS
 * after ninety days because no one typed anything is the failure the first
 * issuance being a command is meant to be traded against.
 */

let control: FakeControl | undefined;
const cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const fn of cleanup.splice(0)) await fn();
  control?.stop();
  control = undefined;
});

const YESTERDAY = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
const NEXT_MONTH = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

async function daemonWith(certs: Profile["certs"], log: (message: string) => void = () => {}) {
  control = fakeControl();
  const dir = await mkdtemp(join(tmpdir(), "wave-daemon-certs-"));
  const statePath = join(dir, "state.json");
  await saveProfiles(statePath, [
    {
      autoStart: true,
      controlUrl: control.url,
      machineKey: generateKeyPair("ed25519"),
      nodeKey: generateKeyPair("x25519"),
      discoKey: generateKeyPair("x25519"),
      nodeId: "n_1",
      netmapPublicKey: null,
      id: null,
      label: null,
      interfaceName: "wave0",
      listenPort: 41641,
      certs,
      exposed: [],
      localServices: [],
    },
  ]);
  const daemon = new Daemon({ statePath, log });
  cleanup.push(() => daemon.stop());
  return { daemon, statePath, control };
}

describe("renewing on its own", () => {
  test("a certificate past its date is renewed and the date moves on", async () => {
    const {
      daemon,
      statePath,
      control: server,
    } = await daemonWith([
      { name: "laptop.wave.example.com", names: [], renewAt: YESTERDAY, notAfter: YESTERDAY },
    ]);

    await daemon.renewDue();

    expect(server.ordered).toEqual([["laptop.wave.example.com"]]);
    const renewed = (await loadProfiles(statePath))[0]?.certs[0];
    expect(Date.parse(renewed?.renewAt ?? "")).toBeGreaterThan(Date.now());
  });

  test("one that is not due yet is left alone", async () => {
    const { daemon, control: server } = await daemonWith([
      { name: "laptop.wave.example.com", names: [], renewAt: NEXT_MONTH, notAfter: NEXT_MONTH },
    ]);

    await daemon.renewDue();
    expect(server.ordered).toEqual([]);
  });

  // What `wave cert --dsm` was told is part of the record, so the renewal
  // nobody is watching still goes where the command sent the first one. This is
  // not a DSM, so the store is not there and the line in the log is the proof
  // the choice arrived; the renewal itself happens all the same.
  test("a renewal keeps the choice made for DSM's store", async () => {
    const log: string[] = [];
    const { daemon, statePath } = await daemonWith(
      [
        {
          name: "laptop.wave.example.com",
          names: [],
          renewAt: YESTERDAY,
          notAfter: YESTERDAY,
          dsm: true,
        },
      ],
      (message) => log.push(message),
    );

    await daemon.renewDue();

    expect(log.some((line) => line.includes("into the DSM certificate store"))).toBe(true);
    const renewed = (await loadProfiles(statePath))[0]?.certs[0];
    expect(renewed?.dsm).toBe(true);
    expect(Date.parse(renewed?.renewAt ?? "")).toBeGreaterThan(Date.now());
  });

  // `wave cert --hook` is gone. A record from a version that had it still
  // renews, the hook is not run, and the log says so once.
  test("a hook from an older version is not run, said in the log, and dropped", async () => {
    const log: string[] = [];
    const marker = join(await mkdtemp(join(tmpdir(), "wave-old-hook-")), "ran");
    const { daemon, statePath } = await daemonWith(
      [
        {
          name: "laptop.wave.example.com",
          names: [],
          renewAt: YESTERDAY,
          notAfter: YESTERDAY,
          hook: `touch ${marker}`,
        },
      ],
      (message) => log.push(message),
    );

    await daemon.renewDue();

    expect(existsSync(marker)).toBe(false);
    expect(log.some((line) => line.includes("is no longer run"))).toBe(true);
    const renewed = (await loadProfiles(statePath))[0]?.certs[0];
    expect(Date.parse(renewed?.renewAt ?? "")).toBeGreaterThan(Date.now());
    expect(renewed?.hook ?? null).toBeNull();
  });

  // The date stays in the past when it fails, so the next round tries again --
  // and the failure must not take the daemon or the other waves with it.
  test("a refusal is survived and tried again next time", async () => {
    const {
      daemon,
      statePath,
      control: server,
    } = await daemonWith([
      { name: "laptop.wave.example.com", names: [], renewAt: YESTERDAY, notAfter: YESTERDAY },
    ]);
    server.failWith = "the wave has no DNS credential";

    await daemon.renewDue();
    expect((await loadProfiles(statePath))[0]?.certs[0]?.renewAt).toBe(YESTERDAY);

    server.failWith = undefined;
    await daemon.renewDue();
    expect(Date.parse((await loadProfiles(statePath))[0]?.certs[0]?.renewAt ?? "")).toBeGreaterThan(
      Date.now(),
    );
  });
});

describe("asking for one through the daemon", () => {
  test("issues it and reports where the files are", async () => {
    const { daemon, statePath } = await daemonWith([]);
    const result = await daemon.cert(undefined, ["laptop.wave.example.com"]);
    if ("code" in result) throw new Error(englishText(result));
    if ("waiting" in result) throw new Error("the fake server does not ask for a record");

    expect(result[0]?.name).toBe("laptop.wave.example.com");
    expect(result[0]?.chainPath).toBe(
      join(statePath, "..", "certs", "laptop.wave.example.com", "fullchain.pem"),
    );
    expect(await daemon.certs()).toHaveLength(1);
  });

  // Unattended renewal cannot wait for a person, so it says what is needed and
  // leaves the date where it is -- the next round asks again.
  test("a record that has to be made by hand is reported, not waited on", async () => {
    const lines: string[] = [];
    const {
      daemon,
      statePath,
      control: server,
    } = await daemonWith(
      [{ name: "laptop.wave.example.com", names: [], renewAt: YESTERDAY, notAfter: YESTERDAY }],
      (message) => lines.push(message),
    );
    server.waitingFor = { name: "_acme-challenge.laptop.wave.example.com", value: "the-value" };

    await daemon.renewDue();

    expect(lines.join("\n")).toContain("_acme-challenge.laptop.wave.example.com = the-value");
    expect((await loadProfiles(statePath))[0]?.certs[0]?.renewAt).toBe(YESTERDAY);
  });

  // The wildcard sends no names -- they come from the netmap -- so an empty
  // list must not turn into an empty sentence when something goes wrong.
  test("a refusal says what was asked for, even when nothing was named", async () => {
    const { daemon } = await daemonWith([]);

    // Whatever goes wrong -- a refusal from the server, a wave that has never
    // been up -- the sentence has to name its subject. It used to read
    // "no certificate for : ..." because an empty list is not a missing one.
    const result = await daemon.cert(undefined, undefined, true);
    expect("code" in result && englishText(result)).toStartWith("no certificate for the wave's wildcard: ");
  });

  test("a wave this device is not in is named, not guessed", async () => {
    const { daemon } = await daemonWith([]);
    const result = await daemon.cert("nowhere.example", ["laptop.wave.example.com"]);
    expect("code" in result && englishText(result)).toContain("not in a wave at nowhere.example");
  });
});
