import { type FileHandle, mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, extname, join } from "node:path";

/**
 * What the sender calls the file is a string from another machine: it becomes
 * a name in this one's Downloads folder and nothing else. No directory parts
 * (either separator), no control characters, nothing a Windows file system
 * refuses, no reserved device names, and not so long that the file system does.
 */
export function sanitizeFileName(given: string): string {
  // Both separators whatever the platform: a Windows sender's "..\\x" is a
  // plain name on Linux and a traversal on Windows.
  const last = given.split(/[\\/]/).pop() ?? "";
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this removes
  let name = last.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, "_").trim();
  name = name.replace(/[. ]+$/, "");
  if (name === "" || name === "." || name === "..") return "file";
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(name)) name = `_${name}`;
  return truncateName(name, 200);
}

/** At most `max` UTF-8 bytes, keeping the extension. */
function truncateName(name: string, max: number): string {
  if (Buffer.byteLength(name) <= max) return name;
  const extension = extname(name);
  const keep = extension.length > 0 && Buffer.byteLength(extension) < 32 ? extension : "";
  let stem = name.slice(0, name.length - keep.length);
  while (Buffer.byteLength(stem) + Buffer.byteLength(keep) > max) stem = stem.slice(0, -1);
  return stem + keep;
}

/** `a.pdf` -> `a (1).pdf`, `a (2).pdf`, ... */
export function numberedName(name: string, n: number): string {
  if (n === 0) return name;
  const extension = extname(name);
  const stem = extension ? name.slice(0, -extension.length) : name;
  return `${stem} (${n})${extension}`;
}

export interface Claim {
  /** The name the file will have when it is done. Nobody else has it. */
  path: string;
  /** Where the bytes go meanwhile. */
  partial: string;
  handle: FileHandle;
}

/**
 * Takes a name nobody has: an exclusive create (`wx`) of the final path, so a
 * file that is already there is never overwritten and two transfers at once
 * never pick the same name. The bytes land in a sibling `.wave-part` file that
 * is renamed over the claim when the transfer is complete -- a half-received
 * file never looks like a finished one.
 */
export async function claimFile(directory: string, wanted: string): Promise<Claim> {
  await mkdir(directory, { recursive: true });
  const name = sanitizeFileName(wanted);
  for (let n = 0; n < 10_000; n++) {
    const path = join(directory, numberedName(name, n));
    try {
      (await open(path, "wx", 0o600)).close();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") continue;
      throw error;
    }
    const partial = `${path}.wave-part`;
    try {
      return { path, partial, handle: await open(partial, "w", 0o600) };
    } catch (error) {
      await rm(path, { force: true });
      throw error;
    }
  }
  throw new Error("no free name");
}

/** The transfer is complete: the partial file becomes the claimed one. */
export async function finishClaim(claim: Claim): Promise<void> {
  await claim.handle.close();
  await rename(claim.partial, claim.path);
}

/** The transfer failed: neither the placeholder nor the partial file stays. */
export async function dropClaim(claim: Claim): Promise<void> {
  await claim.handle.close().catch(() => {});
  await rm(claim.partial, { force: true });
  await rm(claim.path, { force: true });
}

/**
 * The Downloads folder of the person running this process. Linux asks the
 * user's XDG settings first, because a localised desktop does not call it
 * "Downloads"; everywhere else it is that name under the home directory.
 */
export async function downloadsDir(
  env: Record<string, string | undefined> = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = homedir(),
): Promise<string> {
  if (platform === "linux") {
    const config = env.XDG_CONFIG_HOME || join(home, ".config");
    const text = await readFile(join(config, "user-dirs.dirs"), "utf8").catch(() => "");
    const match = /^XDG_DOWNLOAD_DIR="?([^"\n]+)"?\s*$/m.exec(text);
    const value = match?.[1]?.replace("$HOME", home);
    if (value && value !== home && value.startsWith("/")) return value;
  }
  if (platform === "win32") return join(env.USERPROFILE || home, "Downloads");
  return join(home, "Downloads");
}

/** A name for messages: what the file will be called, not where it is. */
export const displayName = (path: string): string => basename(path);
