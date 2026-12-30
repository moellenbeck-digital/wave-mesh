#!/usr/bin/env bun
import { parseArgs } from "node:util";
import { systemLocale } from "@wave/i18n/system";
import {
  adminPipePath,
  type CertificateStatus,
  type CertWaiting,
  DAEMON_CLOSED,
  DaemonClient,
  DEFAULT_SOCKET_PATH,
  type ExposedList,
  type ExposedName,
  type Notice,
  notice,
  type PierRow,
  PLATFORM,
  profileKeyOf,
  profileName,
  profileStatusFromSnapshot,
  readNotice,
  type Status,
  type UpdateStatus,
  VERSION,
  waveLabel,
} from "@wave/ipc";
import { UpdateChannel } from "@wave/proto";
import { ControlClient } from "./api.ts";
import { DEFAULT_MTU, resolveInterfaceName, up } from "./engine.ts";
import { platformLink } from "./link-platform.ts";
import { locale, setLocale, t } from "./messages.ts";
import { paint, renderStatus, shouldWatch } from "./render.ts";
import { deviceLimitOf, isAbort } from "./retry.ts";
import { finishRun, tunnelLoss, tunnelNeedsService } from "./run-here.ts";
import {
  ambiguity,
  defaultStatePath,
  loadProfiles,
  matchProfiles,
  normaliseControlUrl,
  type Profile,
  profileKey,
  removeProfile,
} from "./state.ts";

// `wave cert --hook` is gone. Without this, a script that still passes it would
// end in parseArgs' stack trace instead of the reason and what to do instead.
if (process.argv.slice(2).some((arg) => arg === "--hook" || arg.startsWith("--hook="))) {
  setLocale(systemLocale());
  console.error(readNotice({ notice: notice("cert-hook-removed") }, locale()));
  process.exit(2);
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    control: { type: "string" },
    state: { type: "string", default: process.env.WAVE_STATE ?? defaultStatePath() },
    socket: { type: "string" },
    daemon: { type: "string", default: process.env.WAVE_SOCKET ?? DEFAULT_SOCKET_PATH },
    interface: { type: "string" },
    port: { type: "string" },
    mtu: { type: "string", default: String(DEFAULT_MTU) },
    stun: { type: "string", default: process.env.WAVE_STUN ?? "" },
    "no-dns": { type: "boolean", default: false },
    "no-daemon": { type: "boolean", default: false },
    once: { type: "boolean", default: false },
    group: { type: "string" },
    dsm: { type: "boolean", default: false },
    "no-dsm": { type: "boolean", default: false },
    binary: { type: "string" },
    "no-tray": { type: "boolean", default: false },
    to: { type: "string" },
    json: { type: "boolean", default: false },
    "socket-user": { type: "string" },
    "auth-key": { type: "string", default: process.env.WAVE_AUTH_KEY ?? "" },
    wildcard: { type: "boolean", default: false },
    "listen-port": { type: "string" },
    list: { type: "boolean", default: false },
    remove: { type: "string" },
    "new-wave": { type: "boolean", default: false },
    channel: { type: "string" },
    "auto-update": { type: "string" },
    "wg-socket": { type: "string" },
    join: { type: "string" },
    help: { type: "boolean", default: false },
  },
});

const command = positionals[0] ?? "help";

// Once, before anything is said -- except for the daemon. It runs from this
// same binary, and systemd hands services the LANG of /etc/locale.conf: set
// here, the few texts it shares with the CLI (a missing wireguard-go) would
// reach the journal in whatever language the machine was installed in. The
// tray picks its own, from the session it belongs to.
if (command !== "daemon") setLocale(systemLocale());

// Until the tunnel is up, messages go straight to the terminal -- that is how
// the connect link gets seen. Afterwards the live view owns the screen and
// keeps the last few messages in a corner of it.
const events: string[] = [];
let live = false;
const log = (message: string) => {
  if (!live) {
    console.log(message);
    return;
  }
  for (const line of message.split("\n")) if (line.trim()) events.push(line);
  while (events.length > 5) events.shift();
};

/**
 * How long `up` and `login` wait on the daemon. Enrolment waits for a person
 * at a browser and for a control server that may not be up yet, and neither
 * has an end of its own: Ctrl-C is how a person ends it. A shorter timeout
 * here would report "the daemon did not answer" over a daemon that is busy
 * doing exactly what it was asked. (The largest delay a timer takes.)
 */
const ENROL_WAIT_MS = 2 ** 31 - 1;

/** "host:port,host:port" -- hostnames must already be resolved to addresses. */
function parseStunServers(value: string): { ip: string; port: number }[] {
  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const index = entry.lastIndexOf(":");
      return { ip: entry.slice(0, index), port: Number(entry.slice(index + 1)) };
    });
}

