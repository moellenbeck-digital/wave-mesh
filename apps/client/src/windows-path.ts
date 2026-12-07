/**
 * The machine-wide PATH on Windows: put the install directory in, take it out.
 *
 * Machine and not user, on purpose: the daemon runs as LocalSystem, which has
 * no user PATH of its own, and the install already needs an administrator.
 *
 * Two things this must not do to a PATH it did not write. It must not expand
 * it -- `%SystemRoot%\system32` has to stay that, or the next program that
 * rewrites PATH bakes in a path that is only true today -- so the value is
 * read raw and written back with the type it had (REG_EXPAND_SZ normally).
 * And it must not touch any entry but its own: the pure functions below
 * append and filter, they never re-order, trim or de-duplicate the rest.
 *
 * The registry is reached through PowerShell, and the value travels as base64
 * of its UTF-16 bytes in both directions: a PATH with an umlaut in it must not
 * be mangled by whatever code page the console happens to print in.
 */

import { win32 } from "node:path";

const SEPARATOR = ";";

/** Where the machine environment lives; the same key `setx /M` writes. */
const ENVIRONMENT_KEY = "SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment";

/** The kinds of registry value a PATH can sensibly be. Anything else is left alone. */
export type PathKind = "ExpandString" | "String";

/** The raw machine PATH: not expanded, and with the type it is stored under. */
export interface MachinePath {
  value: string;
  kind: PathKind;
}

/**
 * What two spellings of one directory have in common.
 *
 * Windows paths do not care about case, about `/` against `\`, or about a
 * trailing separator, and an entry may be quoted. Variables are deliberately
 * not expanded: `%ProgramFiles%\wave` and `C:\Program Files\wave` are not
 * compared as equal, because telling them apart from a stranger's entry is
 * not worth guessing at -- the worst case is one extra, harmless entry.
 */
export function normalizePathEntry(entry: string): string {
  let text = entry.trim();
  if (text.length >= 2 && text.startsWith('"') && text.endsWith('"')) text = text.slice(1, -1).trim();
  text = text.replaceAll("/", "\\");
  // A drive root keeps its backslash: `C:` and `C:\` are different places.
  while (text.length > 1 && text.endsWith("\\") && !/^[a-z]:\\$/i.test(text)) text = text.slice(0, -1);
  return text.toLowerCase();
}

/** The segments of a PATH value, exactly as they are written (empty ones included). */
const segments = (path: string): string[] => (path === "" ? [] : path.split(SEPARATOR));

/** Whether `entry` is already one of the entries in `path`. */
export function hasPathEntry(path: string, entry: string): boolean {
  const wanted = normalizePathEntry(entry);
  if (wanted === "") return false;
  return segments(path).some((segment) => normalizePathEntry(segment) === wanted);
}

/**
 * `path` with `entry` at the end, unless it is there already.
 *
 * Appended rather than prepended: wave must not be able to shadow a system
 * program, and an installer has no business changing what `ping` means.
 */
export function addPathEntry(path: string, entry: string): { value: string; changed: boolean } {
  if (hasPathEntry(path, entry)) return { value: path, changed: false };
  // A value that already ends in ";" gets no second one.
  const joined = path === "" || path.endsWith(SEPARATOR) ? `${path}${entry}` : `${path}${SEPARATOR}${entry}`;
  return { value: joined, changed: true };
}

/** `path` without any spelling of `entry`; every other segment is left exactly as it was. */
export function removePathEntry(path: string, entry: string): { value: string; changed: boolean } {
  const wanted = normalizePathEntry(entry);
  if (wanted === "") return { value: path, changed: false };
  const all = segments(path);
  const kept = all.filter((segment) => normalizePathEntry(segment) !== wanted);
  if (kept.length === all.length) return { value: path, changed: false };
  return { value: kept.join(SEPARATOR), changed: true };
}

/** The directory the binary lives in, written the Windows way whatever machine asks. */
export const pathEntryFor = (binary: string): string => win32.dirname(binary);

