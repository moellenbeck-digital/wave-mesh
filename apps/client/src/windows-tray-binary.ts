import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { posix, win32 } from "node:path";

/**
 * The tray's own copy of wave.exe, which opens no console window.
 *
 * Whether Windows gives a process a console is decided by one field in the
 * header of its .exe, before any of our code runs. wave.exe has to say
 * "console", or the CLI would print nothing -- and so the tray's task, which
 * has no console to inherit, got a window of its own. The copy differs from
 * wave.exe in that field and in nothing else.
 *
 * `conhost.exe --headless wave.exe tray` would spare the copy and does not
 * work, measured on Windows 11 (26200): the task then ends with 0 whatever the
 * tray exits with, so `RestartOnFailure` never brings it back after an update,
 * and `schtasks /end` ends conhost and leaves wave.exe running, and locked.
 */
export const WINDOWS_TRAY_BINARY = "wave-tray.exe";

/**
 * Beside the binary it is a copy of.
 *
 * By the path's own separators, not the host's: the install plan for Windows
 * is also built (and tested) on Linux and macOS, where node:path takes
 * `C:\\Program Files\\wave\\wave.exe` for one name without a directory.
 */
export function windowsTrayBinary(binary: string): string {
  const path = binary.includes("\\") ? win32 : posix;
  return path.join(path.dirname(binary), WINDOWS_TRAY_BINARY);
}

const SUBSYSTEM_GUI = 2;
const SUBSYSTEM_CONSOLE = 3;

/** The same executable, marked as one that wants no console. */
export function withoutConsole(exe: Buffer): Buffer {
  const header = exe.length >= 0x40 && exe.toString("latin1", 0, 2) === "MZ" ? exe.readUInt32LE(0x3c) : -1;
  // "PE\0\0", 20 bytes of file header, then 68 into the optional header; the
  // offset is the same for 32 and 64 bit.
  const field = header + 4 + 20 + 68;
  if (header < 0 || field + 2 > exe.length || exe.toString("latin1", header, header + 4) !== "PE\0\0") {
    throw new Error("not a Windows executable");
  }
  const subsystem = exe.readUInt16LE(field);
  if (subsystem !== SUBSYSTEM_CONSOLE && subsystem !== SUBSYSTEM_GUI) {
    throw new Error(`unexpected subsystem ${subsystem}`);
  }
  const copy = Buffer.from(exe);
  copy.writeUInt16LE(SUBSYSTEM_GUI, field);
  return copy;
}

/**
 * Writes the copy, unless it already matches. Returns whether it wrote.
 *
 * The old one is renamed aside first: the tray may be running from it, and
 * Windows lets a running .exe be renamed but not overwritten.
 */
export function writeTrayBinary(binary: string): boolean {
  const target = windowsTrayBinary(binary);
  const content = withoutConsole(readFileSync(binary));
  const old = `${target}.old`;
  try {
    rmSync(old, { force: true });
  } catch {
    // Still running; the rename below then says so if it is in the way.
  }
  if (existsSync(target) && readFileSync(target).equals(content)) return false;

  const staged = `${target}.new`;
  writeFileSync(staged, content, { mode: 0o755 });
  const existed = existsSync(target);
  if (existed) renameSync(target, old);
  try {
    renameSync(staged, target);
  } catch (error) {
    if (existed) renameSync(old, target);
    throw error;
  }
  return true;
}

/**
 * Brings an existing copy in line with wave.exe, at every start of the daemon.
 *
 * Here and not in the updater's list of files: the copy is in no archive, and
 * a start follows an update and a rollback alike. It has to happen before the
 * control socket opens -- a tray that sees another version there exits to be
 * restarted, and from a stale copy it would do that for ever.
 *
 * Only an existing one: where `wave install` set up no tray, there is none.
 */
export function refreshTrayBinary(binary: string, log: (message: string) => void): void {
  if (!existsSync(windowsTrayBinary(binary))) return;
  try {
    if (writeTrayBinary(binary)) log(`brought ${WINDOWS_TRAY_BINARY} in line with ${binary}`);
  } catch (error) {
    // The tray is not the tunnel.
    log(`could not refresh ${WINDOWS_TRAY_BINARY}: ${error instanceof Error ? error.message : error}`);
  }
}