const usage = t().usage(defaultStatePath(), DEFAULT_SOCKET_PATH, DEFAULT_MTU);

/**
 * --dsm and --no-dsm for `wave cert`: undefined leaves it to detection, which
 * is what a renewal does as well.
 */
function dsmChoice(): boolean | undefined {
  if (values["no-dsm"]) return false;
  return values.dsm ? true : undefined;
}

/**
 * Reads --channel and --auto-update. Undefined means "not given"; a channel of
 * null hands the choice back to the servers.
 */
function updateFlags(): { channel?: UpdateChannel | null; autoUpdate?: boolean } | string {
  const flags: { channel?: UpdateChannel | null; autoUpdate?: boolean } = {};
  if (values.channel !== undefined) {
    if (values.channel === "server") flags.channel = null;
    else {
      const parsed = UpdateChannel.safeParse(values.channel);
      if (!parsed.success) return t().channelFlag(UpdateChannel.options.join(", "));
      flags.channel = parsed.data;
    }
  }
  const auto = values["auto-update"];
  if (auto !== undefined) {
    if (auto !== "on" && auto !== "off") return t().autoUpdateFlag;
    flags.autoUpdate = auto === "on";
  }
  return flags;
}

/** The update state as a few lines, for `wave version` and `wave update`. */
function describeUpdate(update: UpdateStatus): string[] {
  const m = t();
  const lines: string[] = [m.autoUpdateLine(update.autoUpdate, update.wish)];
  for (const entry of update.channels) {
    lines.push(m.channelOffers(waveLabel(entry.controlUrl), entry.channel, entry.offered.join(", ")));
  }
  if (update.available) {
    const when =
      update.state === "scheduled" && update.scheduledAt
        ? m.installingAt(update.scheduledAt)
        : update.state === "installing"
          ? m.installingNow
          : m.updateInstallsNow;
    lines.push(m.updateAvailable(update.available, when));
  } else {
    lines.push(m.upToDate);
  }
  const said = readNotice(update, locale());
  if (said) lines.push(said);
  return lines;
}

/** A refusal from the daemon, in this person's language when it sent a code. */
const said = (response: { message: string; notice?: Notice | null }): string =>
  readNotice(response, locale()) ?? response.message;

/** Watching changes nothing, so Ctrl-C must not promise that it does. */
const WATCH_HINT = t().watchHint;

/** Resolves on Ctrl-C, which is how every live view here ends. */
function untilInterrupted(): Promise<void> {
  return new Promise((resolve) => {
    const stop = () => resolve();
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
  });
}

const isLive = (): boolean => shouldWatch({ once: values.once, isTty: Boolean(process.stdout.isTTY) });

/**
 * Paints the daemon's status stream, on a connection of its own.
 *
 * DaemonClient separates pushes from command replies internally. This handle
 * additionally owns the CLI display lifetime, independently of the command.
 *
 * Returns null when the second connection cannot be had -- the command still
 * works then, it just shows nothing until it is done.
 */
async function openStatusStream(onStatus?: (status: Status) => void): Promise<DaemonClient | null> {
  const attempt = await DaemonClient.open(values.daemon);
  if (!attempt.ok) return null;
  await attempt.client.watch((status: Status) => {
    onStatus?.(status);
    paint(renderStatus(status));
  });
  return attempt.client;
}

/** Watches the daemon and repaints until the user detaches. */
async function followDaemon(daemon: DaemonClient, controlUrl?: string): Promise<number> {
  if (!isLive()) {
    const response = await daemon.request({ command: "up", controlUrl }, ENROL_WAIT_MS);
    daemon.close();
    if (response.type !== "status") {
      console.error(response.type === "error" ? said(response) : t().unexpectedAnswer);
      return 1;
    }
    console.log(renderStatus(response.status, null));
    return 0;
  }
  let anyUp = false;
  const stream = await openStatusStream((status) => {
    anyUp = status.profiles.some((entry) => entry.state === "up");
  });

  // Not awaited: enrolment waits for a human, and the stream is what shows the
  // link and then the connection. Only a refusal ends the wait early.
  const refused = new Promise<string>((resolve) => {
    void daemon.request({ command: "up", controlUrl }, ENROL_WAIT_MS).then((response) => {
      if (response.type === "error") resolve(said(response));
    });
  });

  const failure = await Promise.race([refused, untilInterrupted().then(() => null)]);
  stream?.close();
  daemon.close();
  if (process.stdout.isTTY) process.stdout.write("\n");
  if (failure !== null) {
    console.error(failure);
    return 1;
  }
  console.log(anyUp ? t().detachedUp : t().detachedNothing);
  return 0;
}

