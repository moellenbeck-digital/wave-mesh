/**
 * Opening a link in the person's browser.
 *
 * What is opened here is not the tray's own: the enrolment link comes from the
 * control server, a service's address from the netmap, and the daemon that
 * hands both over is itself only as trustworthy as the socket it answers on.
 * So a link is a web address or it is not opened -- no `file:`, no scheme an
 * installed application has registered -- and the tray opens the first one
 * without being asked, the moment a wave waits for approval.
 */

/** The link as it may be opened, or null: http(s), and nobody's credentials in it. */
export function webUrl(target: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(target);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  if (parsed.username || parsed.password) return null;
  // The parser's own spelling, not the one that was sent: spaces, quotes and
  // control characters come out percent-encoded.
  return parsed.href;
}

/**
 * The command that opens it, or null for anything that is not a web address.
 *
 * On Windows this was `cmd /c start`, and `cmd` reads its line again: an `&`
 * in the link was the end of one command and the start of the next, run as
 * the person in whose session the tray sits. `rundll32` is handed the address
 * as one argument and does with it what a click on a link does; found by its
 * full path, because a name alone is looked up in places a link should not be
 * able to choose.
 */
export function openCommand(
  target: string,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): string[] | null {
  const url = webUrl(target);
  if (!url) return null;
  if (platform === "darwin") return ["/usr/bin/open", url];
  if (platform === "win32") {
    const root = (env.SystemRoot ?? env.windir ?? "C:\\Windows").replace(/\\+$/, "");
    return [`${root}\\System32\\rundll32.exe`, "url.dll,FileProtocolHandler", url];
  }
  return ["xdg-open", url];
}

/** Opens the link, and says whether it was one. */
export function openUrl(target: string): boolean {
  const command = openCommand(target);
  if (!command) return false;
  Bun.spawn(command, { stdout: "ignore", stderr: "ignore" });
  return true;
}
