import { MACOS_ENV_HANDLER, markHints } from "./prompt.ts";

/**
 * A message that needs no answer: a file was sent, a file arrived, something
 * failed. Where a question needs an answer, `prompt.ts` asks it.
 *
 * Linux speaks to the notification server the tray already uses for update
 * offers; macOS and Windows get a banner from a child process, for the same
 * reason the dialogs are one (nothing here may block the icon). Text goes in
 * through the environment.
 */
export interface Notifier {
  show(title: string, body: string): Promise<void>;
}

/** The icon beside it is osascript's own; only an app bundle could bring another. */
export function macosNotificationArgv(): string[] {
  return [
    "osascript",
    ...MACOS_ENV_HANDLER.flatMap((line) => ["-e", line]),
    "-e",
    'display notification (env("WAVE_N_BODY")) with title (env("WAVE_N_TITLE"))',
  ];
}

/** A balloon from a short-lived notify icon; the process stays long enough for it to be read. */
export function windowsNotificationArgv(): string[] {
  const script = [
    "Add-Type -AssemblyName System.Windows.Forms, System.Drawing",
    "$n = New-Object System.Windows.Forms.NotifyIcon",
    // Out of wave.exe rather than a file of ours: `wave send` has exited, and
    // cleaned up after itself, before this script gets that far.
    "try { $n.Icon = [System.Drawing.Icon]::ExtractAssociatedIcon($env:WAVE_N_EXE) }",
    "catch { $n.Icon = [System.Drawing.SystemIcons]::Information }",
    "$n.Visible = $true",
    "$n.BalloonTipTitle = $env:WAVE_N_TITLE",
    "$n.BalloonTipText = $env:WAVE_N_BODY",
    "$n.ShowBalloonTip(10000)",
    "Start-Sleep -Seconds 11",
    "$n.Dispose()",
  ].join("\n");
  return ["powershell.exe", "-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", script];
}

async function runDetached(argv: string[], title: string, body: string): Promise<void> {
  try {
    const proc = Bun.spawn(argv, {
      stdout: "ignore",
      stderr: "ignore",
      windowsHide: true,
      env: { ...process.env, WAVE_N_TITLE: title, WAVE_N_BODY: body, WAVE_N_EXE: process.execPath },
    });
    // Not awaited on Windows: the balloon process sleeps by design.
    if (process.platform !== "win32") await proc.exited;
  } catch (error) {
    console.error(`could not show a notification: ${error instanceof Error ? error.message : error}`);
  }
}

export async function createNotifier(platform: NodeJS.Platform = process.platform): Promise<Notifier | null> {
  if (platform === "darwin")
    return { show: (title, body) => runDetached(macosNotificationArgv(), title, body) };
  if (platform === "win32")
    return { show: (title, body) => runDetached(windowsNotificationArgv(), title, body) };
  if (platform !== "linux") return null;
  try {
    const { default: dbus } = await import("dbus-next");
    const bus = dbus.sessionBus();
    const proxy = await bus.getProxyObject("org.freedesktop.Notifications", "/org/freedesktop/Notifications");
    const notifications = proxy.getInterface("org.freedesktop.Notifications") as unknown as {
      Notify(
        app: string,
        replaces: number,
        icon: string,
        summary: string,
        body: string,
        actions: string[],
        hints: Record<string, unknown>,
        expire: number,
      ): Promise<number>;
    };
    const hints = markHints(dbus.Variant);
    return {
      async show(title, body) {
        await notifications.Notify("wave", 0, "", title, body, [], hints, 10_000).catch(() => {});
      },
    };
  } catch (error) {
    console.error(`no notification server: ${error instanceof Error ? error.message : error}`);
    return null;
  }
}