/**
 * Which wave a command without a daemon should act on. Doing several at once is
 * the daemon's job; here one is picked and named by its server, so nobody is
 * left guessing which wave just went down.
 */
async function pickProfile(statePath: string, wanted?: string): Promise<Profile | string> {
  const profiles = await loadProfiles(statePath);
  if (profiles.length === 0) return t().notEnrolled;

  if (wanted) {
    const found = matchProfiles(profiles, wanted);
    if (found.length === 0) return t().noSuchWave(wanted);
    if (found.length > 1) return readNotice({ notice: ambiguity(wanted, found) }, locale()) ?? wanted;
    return found[0] as Profile;
  }
  const only = profiles[0];
  if (profiles.length === 1 && only) return only;
  return t().severalWaves(profiles.length, profiles.map((p) => waveLabel(p.controlUrl)).join(", "));
}

/**
 * Runs the tunnel in this process and paints it until interrupted. Used when
 * there is no daemon -- by `up` for a wave already joined, and by `login` for
 * one being joined now.
 */
async function runHere(controlUrl: string, authKey?: string): Promise<number> {
  // Enrolment retries a control server that is not there for as long as it
  // takes, so Ctrl-C has to be able to end it. Once, though: a second one
  // falls through to the default, for a start that is past the point where
  // it can be taken back.
  const cancel = new AbortController();
  const interrupt = () => cancel.abort();
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);
  // Without a daemon nobody else would ever say so: when WireGuard's process
  // ends, this process is a tunnel in name only and has to say why and end.
  const loss = tunnelLoss();
  let tunnel: Awaited<ReturnType<typeof up>>;
  try {
    tunnel = await up({
      onTunnelLost: loss.report,
      statePath: values.state,
      controlUrl,
      authKey,
      signal: cancel.signal,
      socketPath: values.socket,
      interfaceName: values.interface,
      listenPort: values.port ? Number(values.port) : undefined,
      mtu: Number(values.mtu),
      stunServers: parseStunServers(values.stun),
      dns: !values["no-dns"],
      log,
    });
  } catch (error) {
    // The free device limit: its numbers and next step, not the wire format.
    const full = deviceLimitOf(error);
    if (full) {
      const said = notice("device-limit", {
        limit: String(full.limit),
        ...(full.used === null ? {} : { used: String(full.used) }),
        ...(full.upgradeUrl === null ? {} : { upgradeUrl: full.upgradeUrl }),
      });
      console.error(readNotice({ notice: said }, locale()));
      return 1;
    }
    if (!isAbort(error)) throw error;
    if (process.stdout.isTTY) process.stdout.write("\n");
    return 0;
  } finally {
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", interrupt);
  }

  live = true;
  const repaint = async () =>
    paint(
      renderStatus({
        profiles: [
          profileStatusFromSnapshot(await tunnel.snapshot(), {
            controlUrl: tunnel.state.controlUrl,
            state: "up",
            events,
          }),
        ],
        events: [],
      }),
    );
  await repaint();
  const timer = setInterval(() => void repaint().catch(() => {}), 1000);

  // Without a daemon the magic socket lives in this process, so the tunnel
  // only works while it does -- here Ctrl-C really does disconnect.
  await Promise.race([untilInterrupted(), loss.lost]);
  clearInterval(timer);
  if (process.stdout.isTTY) process.stdout.write("\n");
  return finishRun(tunnel, loss);
}

/** What a name that was just put out, or taken out, comes to: the line and where it stands. */
function printExposed(exposed: ExposedName): void {
  const m = t();
  if (exposed.state === "removed") console.log(m.exposeRemoved(exposed.dnsName));
  else {
    console.log(m.exposeName(exposed.dnsName, exposed.port, exposed.localUrl));
    console.log(`  ${m.exposeState(exposed.state, exposed.dnsName, exposed.detail)}`);
    if (exposed.firewall) {
      console.log(`  ${m.exposeFirewall(exposed.firewall.tool, exposed.firewall.interface, exposed.port)}`);
      console.log(`    ${exposed.firewall.command}`);
    }
  }
}

function printPierRows(rows: PierRow[]): void {
  const m = t();
  if (rows.length === 0) {
    console.log(m.pierNone);
    return;
  }
  for (const row of rows) {
    const where =
      row.kind === "own"
        ? (row.localUrl ?? "-")
        : m.pierTarget(row.target?.hostname ?? null, row.target?.ipv4 ?? "?");
    console.log(
      `${row.dnsName}  ${row.kind === "own" ? m.pierOwn : m.pierServed}  port ${row.port}  ${where}`,
    );
    console.log(`  ${m.exposeState(row.state, row.dnsName, row.detail)}`);
  }
}

