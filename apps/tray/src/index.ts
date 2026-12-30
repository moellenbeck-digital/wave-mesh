import { hostname } from "node:os";
import { systemLocale } from "@wave/i18n/system";
import { DaemonClient, defaultSocketPath, isDevVersion, type Status, VERSION } from "@wave/ipc";
import { createTrayBackend, type TrayBackend, UnsupportedPlatform } from "./backend.ts";
import { TrayController } from "./controller.ts";
import { FiledropService } from "./filedrop.ts";
import { createFileDialogs } from "./filedrop-dialogs.ts";
import { ManagementController } from "./management.ts";
import { managementWords } from "./management-messages.ts";
import { createManagementWindow, type ManagementWindow } from "./management-window.ts";
import { setLocale, t } from "./messages.ts";
import { createNotifier } from "./notify.ts";
import { openUrl } from "./open-url.ts";
import { createUpdatePrompt, promptText } from "./prompt.ts";
import { actionForId, iconFor, managementEntries, menuFor, tooltipFor } from "./view.ts";
import { createTrayWindow, NoWindowBackend, type TrayWindow } from "./window.ts";
import { windowView } from "./window-view.ts";

/**
 * Tray icon for the wave client.
 *
 * A plain reader of the daemon's control socket: everything it shows comes
 * from there, and the actions it offers are the ones the CLI already sends. It
 * needs no privileges beyond being allowed to use that socket.
 */

export interface TrayOptions {
  socketPath?: string;
}

const open = (target: string) => openUrl(target);

/**
 * The "Send file…" dialogs. On Linux the tray already binds GTK, so the native
 * GtkFileDialog is tried first -- no zenity or kdialog needed, and the
 * compositor's own portal dialog on wlroots. The module is imported lazily so
 * libgtk-4 is never opened on a platform that has no GTK. Everything else, and
 * Linux without a usable GTK, falls back to createFileDialogs (osascript on
 * macOS, PowerShell on Windows, zenity/kdialog on Linux).
 */
async function fileDialogs(): Promise<ReturnType<typeof createFileDialogs>> {
  const cancel = t().filedrop.cancel;
  if (process.platform === "linux") {
    try {
      const { createGtkFileDialogs } = await import("./filedrop-dialogs-gtk.ts");
      const native = createGtkFileDialogs(cancel);
      if (native) return native;
    } catch {
      // GTK not loadable here; the zenity/kdialog fallback below still applies.
    }
  }
  return createFileDialogs(process.platform, undefined, cancel);
}