const encode = (text: string): string => Buffer.from(text, "utf16le").toString("base64");
const decode = (text: string): string => Buffer.from(text, "base64").toString("utf16le");

const powershell = (script: string): string[] => [
  "powershell.exe",
  "-NoProfile",
  "-NonInteractive",
  "-Command",
  script,
];

const PREFIX = "WAVEPATH:";

/** Reads the raw machine PATH. Prints `WAVEPATH:<kind>:<base64>`; a missing value is an empty one. */
export function readMachinePathCommand(): string[] {
  return powershell(
    [
      `$k=[Microsoft.Win32.Registry]::LocalMachine.OpenSubKey('${ENVIRONMENT_KEY}')`,
      `$v=$k.GetValue('Path',$null,[Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)`,
      `$kind='ExpandString'`,
      `if($v -ne $null){$kind=$k.GetValueKind('Path').ToString()}else{$v=''}`,
      `[Console]::Out.Write('${PREFIX}'+$kind+':'+[Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($v)))`,
    ].join("; "),
  );
}

/** Understands what {@link readMachinePathCommand} printed; null when it is anything else. */
export function parseMachinePath(output: string): MachinePath | null {
  const match = new RegExp(`${PREFIX}(ExpandString|String):([A-Za-z0-9+/=]*)`).exec(output);
  if (!match) return null;
  return { kind: match[1] as PathKind, value: decode(match[2] ?? "") };
}

/**
 * Stores the PATH, and tells every running program the environment changed.
 *
 * Without the broadcast a new PowerShell opened from Explorer keeps the PATH
 * Explorer read at sign-in. `SendMessageTimeout` with a timeout and
 * SMTO_ABORTIFHUNG, because a plain `SendMessage` to all windows waits for
 * every one of them, and one hung window would hang the install.
 */
export function writeMachinePathCommand(path: MachinePath): string[] {
  return powershell(
    [
      `$k=[Microsoft.Win32.Registry]::LocalMachine.OpenSubKey('${ENVIRONMENT_KEY}',$true)`,
      `$v=[Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('${encode(path.value)}'))`,
      `$k.SetValue('Path',$v,[Microsoft.Win32.RegistryValueKind]::${path.kind})`,
      `$k.Close()`,
      `Add-Type -Namespace Wave -Name Native -MemberDefinition '[DllImport("user32.dll", SetLastError=true, CharSet=CharSet.Auto)] public static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint Msg, UIntPtr wParam, string lParam, uint fuFlags, uint uTimeout, out UIntPtr lpdwResult);'`,
      `$r=[UIntPtr]::Zero`,
      `[void][Wave.Native]::SendMessageTimeout([IntPtr]0xffff,0x1A,[UIntPtr]::Zero,'Environment',2,5000,[ref]$r)`,
    ].join("; "),
  );
}

type Run = (command: string[]) => Promise<{ code: number; output: string }>;

/** What a PATH change came to. */
export type PathChange = { state: "changed" | "unchanged" } | { state: "failed"; detail: string };

async function change(
  run: Run,
  transform: (path: string) => { value: string; changed: boolean },
): Promise<PathChange> {
  const read = await run(readMachinePathCommand());
  const current = read.code === 0 ? parseMachinePath(read.output) : null;
  if (!current) return { state: "failed", detail: read.output.trim() || `exit ${read.code}` };
  const next = transform(current.value);
  // Nothing written, nothing broadcast: a second install leaves the machine as it was.
  if (!next.changed) return { state: "unchanged" };
  const written = await run(writeMachinePathCommand({ value: next.value, kind: current.kind }));
  if (written.code !== 0) return { state: "failed", detail: written.output.trim() || `exit ${written.code}` };
  return { state: "changed" };
}

/** Puts `entry` in the machine PATH, once. */
export const addToMachinePath = (run: Run, entry: string): Promise<PathChange> =>
  change(run, (path) => addPathEntry(path, entry));

/** Takes `entry` out of the machine PATH again; nothing else moves. */
export const removeFromMachinePath = (run: Run, entry: string): Promise<PathChange> =>
  change(run, (path) => removePathEntry(path, entry));