/**
 * `wave expose` and `wave pier status`. Both are the daemon's: it holds the
 * tunnel the pier connects to, and it is the one that answers for the name.
 */
async function runExpose(daemon: DaemonClient): Promise<number> {
  const finish = async <T extends { type: string }>(
    request: Parameters<DaemonClient["request"]>[0],
    wanted: T["type"],
    show: (response: T) => void,
  ): Promise<number> => {
    const response = await daemon.request(request, 60_000);
    daemon.close();
    if (response.type === "error") {
      console.error(said(response));
      return 1;
    }
    if (response.type !== wanted) {
      console.error(t().unexpectedAnswer);
      return 1;
    }
    show(response as unknown as T);
    return 0;
  };

  if (command === "pier") {
    if (positionals[1] !== "status" || positionals.length > 2) {
      console.error(t().pierUsage);
      return 1;
    }
    return finish<{ type: "pier-status"; rows: PierRow[] }>({ command: "pier-status" }, "pier-status", (r) =>
      printPierRows(r.rows),
    );
  }

  if (values.list) {
    return finish<{ type: "exposed-list"; list: ExposedList }>(
      { command: "exposed", controlUrl: values.control },
      "exposed-list",
      ({ list }) => {
        const m = t();
        console.log(m.exposeAllowed(list.allowed));
        console.log(
          m.exposePierAddress(list.pier?.publicIpv4 ?? null, list.pier?.publicIpv6 ?? null, list.zone),
        );
        if (list.names.length === 0) console.log(m.exposeNone);
        for (const name of list.names) printExposed(name);
      },
    );
  }

  if (values.remove !== undefined) {
    if (positionals.length > 1) {
      console.error(t().exposeUsage);
      return 1;
    }
    return finish<{ type: "exposed"; exposed: ExposedName }>(
      { command: "unexpose", controlUrl: values.control, name: values.remove },
      "exposed",
      ({ exposed }) => printExposed(exposed),
    );
  }

  const [, name, localUrl, ...rest] = positionals;
  if (!name || !localUrl || rest.length > 0) {
    console.error(t().exposeUsage);
    return 1;
  }
  const given = values["listen-port"];
  const port = given === undefined ? undefined : Number(given);
  if (port !== undefined && (!Number.isInteger(port) || port < 1 || port > 65535)) {
    console.error(t().exposeListenPort(given ?? ""));
    return 1;
  }
  return finish<{ type: "exposed"; exposed: ExposedName }>(
    { command: "expose", controlUrl: values.control, name, localUrl, port },
    "exposed",
    ({ exposed }) => printExposed(exposed),
  );
}