export async function runTray(options: TrayOptions = {}): Promise<void> {
  // Once, before anything is worded. The tray runs as the person in their
  // session, so its environment -- or, under launchd and the Task Scheduler,
  // which pass no LANG, the system settings -- is their language. The daemon
  // has none of its own and says what it means as notices (see @wave/ipc).
  setLocale(systemLocale());
  const socketPath = options.socketPath ?? process.env.WAVE_SOCKET ?? defaultSocketPath();

  let status: Status | null = null;
  let client: DaemonClient | null = null;
  let shownUrl: string | null = null;

  const device = hostname();
  let managementWindow: ManagementWindow | null = null;
  const controller = new TrayController(
    async (request, timeoutMs) => {
      // A long enrolment must not queue a heartbeat or an unrelated wave behind
      // it. Each UI action owns one command connection for its entire lifetime.
      const attempt = await DaemonClient.open(socketPath);
      if (!attempt.ok)
        return {
          type: "error",
          message: attempt.reason === "denied" ? t().denied : t().noDaemon,
          notice: null,
        };
      try {
        return await attempt.client.request(request, timeoutMs);
      } finally {
        attempt.client.close();
      }
    },
    () => draw(),
  );
  const management = new ManagementController(controller, () => managementWindow?.update());
  managementWindow = await createManagementWindow(management, (url) => void open(url)).catch(
    (error: unknown) => {
      // A missing GTK library/display must not remove the D-Bus menu or stop the tunnel.
      if (process.platform !== "linux") throw error;
      console.error(error);
      return null;
    },
  );
  const manageMenuId = 30;
  const settingsMenuId = 31;

  /**
   * A persistent management host owns the directory. Other platforms retain
   * their existing tray card; never instantiate a second directory beside it.
   */
  const window: TrayWindow | null = managementWindow
    ? null
    : await createTrayWindow({
        onCopy: (text) => controller.inform(t().copied(text)),
        onToggle: (controlUrl, connect) =>
          void controller.execute(
            controlUrl,
            connect ? { command: "up", controlUrl } : { command: "down", controlUrl },
            15 * 60 * 1000,
          ),
        // A service in the card is a name in the wave; opening it is the same
        // command the menu already uses for the enrolment link.
        onOpen: (url) => void open(url),
      }).catch((error: unknown) => {
        console.error(error instanceof NoWindowBackend ? error.message : error);
        // Without a window a left click has nothing to open, so say where the rest
        // of it still is rather than leaving the icon looking dead.
        console.error(t().menuStillThere);
        return null;
      });

  const activate = async (id: number): Promise<void> => {
    if (id === settingsMenuId) {
      management.section = 5;
      managementWindow?.open();
      return;
    }
    if (id === manageMenuId) {
      managementWindow?.open();
      return;
    }
    // Every address the tray shows comes from the daemon, one per wave. The
    // tray itself is not configured with a server -- nothing here is.
    const action = actionForId(status, id);
    if (!action) return;
    if (action.kind === "quit") process.exit(0);
    if (action.kind === "send-file") {
      await filedrop.send();
      return;
    }
    if (action.kind === "receive-blocked") {
      if (managementWindow) {
        management.section = 6;
        managementWindow.open();
      } else await filedrop.explainBlocked();
      return;
    }
    if (action.kind === "update") {
      // The daemon restarts on success and this tray follows it once it sees
      // the new version, so there is nothing to wait for here.
      await controller.execute("device", { command: "update", install: true }, 15 * 60 * 1000);
      return;
    }
    if (action.kind === "open") {
      open(action.url);
      return;
    }
    if (action.kind === "connect") {
      await controller.execute(
        action.controlUrl,
        { command: "up", controlUrl: action.controlUrl },
        15 * 60 * 1000,
      );
    }
    if (action.kind === "disconnect") {
      await controller.execute(action.controlUrl, { command: "down", controlUrl: action.controlUrl });
    }
  };

  // The popup that offers an update (D13). Asked once per version and tray:
  // a dialog that came back every second, or after every "Later", would be
  // something people learn to click away unread. The menu keeps the button.
  const prompt = await createUpdatePrompt();
  // Files from other devices (#230): received in this session, into this
  // person's Downloads, with this person's say for anyone else's.
  const filedrop = new FiledropService({
    status: () => controller.status,
    prompt,
    notifier: await createNotifier(),
    dialogs: await fileDialogs(),
    log: (message) => console.error(message),
  });
  const offered = new Set<string>();
  const offerUpdate = (next: Status | null): void => {
    const update = next?.daemon?.update;
    if (!prompt || !update?.available || offered.has(update.available)) return;
    const text = promptText(update, next?.daemon?.version ?? VERSION);
    if (!text) return;
    offered.add(update.available);
    void prompt.ask(text).then(async (install) => {
      // Which version is the daemon's decision, not this dialog's: it may have
      // found a newer one in the meantime, and that is the one to install.
      if (install) await controller.execute("device", { command: "update", install: true }, 15 * 60 * 1000);
    });
  };

  const tray: TrayBackend = await createTrayBackend({
    menuOnClick: !!managementWindow,
    onActivate: (id) => void activate(id),
    // Legacy card hosts toggle their overlay. A management host uses the
    // compact menu, whose Open action raises its one persistent window.
    onClick: () => (managementWindow ? managementWindow.open() : window?.toggle()),
  }).catch((error: unknown) => {
    console.error(error instanceof UnsupportedPlatform ? error.message : error);
    process.exit(1);
  });

  const draw = (): void => {
    status = controller.status;
    const { unreachable } = controller;
    window?.update(windowView(status, device, controller));
    managementWindow?.update();
    const entries = menuFor(status, { unreachable, compact: !!managementWindow }).map((entry) => {
      const action = actionForId(status, entry.id);
      const key =
        action?.kind === "connect" || action?.kind === "disconnect"
          ? action.controlUrl
          : action?.kind === "update"
            ? "device"
            : undefined;
      return key && (unreachable || controller.pending.has(key)) ? { ...entry, enabled: false } : entry;
    });
    tray.update({
      state: iconFor(unreachable ? null : status),
      tooltip: tooltipFor(unreachable ? null : status, unreachable),
      entries: managementWindow
        ? [
            ...managementEntries(
              status,
              { id: manageMenuId, label: managementWords().openApp },
              { id: settingsMenuId, label: managementWords().navigation[4] },
            ),
            ...entries,
          ]
        : entries,
    });
  };

  const refresh = (next: Status | null): void => {
    // The tray is the same binary as the daemon but a process of its own, so
    // after a self-update it would go on running the old code (D13). It steps
    // aside instead -- with a failure status, because that is what systemd's
    // Restart=on-failure and Task Scheduler's RestartOnFailure answer; launchd
    // restarts it either way. What comes back is the new build.
    const daemonVersion = next?.daemon?.version;
    if (
      daemonVersion &&
      daemonVersion !== VERSION &&
      !isDevVersion(VERSION) &&
      !isDevVersion(daemonVersion)
    ) {
      console.log(`the service runs ${daemonVersion} and this tray ${VERSION}; restarting to catch up`);
      process.exit(75);
    }
    if (next) controller.accept(next);
    else controller.disconnect(controller.unreachable);
    offerUpdate(next);
    void filedrop.sync(next).catch((error: unknown) => console.error(error));

    // The enrolment link is the one thing worth pushing at the user. Whichever
    // wave is waiting for it -- only one can be enrolling at a time, since the
    // daemon brings them up in turn.
    const waiting = next?.profiles.find(
      (profile) => profile.state === "waiting-for-approval" && profile.authUrl,
    );
    if (waiting?.authUrl && waiting.authUrl !== shownUrl) {
      shownUrl = waiting.authUrl;
      open(waiting.authUrl);
    }
    if (!waiting) shownUrl = null;
  };

  await tray.start();
  refresh(null);
  console.log(`wave tray started (${tray.platform}), reading ${socketPath}`);

  // Reconnects until the daemon is there, so the icon can start first.
  for (;;) {
    const attempt = await DaemonClient.open(socketPath);
    client = attempt.ok ? attempt.client : null;
    if (!attempt.ok) controller.disconnect(attempt.reason);
    if (client) {
      const closed = Promise.withResolvers<void>();
      await client.watch(refresh);
      const check = setInterval(async () => {
        const response = await client?.request({ command: "status" }, 3000);
        if (!response || response.type === "error") {
          controller.disconnect("unreachable");
          clearInterval(check);
          closed.resolve();
        }
      }, 5000);
      await closed.promise;
      client?.close();
      client = null;
    }
    refresh(null);
    await Bun.sleep(2000);
  }
}

