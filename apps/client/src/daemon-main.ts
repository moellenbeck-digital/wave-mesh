/**
 * The privileged half, run in the foreground. `wave daemon` and the generated
 * service unit both come here; the CLI and the tray drive it over its control
 * socket and need no privileges themselves.
 */
import { DEFAULT_SOCKET_PATH, isDevVersion, VERSION } from "@wave/ipc";
import { Daemon } from "./daemon.ts";
import { DEFAULT_MTU } from "./engine.ts";
import { defaultStatePath, findProfile, loadProfiles } from "./state.ts";
import { restartTrayForVersion } from "./tray-restart.ts";
import { isCompiledBinary, Updater } from "./update.ts";
import { refreshTrayBinary } from "./windows-tray-binary.ts";

export interface DaemonArgs {
  state: string;
  daemon?: string;
  interface?: string;
  port?: string;
  mtu?: string;
  stun?: string;
  "no-dns"?: boolean;
  "wg-socket"?: string;
  group?: string;
  join?: string;
  "auth-key"?: string;
}

/** "host:port,host:port" -- hostnames must already be resolved to addresses. */
function parseStunServers(value: string): Array<{ ip: string; port: number }> {
  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => ({
      ip: entry.slice(0, entry.lastIndexOf(":")),
      port: Number(entry.slice(entry.lastIndexOf(":") + 1)),
    }));
}

/**
 * The order of a start. Forwarding is shut before anything else: until a
 * netmap's policy is in, nothing an earlier run left behind is forwarded. Then
 * the control socket, then the tunnels.
 */
export async function startDaemon(daemon: Daemon): Promise<void> {
  // The wave `--join` names, in the state before the gate is shut for it.
  await daemon.join();
  await daemon.shutForwarding();

  const path = await daemon.listen();
  console.log(`wave daemon listening on ${path}`);

  // Bring up what this machine has joined. A fresh install has joined nothing
  // and simply waits for `wave login`.
  void daemon.up();
}

export async function runDaemon(values: DaemonArgs): Promise<void> {
  const statePath = values.state || defaultStatePath();
  // Joining by itself is for a machine without a browser, so only with a key:
  // without one the wave would wait for an approval nobody can give.
  const authKey = values["auth-key"] || undefined;
  if (values.join && !authKey) {
    console.error("--join needs a pre-auth key (--auth-key or WAVE_AUTH_KEY)");
    process.exit(2);
  }
  const join = values.join && authKey ? { controlUrl: values.join, authKey } : undefined;
  let daemon: Daemon | undefined;
  const updater = new Updater({
    statePath,
    log: (message) => console.log(`update: ${message}`),
    // Read at the moment of the download: enrolments come and go while the
    // daemon runs, and the download is signed by the one that was offered it.
    profile: async (controlUrl) => findProfile(await loadProfiles(statePath), controlUrl),
    // Down first: on Windows the NRPT rules are registry entries that would
    // outlive the process, and everywhere the new build should find the
    // interfaces gone rather than half-owned.
    shutdown: async () => {
      await daemon?.down();
      await daemon?.stop();
    },
    // Seconds instead of hours, for trying an update by hand.
    maxDelayMs: process.env.WAVE_UPDATE_MAX_DELAY
      ? Number(process.env.WAVE_UPDATE_MAX_DELAY) * 1000
      : undefined,
  });
  // Before any tunnel: a build on trial that has run out of time goes back
  // here, and a build that keeps failing comes back here on every restart.
  await updater.init();
  // After a rollback had its chance, and before the socket the tray reads the
  // version from.
  if (process.platform === "win32" && isCompiledBinary()) refreshTrayBinary(process.execPath, console.log);

  daemon = new Daemon({
    statePath,
    updater,
    socketPath: values["wg-socket"],
    interfaceName: values.interface,
    listenPort: values.port ? Number(values.port) : undefined,
    mtu: Number(values.mtu ?? DEFAULT_MTU),
    stunServers: parseStunServers(values.stun ?? ""),
    dns: !values["no-dns"],
    controlSocketPath: values.daemon ?? process.env.WAVE_SOCKET ?? DEFAULT_SOCKET_PATH,
    socketGroup: values.group ?? process.env.WAVE_SOCKET_GROUP ?? "wave",
    socketUser: process.env.WAVE_SOCKET_USER || undefined,
    join,
  });

  // The daemon holds every wave of this machine; one handler that throws must
  // not take them all down, least of all on input from the network or the
  // socket. Each handler catches what it expects; this is for the rest --
  // logged, so it gets fixed, and survived.
  process.on("uncaughtException", (error) => console.error("uncaught exception:", error));
  process.on("unhandledRejection", (reason) => console.error("unhandled rejection:", reason));

  await startDaemon(daemon);
  // macOS (#238): the tray of whoever sits at the Mac follows the daemon's
  // version, whether it left by itself or could not. Not awaited: the tunnels
  // do not wait for a menu bar icon.
  if (process.platform === "darwin" && isCompiledBinary() && !isDevVersion(VERSION)) {
    void restartTrayForVersion({
      statePath,
      version: VERSION,
      log: (message) => console.log(`tray: ${message}`),
    }).catch((error: unknown) => console.error(`tray: ${String(error)}`));
  }
  // A build on trial proves itself by reaching a control server. With nothing
  // to connect to there is nothing it could prove, and nothing it can break.
  const profiles = await loadProfiles(statePath).catch(() => []);
  if (!profiles.some((profile) => profile.autoStart)) void updater.confirm();

  await new Promise<void>((resolve) => {
    for (const signal of ["SIGINT", "SIGTERM"] as const) {
      process.on(signal, () => void daemon.stop().then(resolve));
    }
  });
}