async function main(): Promise<number> {
  if (values.help || command === "help") {
    console.log(usage);
    return 0;
  }

  // The one binary is also the service and the tray; these are how it runs as
  // either, and what the generated unit files invoke.
  if (command === "daemon") {
    const { runDaemon } = await import("./daemon-main.ts");
    await runDaemon(values);
    return 0;
  }
  if (command === "tray") {
    const { runTray } = await import("@wave/tray");
    await runTray({ socketPath: values.daemon });
    return 0;
  }
  // Filedrop (#230): `wave send [--to <device>] [file...]`. Without files or a
  // device it asks, which is also how a file manager's context menu calls it.
  if (command === "send") {
    const { runSend } = await import("@wave/tray");
    return await runSend({ socketPath: values.daemon, files: positionals.slice(1), to: values.to });
  }
  // Not for typing: DSM runs it as the package's page (packaging/dsm/ui/index.cgi),
  // once per request, and it speaks CGI on stdin and stdout.
  if (command === "dsm-ui") {
    const { runDsmUi } = await import("./dsm-ui.ts");
    await runDsmUi();
    return 0;
  }
  if (command === "install" || command === "uninstall") {
    const { daemonAnswers, homeOf, runInstall, uninstall } = await import("./install.ts");
    const { consoleUserId } = await import("./tray-restart.ts");
    // Windows has no sudo: an elevated prompt keeps the account it was started
    // from, so USERNAME is the person whose session the tray belongs in.
    const user = process.platform === "win32" ? process.env.USERNAME : process.env.SUDO_USER;
    // Asked of the passwd database rather than built from the name: /home/<user>
    // is a convention, and where it does not hold -- a NAS keeping homes on a
    // volume, say -- the guess creates a directory that looks like a home, and
    // the tray unit written into it is one the user's systemd never sees.
    const home = process.env.SUDO_USER ? homeOf(process.env.SUDO_USER) : undefined;
    const update = updateFlags();
    if (typeof update === "string") {
      console.error(update);
      return 1;
    }
    const target = {
      update: Object.keys(update).length > 0 ? update : undefined,
      binaryPath: values.binary,
      group: values.group,
      socketUser: values["socket-user"],
      user,
      // The name the group database knows the account by: on Windows the
      // domain (or machine) comes with it.
      userAccount:
        process.platform === "win32" && user && process.env.USERDOMAIN
          ? `${process.env.USERDOMAIN}\\${user}`
          : undefined,
      userHome: home ?? (process.env.SUDO_USER ? `/home/${process.env.SUDO_USER}` : undefined),
      // Without sudo (a root shell, a package's postinstall) there is no
      // SUDO_UID, and on macOS the tray would then be installed but neither
      // loaded nor restarted: the one at the console is the person it is for.
      userId: process.env.SUDO_UID
        ? Number(process.env.SUDO_UID)
        : process.platform === "darwin"
          ? consoleUserId()
          : undefined,
    };
    if (command === "uninstall") return uninstall(target);
    // --json: the one object goes to stdout and everything a person would
    // read to stderr, so a package script can parse the first and show the
    // second. The object is printed in every case, failures included.
    const report = await runInstall(
      { ...target, noTray: values["no-tray"], socketPath: values.daemon, verify: daemonAnswers },
      undefined,
      values.json ? (message) => console.error(message) : undefined,
    );
    if (values.json) console.log(JSON.stringify(report));
    return report.ok ? 0 : 1;
  }

  let daemon: DaemonClient | null = null;
  if (!values["no-daemon"]) {
    const attempt = await DaemonClient.open(values.daemon);
    if (attempt.ok) {
      daemon = attempt.client;
    } else if (attempt.reason === "denied") {
      // Quietly doing the work here instead would hide the real problem behind
      // a connection error against whatever default the fallback picked up.
      console.error(
        process.platform === "win32"
          ? t().pipeDenied(values.daemon, command)
          : t().socketDenied(values.daemon, command),
      );
      return 1;
    } else if (tunnelNeedsService(command)) {
      console.error(t().tunnelNeedsService);
      return 1;
    } else if (attempt.reason === "unreachable") {
      console.error(t().socketSilent(values.daemon));
    }
  }

  if (command === "version") {
    console.log(`wave ${VERSION} (${PLATFORM})`);
    if (!daemon) return 0;
    const response = await daemon.request({ command: "status" });
    daemon.close();
    if (response.type !== "status") return 0;
    const info = response.status.daemon;
    // The service is a separate process and can be another build: the one
    // before an update restarted it, or one installed from elsewhere.
    if (!info) console.log(t().serviceOlder);
    else if (info.version !== VERSION) console.log(t().serviceRuns(info.version));
    if (info?.update) for (const line of describeUpdate(info.update)) console.log(line);
    return 0;
  }

  if (command === "update") {
    const flags = updateFlags();
    if (typeof flags === "string") {
      console.error(flags);
      return 1;
    }
    // The daemon is the only process that may write the installation, and
    // the only one that holds the signed offers to decide from.
    if (!daemon) {
      console.error(t().updateNeedsService);
      return 1;
    }
    const settingsOnly = Object.keys(flags).length > 0;
    // On Windows an Administrator shows that they are one by being let into the
    // second pipe. Whoever is not asks on the first: an install goes through
    // there, a change to the settings gets the refusal.
    const elevated =
      process.platform === "win32" ? await DaemonClient.connect(adminPipePath(values.daemon)) : null;
    const response = await (elevated ?? daemon).request(
      { command: "update", ...flags, install: !settingsOnly },
      15 * 60 * 1000,
    );
    elevated?.close();
    daemon.close();
    // The daemon ending before it answers is the new build being started:
    // a successful install never gets to reply.
    if (!settingsOnly && response.type === "error" && response.message === DAEMON_CLOSED) {
      console.log(t().installedRestarting);
      return 0;
    }
    if (response.type === "error") {
      console.error(said(response));
      return 1;
    }
    if (response.type !== "update") {
      console.error(t().unexpectedAnswer);
      return 1;
    }
    const answer = readNotice(response, locale());
    // The refusal goes to stderr and ends in a failure, but the status is
    // still shown: someone who may not install can still see what is on offer.
    const refused = response.notice?.code === "update-admin-only";
    if (answer) (refused ? console.error : console.log)(answer);
    for (const line of describeUpdate(response.update)) console.log(line);
    return refused ? 1 : 0;
  }

  if (command === "serve") {
    if (!daemon) {
      console.error(t().serveNeedsService);
      return 1;
    }
    const name = positionals[1];
    const localUrl = positionals[2];
    if (
      (values.list && (positionals.length !== 1 || values.remove)) ||
      (values.remove && positionals.length !== 1) ||
      (!values.list && !values.remove && (!name || !localUrl || positionals.length !== 3))
    ) {
      console.error(t().serveUsage);
      daemon.close();
      return 1;
    }
    const response = await daemon.request(
      values.list
        ? { command: "local-services", controlUrl: values.control }
        : values.remove
          ? { command: "unserve", controlUrl: values.control, name: values.remove }
          : {
              command: "serve",
              controlUrl: values.control,
              name: name as string,
              localUrl: localUrl as string,
            },
      60_000,
    );
    daemon.close();
    if (response.type === "error") {
      console.error(said(response));
      return 1;
    }
    if (response.type !== "local-services") {
      console.error(t().unexpectedAnswer);
      return 1;
    }
    if (!response.services.length) console.log(t().serveNone);
    for (const service of response.services)
      console.log(
        `${service.url ?? service.name} → ${service.localUrl}\n  ${t().serveState[service.state]}${service.detail ? `: ${service.detail}` : ""}`,
      );
    return 0;
  }

  if (command === "expose" || command === "pier") {
    if (!daemon) {
      console.error(t().exposeNeedsService);
      return 1;
    }
    return runExpose(daemon);
  }

  if (command === "login") {
    // The server is the argument, not a setting: a device joins a wave by
    // naming it, and may name several.
    const typed = positionals[1] ?? values.control;
    if (!typed) {
      console.error(t().nameTheServer);
      return 1;
    }
    // Refused here rather than stored: an address that is not one becomes an
    // enrolment that can never come up and sits in the list looking real.
    const url = normaliseControlUrl(typed);
    if (!url) {
      console.error(t().notAControlUrl(typed));
      return 1;
    }
    // A further wave at a server this device is already in needs the daemon:
    // it is the one that keeps several enrolments apart.
    if (!daemon && values["new-wave"]) {
      console.error(t().newWaveNeedsDaemon);
      return 1;
    }
    if (!daemon) return runHere(url, values["auth-key"] || undefined);

    // Painted while we wait, because the approval link only ever travels on
    // the status stream: the answer to this request does not come until
    // somebody has opened that link. Awaiting the answer alone printed nothing
    // at all for as long as the approval took -- which is what `wave login`
    // did on Windows the moment there was a daemon there to ask.
    const stream = await openStatusStream();
    const response = await daemon.request(
      {
        command: "login",
        controlUrl: url,
        authKey: values["auth-key"] || undefined,
        newWave: values["new-wave"] || undefined,
      },
      ENROL_WAIT_MS,
    );
    stream?.close();
    daemon.close();
    if (response.type !== "status") {
      if (process.stdout.isTTY) process.stdout.write("\n");
      console.error(response.type === "error" ? said(response) : t().unexpectedAnswer);
      return 1;
    }
    paint(renderStatus(response.status));
    return 0;
  }

  if (command === "up") {
    if (daemon) return followDaemon(daemon, positionals[1]);

    // Without a daemon only one tunnel can run here, so the wave has to be
    // decided before anything starts -- and `up` never joins a new one.
    const picked = await pickProfile(values.state, positionals[1]);
    if (typeof picked === "string") {
      console.error(picked);
      return 1;
    }
    return runHere(picked.controlUrl);
  }

  if (daemon) {
    if (command === "status") {
      // Live like `wave up`, because that is what the numbers here are: a
      // path, an RTT and a handshake age only say something while they move.
      // Watched on this connection rather than a second one -- nothing is
      // asked of the daemon afterwards, so nothing can be mistaken for the
      // answer to it.
      if (isLive()) {
        await daemon.watch((status: Status) => paint(renderStatus(status, WATCH_HINT)));
        await untilInterrupted();
        daemon.close();
        process.stdout.write("\n");
        return 0;
      }

      const response = await daemon.request({ command: "status" });
      daemon.close();
      if (response.type !== "status") {
        console.error(response.type === "error" ? said(response) : t().unexpectedAnswer);
        return 1;
      }
      // Nobody interrupts a single printed snapshot, so it gets no footer.
      console.log(renderStatus(response.status, null));
      return 0;
    }
    if (command === "down") {
      const response = await daemon.request({ command: "down", controlUrl: positionals[1] });
      daemon.close();
      if (response.type === "error") {
        console.error(said(response));
        return 1;
      }
      console.log(t().down);
      return 0;
    }
    if (command === "certs") {
      const response = await daemon.request({ command: "certs" });
      daemon.close();
      if (response.type !== "certs") {
        console.error(response.type === "error" ? said(response) : t().unexpectedAnswer);
        return 1;
      }
      printCertificates(response.certs);
      return 0;
    }

    if (command === "cert") {
      // Certificates need no tunnel, only the enrolment -- but the enrolment
      // belongs to the daemon wherever there is one, keys, files and all.
      const code = await certAttempts(async () => {
        const response = await daemon.request(
          {
            command: "cert",
            controlUrl: values.control,
            names: positionals.length > 1 ? positionals.slice(1) : undefined,
            wildcard: values.wildcard,
            dsm: dsmChoice(),
          },
          // Issuance waits for a CA to validate DNS; minutes, not seconds.
          15 * 60 * 1000,
        );
        if (response.type === "certs") return { certs: response.certs };
        if (response.type === "cert-waiting") return { waiting: response.waiting };
        return { error: response.type === "error" ? said(response) : t().unexpectedAnswer };
      });
      daemon.close();
      return code;
    }

    if (command === "logout") {
      const url = positionals[1];
      if (!url) {
        // Never a bulk operation: it throws keys away.
        console.error(t().nameTheWaveToLeave);
        return 1;
      }
      const response = await daemon.request({ command: "logout", controlUrl: url });
      daemon.close();
      if (response.type === "error") {
        console.error(said(response));
        return 1;
      }
      console.log(t().left(waveLabel(url)));
      return 0;
    }
  }

  if (command === "profiles") {
    // Asked of the daemon whenever there is one, because it owns the state
    // this machine actually runs on. Reading the file directly would show an
    // unprivileged caller its own empty state and call it the truth.
    const rows: { label: string; where: string; controlUrl: string }[] = [];
    if (daemon) {
      const response = await daemon.request({ command: "status" });
      daemon.close();
      if (response.type !== "status") {
        console.error(response.type === "error" ? said(response) : t().unexpectedAnswer);
        return 1;
      }
      for (const profile of response.status.profiles) {
        rows.push({
          // The wave's own name: with several at one server, its host would
          // name them all alike. That name is also what `up`, `down` and
          // `logout` take.
          label: profileName(profile),
          where: profile.interfaceName ?? profile.state,
          controlUrl: profileKeyOf(profile),
        });
      }
    } else {
      for (const profile of await loadProfiles(values.state)) {
        rows.push({
          label: profile.label ?? waveLabel(profile.controlUrl),
          where: profile.nodeId ? profile.interfaceName : t().notEnrolledRow,
          controlUrl: profileKey(profile),
        });
      }
    }

    if (rows.length === 0) {
      console.log(t().notEnrolled);
      return 0;
    }
    const width = Math.max(...rows.map((row) => row.label.length));
    for (const row of rows) {
      console.log(`${row.label.padEnd(width)}  ${row.where.padEnd(12)}  ${row.controlUrl}`);
    }
    return 0;
  }

  if (command === "certs") {
    const { certPaths, isCertName } = await import("./certs.ts");
    printCertificates(
      (await loadProfiles(values.state)).flatMap((profile) =>
        profile.certs
          .filter((record) => isCertName(record.name))
          .map((record) => ({
            controlUrl: profile.controlUrl,
            ...record,
            ...certPaths(values.state, record.name),
          })),
      ),
    );
    return 0;
  }

  if (command === "cert") {
    // The positional here is the *name*, not a wave -- so the wave comes from
    // --control, the way it does for a login. Handing the name to the picker
    // would look for a wave called laptop.wave.example.com and find none.
    const { issueCertificate } = await import("./certs.ts");
    const wave = await pickProfile(values.state, values.control);
    if (typeof wave === "string") {
      console.error(wave);
      return 1;
    }
    return certAttempts(async () => {
      try {
        const result = await issueCertificate({
          statePath: values.state,
          profile: wave,
          names: positionals.length > 1 ? positionals.slice(1) : undefined,
          wildcard: values.wildcard,
          dsm: dsmChoice(),
          log,
        });
        return "waiting" in result
          ? { waiting: { name: result.name, records: result.waiting } }
          : { certs: [{ controlUrl: wave.controlUrl, ...result.issued }] };
      } catch (error) {
        return { error: error instanceof Error ? error.message : String(error) };
      }
    });
  }

  const picked = await pickProfile(values.state, positionals[1]);
  if (typeof picked === "string") {
    console.error(picked);
    return 1;
  }
  const state = picked;

  // Darwin names the interface itself, so the state's name is only a label.
  const linkName = resolveInterfaceName(state.interfaceName);

  if (command === "logout") {
    // Tell the control server first, while the keys are still around; failing
    // to reach it must not leave the device half-enrolled locally.
    try {
      await new ControlClient(state).logout();
      log("removed this device from the wave");
    } catch (error) {
      log(`could not reach the control server (${error instanceof Error ? error.message : String(error)})`);
      log("removing the local enrolment anyway");
    }
    await platformLink()
      .remove(linkName)
      .catch(() => {});
    await removeProfile(values.state, state.controlUrl);
    log(`left ${waveLabel(state.controlUrl)}`);
    return 0;
  }

  if (command === "down") {
    // On Linux removing the interface stops the userspace WireGuard process;
    // on Darwin it is the other way round, which is the backend's problem.
    await platformLink().remove(linkName);
    log(`${linkName} is down`);
    return 0;
  }

  if (command === "status") {
    const { WgControl, defaultSocketPath } = await import("./wgctl.ts");
    const control = new WgControl(values.socket ?? defaultSocketPath(linkName));

    // All there is without a daemon: what WireGuard itself knows. No paths and
    // no RTTs -- those live in the magic socket, and that belongs to whichever
    // process runs the tunnel.
    const lines = async (): Promise<string[]> => {
      const device = await control.getDevice();
      const m = t();
      const out = [m.wgInterface(linkName, state.nodeId ?? null, device.listenPort)];
      if (device.peers.length === 0) out.push(m.wgNoPeers);
      for (const peer of device.peers) {
        const handshake = peer.lastHandshakeSeconds
          ? m.wgAgo(Math.round(Date.now() / 1000 - peer.lastHandshakeSeconds))
          : m.wgNever;
        out.push(m.wgPeer(peer.allowedIps.join(","), peer.endpoint ?? null, handshake));
      }
      return out;
    };

    if (!isLive()) {
      for (const line of await lines()) console.log(line);
      return 0;
    }

    // The interface can go away under us -- `wave down` in another terminal,
    // or the process that holds the tunnel ending. That is something to show
    // and keep watching, not something to crash on: it may well come back.
    const repaint = async () => {
      const body = await lines().catch((error: unknown) => [
        t().wgSilent(linkName, error instanceof Error ? error.message : String(error)),
      ]);
      paint([...body, "", WATCH_HINT].join("\n"));
    };
    await repaint();
    const timer = setInterval(() => void repaint(), 1000);

    await untilInterrupted();
    clearInterval(timer);
    process.stdout.write("\n");
    return 0;
  }

  console.error(t().unknownCommand(command, usage));
  return 1;
}

