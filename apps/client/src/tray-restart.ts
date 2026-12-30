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

/**
 * Restarts the tray once for this version. Returns whether it tried.
 *
 * Remembered per version, not per start: a daemon that restarts for any other
 * reason must not make the icon flicker. The marker is written when the
 * attempt was made, also when there is nobody at the Mac or the command
 * failed -- a tray that starts at the next login is new anyway, and an attempt
 * that fails every time is not one to repeat on every start.
 */
export async function restartTrayForVersion(options: TrayRestartOptions): Promise<boolean> {
  if ((options.platform ?? process.platform) !== "darwin") return false;
  const read = options.read ?? readMarker;
  const write = options.write ?? ((path, content) => writeFileSync(path, content, { mode: 0o644 }));
  const marker = join(dirname(options.statePath), TRAY_MARKER);
  if (read(marker)?.trim() === options.version) return false;

  const uid = "uid" in options ? options.uid : consoleUserId();
  let tried = false;
  if (uid === undefined) {
    options.log("no user at the console; the tray starts with the next login");
  } else {
    tried = true;
    const run = options.run ?? spawnRun;
    let restarted = true;
    for (const command of trayRestartCommands(uid)) {
      const result = await run(command);
      if (result.code === 0) continue;
      // The bootstrap of a job that is already loaded is the normal case.
      if (command[1] === "bootstrap") continue;
      options.log(`${command.join(" ")} failed (${result.code}): ${result.output.trim()}`);
      restarted = false;
      break;
    }
    if (restarted) options.log(`restarted the tray for ${options.version}`);
  }
  try {
    write(marker, `${options.version}\n`);
  } catch (error) {
    options.log(`could not remember the tray restart: ${String(error)}`);
  }
  return tried;
}
