import { readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DARWIN_TRAY_PLIST } from "./install.ts";

/**
 * macOS: bring the tray to the daemon's version (#238).
 *
 * The tray is the same binary as the daemon but a process of its own, in the
 * user's session. It is meant to step aside by itself when it sees a daemon of
 * another version (the exit in the tray's `refresh`), and launchd then starts
 * the new build. That is one chain of assumptions -- the tray reached its
 * status stream, the job is loaded in the user's session, launchd restarts it
 * -- and when any of them does not hold, the menu bar goes on showing the old
 * build for good: an old menu, an old version in the diagnostics.
 *
 * So the daemon, which runs as root and is always restarted onto the new
 * build (by a self-update or by `wave install`), does not rely on it: once
 * per version it restarts the tray of whoever sits at the Mac. It needs
 * nothing from the install run that may not exist -- no SUDO_UID, no terminal
 * -- and it also reaches trays that are too old to leave by themselves.
 */

export const TRAY_JOB = "net.wave.tray";
/** Beside the state file: the version the tray was last restarted for. */
export const TRAY_MARKER = "tray-restarted-for";

export type Run = (command: string[]) => Promise<{ code: number; output: string }>;

/**
 * Who sits at the Mac: the owner of /dev/console. Root (or nothing) means the
 * login window, where there is no tray to restart -- the next login starts a
 * fresh one anyway.
 */
export function consoleUserId(stat: (path: string) => { uid: number } = statSync): number | undefined {
  try {
    const { uid } = stat("/dev/console");
    return uid > 0 ? uid : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Load the job if the session does not have it yet (a first start, or a login
 * that the plist missed), then restart it. `kickstart -k` ends a running
 * instance and starts it again from the binary on disk, which is the new one.
 * Bootstrapping a job that is loaded fails with 5 and does no harm.
 */
export const trayRestartCommands = (uid: number, plist: string = DARWIN_TRAY_PLIST): string[][] => [
  ["launchctl", "bootstrap", `gui/${uid}`, plist],
  ["launchctl", "kickstart", "-k", `gui/${uid}/${TRAY_JOB}`],
];

export interface TrayRestartOptions {
  statePath: string;
  version: string;
  platform?: NodeJS.Platform;
  uid?: number | undefined;
  run?: Run;
  log: (message: string) => void;
  read?: (path: string) => string | null;
  write?: (path: string, content: string) => void;
}

const readMarker = (path: string): string | null => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
};

const spawnRun: Run = async (command) => {
  try {
    const proc = Bun.spawn(command, { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    const timer = setTimeout(() => proc.kill(), 15_000);
    try {
      const [stdout, stderr] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
      ]);
      return { code: await proc.exited, output: `${stdout}${stderr}` };
    } finally {
      clearTimeout(timer);
    }
  } catch (error) {
    return { code: 127, output: String(error) };
  }
};

/** Attempts per version, over all starts of the daemon, before it gives up. */
export const MAX_TRAY_ATTEMPTS = 6;
/** Waits between attempts within one start of the daemon. */
export const TRAY_RETRY_DELAYS_MS = [30_000, 2 * 60_000, 10 * 60_000, 30 * 60_000];

export type TrayRestartOutcome =
  /** Restarted, or given up on before: nothing (more) to do for this version. */
  | "done"
  | "restarted"
  /** Nobody at the Mac right now; worth asking again later. */
  | "nobody"
  /** launchctl refused; worth trying again later. */
  | "failed"
  /** The last attempt for this version failed; no more tries. */
  | "gave-up";

/**
 * The marker says how far this version got: `<version>` when it is done with,
 * `<version> failed <n>` after n failed attempts. Anything else (no file, an
 * older version) is a version not tried yet.
 */
export function readTrayMarker(content: string | null, version: string): { done: boolean; failures: number } {
  const [markedVersion, word, count] = (content ?? "").trim().split(/\s+/);
  if (markedVersion !== version) return { done: false, failures: 0 };
  if (word !== "failed") return { done: true, failures: 0 };
  const failures = Number(count);
  return Number.isInteger(failures) && failures > 0
    ? { done: failures >= MAX_TRAY_ATTEMPTS, failures }
    : { done: false, failures: 0 };
}

/**
 * One attempt to restart the tray for this version.
 *
 * Remembered per version, not per start: a daemon that restarts for any other
 * reason must not make the icon flicker. Only a restart that worked marks the
 * version done. A failed one is counted and tried again -- within this start
 * by `followTrayVersion`, and at the next start -- up to MAX_TRAY_ATTEMPTS:
 * a tray left on the old build shows an old menu for good, which is worse than
 * a few `launchctl` calls, but one that fails every time is not to be repeated
 * forever. With nobody at the console nothing is counted: the next login
 * starts the new build anyway, and a later attempt reaches whoever comes back.
 */
export async function restartTrayForVersion(options: TrayRestartOptions): Promise<TrayRestartOutcome> {
  if ((options.platform ?? process.platform) !== "darwin") return "done";
  const read = options.read ?? readMarker;
  const write = options.write ?? ((path, content) => writeFileSync(path, content, { mode: 0o644 }));
  const marker = join(dirname(options.statePath), TRAY_MARKER);
  const state = readTrayMarker(read(marker), options.version);
  if (state.done) return "done";

  const uid = "uid" in options ? options.uid : consoleUserId();
  if (uid === undefined) {
    options.log("no user at the console; the tray starts with the next login");
    return "nobody";
  }
  const run = options.run ?? spawnRun;
  let failure: string | null = null;
  for (const command of trayRestartCommands(uid)) {
    const result = await run(command);
    if (result.code === 0) continue;
    if (command[1] === "bootstrap") continue;
    failure = `${command.join(" ")} failed (${result.code}): ${result.output.trim()}`;
    break;
  }
  const failures = state.failures + (failure ? 1 : 0);
  const outcome: TrayRestartOutcome = !failure
    ? "restarted"
    : failures >= MAX_TRAY_ATTEMPTS
      ? "gave-up"
      : "failed";
  if (failure) {
    options.log(
      outcome === "gave-up"
        ? `${failure}; giving up after ${failures} attempts, the tray stays on its build until it restarts`
        : `${failure}; trying again later (attempt ${failures} of ${MAX_TRAY_ATTEMPTS})`,
    );
  } else {
    options.log(`restarted the tray for ${options.version}`);
  }
  try {
    write(marker, failure ? `${options.version} failed ${failures}\n` : `${options.version}\n`);
  } catch (error) {
    options.log(`could not remember the tray restart: ${String(error)}`);
  }
  return outcome;
}

export interface FollowTrayOptions extends TrayRestartOptions {
  delays?: number[];
  /** Resolves after `ms`; must not keep the process alive. */
  sleep?: (ms: number) => Promise<void>;
}

const unrefSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms).unref?.();
  });

/**
 * Restarts the tray for this version, and tries again a few times while it
 * failed or nobody was at the Mac. The waits do not hold the daemon open.
 */
export async function followTrayVersion(options: FollowTrayOptions): Promise<TrayRestartOutcome> {
  const delays = options.delays ?? TRAY_RETRY_DELAYS_MS;
  const sleep = options.sleep ?? unrefSleep;
  let outcome = await restartTrayForVersion(options);
  for (const delay of delays) {
    if (outcome !== "failed" && outcome !== "nobody") break;
    await sleep(delay);
    outcome = await restartTrayForVersion(options);
  }
  return outcome;
}