type CertAttempt = { certs: CertificateStatus[] } | { waiting: CertWaiting } | { error: string };

/** How long to keep asking while somebody creates a record, and how often. */
const MANUAL_DEADLINE_MS = 30 * 60 * 1000;
const MANUAL_INTERVAL_MS = 15_000;

/**
 * Asks until there is a certificate, an error, or the patience runs out.
 *
 * One loop for both ways of asking, because the manual mode is the same on
 * either: the order lives on the server, and every further attempt takes it up
 * where it was rather than starting another one. That is what makes Ctrl-C
 * harmless and `wave cert` repeatable.
 */
async function certAttempts(attempt: () => Promise<CertAttempt>): Promise<number> {
  const deadline = Date.now() + MANUAL_DEADLINE_MS;
  let announced = false;

  for (;;) {
    const result = await attempt();
    if ("error" in result) {
      console.error(result.error);
      return 1;
    }
    if ("certs" in result) {
      printCertificates(result.certs);
      return 0;
    }

    // Said once. Repeating it every fifteen seconds would bury the record
    // itself, which is the one thing on the screen that has to stay readable.
    if (!announced) {
      printRecords(result.waiting);
      announced = true;
    }
    if (Date.now() >= deadline) {
      console.error(t().stillWaiting);
      return 1;
    }
    await Bun.sleep(MANUAL_INTERVAL_MS);
  }
}

/** What somebody has to put in the zone, in the shape a DNS form asks for. */
function printRecords(waiting: CertWaiting): void {
  console.log(t().recordsIntro(waiting.name));
  for (const record of waiting.records) {
    console.log(`  name   ${record.name}`);
    console.log("  type   TXT");
    console.log(`  value  ${record.value}`);
    console.log("");
  }
  console.log(t().recordsOutro);
}

/** One line per certificate: what it is for, until when, and where it is. */
function printCertificates(certs: CertificateStatus[]): void {
  if (certs.length === 0) {
    console.log(t().noCertificates);
    return;
  }
  const width = Math.max(...certs.map((cert) => cert.name.length));
  for (const cert of certs) {
    console.log(`${cert.name.padEnd(width)}  ${t().certUntil(cert.notAfter)}  ${cert.chainPath}`);
  }
}

process.exit(await main());