export interface SendOptions {
  socketPath?: string;
  /** Files to send; none means "ask which", as the tray's own menu does. */
  files: string[];
  /** A device by name; none means "ask which". */
  to?: string;
}

/**
 * `wave send`, and what a file manager's "Send with wave" runs (#230). It is a
 * short-lived process of the person's session: it asks the daemon who is in the
 * wave, asks the person what is not given, sends, says how it went -- as a
 * notification, because a context-menu entry has no terminal to print on --
 * and exits 0 only if every file arrived.
 */
export async function runSend(options: SendOptions): Promise<number> {
  setLocale(systemLocale());
  const socketPath = options.socketPath ?? process.env.WAVE_SOCKET ?? defaultSocketPath();
  const notifier = await createNotifier();
  // Both: a script gets the words on its terminal, a file manager gets the banner.
  const say = {
    async show(title: string, body: string): Promise<void> {
      console.error(`${title}: ${body}`);
      await notifier?.show(title, body);
    },
  };
  const attempt = await DaemonClient.open(socketPath);
  if (!attempt.ok) {
    await say.show(t().filedrop.titleFailed, attempt.reason === "denied" ? t().denied : t().noDaemon);
    return 1;
  }
  try {
    const response = await attempt.client.request({ command: "status" }, 5000);
    const status = response.type === "status" ? response.status : null;
    const service = new FiledropService({
      status: () => status,
      prompt: null,
      notifier: say,
      dialogs: await fileDialogs(),
    });
    return (await service.send(options.files, options.to)) ? 0 : 1;
  } finally {
    attempt.client.close();
  }
}
