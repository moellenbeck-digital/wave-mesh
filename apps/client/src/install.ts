import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { DaemonClient, DEFAULT_SOCKET_PATH, VERSION } from "@wave/ipc";
import type { UpdateChannel } from "@wave/proto";
import { planFileManager, windowsVerb } from "./file-manager.ts";
import { windowsInstallDir } from "./link-windows.ts";
import { t } from "./messages.ts";
import { defaultStatePath, updateUpdateSettings } from "./state.ts";
import { addToMachinePath, pathEntryFor, removeFromMachinePath } from "./windows-path.ts";
import { windowsTrayBinary, writeTrayBinary } from "./windows-tray-binary.ts";
import {
  findWintun,
  findWireguardGo,
  missingMessage,
  missingWintunMessage,
  WINTUN_DLL,
} from "./wireguard-go.ts";

/**
 * Sets the client up as a service, so one binary and one command are enough.
 *
 * The file contents are built by pure functions: what lands in a system
 * directory should be reviewable and testable without running anything.
 */

export interface InstallPlan {
  /**
   * Whether this plan sets up the tray's autostart. False under `--no-tray`,
   * and also where there is no account to run it as -- the report says what
   * the machine got, not what was asked for.
   */
  tray: boolean;
  /**
   * `--no-tray` on Windows: put back a tray that was there before, but only
   * that. `probe` asks whether the task exists (exit 0 if it does) and runs
   * before anything is stopped; if it did, `command` starts it again at the
   * end, as an optional step. Nothing is created: without the task, nothing runs.
   */
  trayRestart?: { probe: string[]; command: string[] };
  /** The group that owns the control socket; null where there is no such thing (Windows). */
  socketGroup: string | null;
  /**
   * Commands to run before anything is written.
   *
   * Only Windows needs this, and it needs it badly: a running executable cannot
   * be replaced there, so an upgrade that does not stop the daemon first fails
   * on the binary and leaves the old one in place. Unix has no such rule --
   * renaming over a running file is exactly what {@link replaceFile} relies on.
   *
   * Every step here is best effort and its failure is never reported: on a
   * first install there is nothing to stop, and the binary these steps invoke
   * does not exist yet. Classifying the failures instead is not on the table,
   * because `schtasks` is localised -- on a German Windows its errors are
   * German -- and Bun truncates a Windows exit status to eight bits, so
   * neither the text nor the number is something to match on.
   */
  before?: string[][];
  /**
   * Files to write, in order.
   *
   * `encoding` exists for one file: schtasks has always accepted a UTF-16
   * task definition and only newer Windows takes UTF-8, and "newer" is not
   * something an installer gets to assume.
   */
  files: Array<{ path: string; content: string; mode?: number; encoding?: "utf8" | "utf16le" }>;
  /** Commands to run afterwards. A failure among these fails the install. */
  commands: string[][];
  /**
   * Commands whose failure is worth saying and not worth failing over.
   *
   * The tray is not the tunnel. A NAS has no session to put an icon in, its
   * systemd may be too old for what the unit wants, and there may be no user
   * bus at all -- none of which stops the daemon from carrying traffic. Counted
   * as failures, they made `wave install` end in "wave is not set up" on a
   * machine where the tunnel was up and working, which is the one thing the
   * closing line must not get wrong.
   */
  optional?: string[][];
  /** Shown to the user when there is something left for them to do. */
  notes: string[];
  /**
   * A group the install is supposed to bring into being, checked afterwards.
   *
   * Whether the socket can be reached is decided by the group database and by
   * nothing else -- not by which tool was available, and not by what it
   * returned. Synology's `synogroup` is why this is a check and not a trusted
   * exit status: its spelling is not something to take on faith, and a wrong
   * guess has to leave the person with the same clear instruction as no tool
   * at all rather than with a usage message.
   */
  requiresGroup?: string;
  /**
   * The group the plan's own commands create and fill, on the two systems
   * whose groups `groupExists` cannot see (Directory Services, the Windows
   * account database). Once those commands have succeeded the person is told
   * to sign in again; there is nothing to check afterwards, because the
   * commands are the only way to ask.
   */
  joinsGroup?: { name: string; member: string | null };
}

/**
 * Where a tool actually is, even when PATH does not say so.
 *
 * `sudo` hands root a PATH assembled for a login shell, and on plenty of
 * systems that PATH has no sbin in it -- while groupadd, usermod and runuser
 * live nowhere else. Spawned by bare name they then fail with "Executable not
 * found in $PATH" on a machine where the file is sitting in /usr/sbin, which
 * reads as "this system cannot do it" when it means "you cannot see it from
 * here". Seen on Synology DSM, where the whole install came apart on it.
 *
 * PATH comes first regardless: an operator who put something ahead of the
 * system copy meant it.
 */
const TOOL_DIRS = [
  "/usr/local/sbin",
  "/usr/local/bin",
  "/usr/sbin",
  "/usr/bin",
  "/sbin",
  "/bin",
  // Synology keeps its own administration tools here, and PATH says nothing
  // about it even for root: `synogroup` answered "Permission denied" from a
  // user shell, which means it was found and would have run as root.
  "/usr/syno/sbin",
  "/usr/syno/bin",
];

/** Finds the program behind a command name, or says there is none. */
export type Lookup = (name: string) => string | null;

export function findTool(
  name: string,
  env: NodeJS.ProcessEnv = process.env,
  exists: (path: string) => boolean = existsSync,
): string | null {
  for (const dir of [...(env.PATH ?? "").split(":").filter(Boolean), ...TOOL_DIRS]) {
    const candidate = join(dir, name);
    if (exists(candidate)) return candidate;
  }
  return null;
}

/**
 * The first candidate whose program exists, spelled out with its full path.
 *
 * One job, several tools that can do it: groupadd where shadow-utils is
 * installed, busybox's addgroup where it is not. Choosing here rather than
 * running all of them means a machine that has one of them sees no failure at
 * all, and a machine that has none gets told so in a note instead of a stack
 * of "not found" lines.
 */
export function firstAvailable(candidates: string[][], lookup: Lookup): string[] | null {
  for (const [name, ...rest] of candidates) {
    if (!name) continue;
    const path = lookup(name);
    if (path) return [path, ...rest];
  }
  return null;
}

/** An account's line in the passwd database, split into what we need of it. */
function passwdEntry(user: string, passwd: string): { gid: string; home: string } | null {
  try {
    for (const line of readFileSync(passwd, "utf8").split("\n")) {
      const [name, , , gid, , home] = line.split(":");
      if (name === user && gid) return { gid, home: home ?? "" };
    }
  } catch {
    // No database to read; every caller has a fallback.
  }
  return null;
}

/**
 * Where the account's home really is.
 *
 * /home/<name> is the common arrangement and not the rule: a NAS puts them on
 * a volume, macOS in /Users, older Unixes in /export/home. Guessing writes the
 * tray unit into a directory that looks like a home and is not one -- it gets
 * created, nothing complains, and `systemctl --user` never finds the unit.
 */
export function homeOf(user: string, passwd = "/etc/passwd"): string | null {
  const home = passwdEntry(user, passwd)?.home;
  return home ? home : null;
}

/** Whether a group is in the database, which is what decides the socket. */
export function groupExists(name: string, group = "/etc/group"): boolean {
  try {
    for (const entry of readFileSync(group, "utf8").split("\n")) {
      if (entry.split(":")[0] === name) return true;
    }
  } catch {
    // Unreadable is as good as absent: the daemon reads the same file.
  }
  return false;
}

/** The account's own group, from the passwd and group databases. */
export function primaryGroupOf(user: string, passwd = "/etc/passwd", group = "/etc/group"): string | null {
  const gid = passwdEntry(user, passwd)?.gid;
  if (!gid) return null;
  try {
    for (const entry of readFileSync(group, "utf8").split("\n")) {
      const [groupName, , groupId] = entry.split(":");
      if (groupId === gid && groupName) return groupName;
    }
  } catch {
    // No databases to read: the caller falls back to a dedicated group.
  }
  // Nameless but real: chown takes a number just as happily as a name, and on
  // a system whose groups come from a directory service that is all there is.
  return gid;
}

/** The group the install creates where the account has none of its own to use. */
export const DEDICATED_GROUP = "wave";

/**
 * Which group may use the control socket.
 *
 * A dedicated "wave" group is the tidy answer for a shared machine, but it has
 * a sharp edge: a group added during install does not apply to sessions that
 * are already running, so the person who just installed it cannot use their own
 * tunnel until they log out and back in. Where the account has a group of its
 * own -- the usual arrangement on Linux and macOS -- that group is already
 * active, belongs to exactly that person, and needs no such detour.
 */
export function chooseSocketGroup(
  options: { group?: string; user?: string; platform?: NodeJS.Platform },
  passwd?: string,
  groups?: string,
): string {
  if (options.group) return options.group;
  // macOS keeps its accounts in Directory Services, so /etc/passwd knows
  // nothing about them and there is no group named after the user to find --
  // and "admin", the group every account that can run this install has, is
  // the wrong answer: a Standard account is not in it, and the person the
  // daemon is for is exactly that. Both macOS and Windows therefore get the
  // dedicated group, which the install creates and fills.
  if (options.platform === "darwin" || options.platform === "win32") return DEDICATED_GROUP;
  if (!options.user) return "wave";
  const own = primaryGroupOf(options.user, passwd, groups);
  return own === options.user ? own : "wave";
}

export interface InstallOptions {
  /** Where the binary should live once installed. */
  binaryPath?: string;
  /** The human's account, so the tray can run in their session. */
  user?: string;
  /**
   * The account as the group database names it, where that is not just `user`:
   * on Windows `DOMAIN\\name`, which `Add-LocalGroupMember` needs to find a
   * domain account. Only used to join the group.
   */
  userAccount?: string;
  userHome?: string;
  userId?: number;
  platform?: NodeJS.Platform;
  /** Group allowed to use the control socket; chosen automatically otherwise. */
  group?: string;
  /**
   * A user who owns the control socket beside root -- on Synology the
   * package's user, whose page in DSM talks to the daemon (`scripts/setup`).
   * Linux only: it is the one platform with a package that needs it.
   */
  socketUser?: string;
  /**
   * `--no-tray`: set up the daemon and the socket, and no tray autostart.
   * For a desktop launcher that brings its own icon. Whatever tray autostart
   * is already there is left exactly as it is -- this never removes one.
   */
  noTray?: boolean;
  /** The control socket's path, reported to the caller; the daemon decides where it really is. */
  socketPath?: string;
  /**
   * Asked once everything else went through: does the daemon answer on that
   * socket? Absent, the install trusts its commands -- which is what the
   * tests do; the CLI passes {@link daemonAnswers}.
   */
  verify?: (socketPath: string) => Promise<boolean>;
  /** Where the account databases are; overridden by the tests. */
  passwdPath?: string;
  groupPath?: string;
  /** How a command name is turned into a program; overridden by the tests. */
  lookup?: Lookup;
  /**
   * `--channel` and `--auto-update` (D13). Written to the daemon's state file
   * before the service starts, so its first `hello` already carries them.
   */
  update?: { channel?: UpdateChannel | null; autoUpdate?: boolean };
  /** Where the daemon keeps its state; overridden by the tests. */
  statePath?: string;
}

export const LINUX_SERVICE = "/etc/systemd/system/wave.service";
export const LINUX_ENV = "/etc/wave/wave.env";
export const DARWIN_DAEMON_PLIST = "/Library/LaunchDaemons/net.wave.daemon.plist";
export const DARWIN_TRAY_PLIST = "/Library/LaunchAgents/net.wave.tray.plist";
/**
 * The scheduled task that carries the daemon, and the file describing it.
 *
 * A task and not a service, for a measured reason: a Windows service has to
 * call StartServiceCtrlDispatcher and hold ServiceMain on the SCM's thread
 * until it stops, and Bun's FFI cannot hold a thread that way -- a JSCallback
 * called from a foreign thread returns to it at once when it is threadsafe and
 * never runs at all when it is not. `sc create` on wave.exe therefore always
 * ended in 1053, "did not respond to the start or control request in a timely
 * fashion". A task run as S-1-5-18 gives the one thing that actually matters
 * here, a daemon running as LocalSystem, which is what wireguard-go's UAPI
 * pipe demands.
 */
export const WINDOWS_DAEMON_TASK = "wave daemon";
/**
 * Where the task definitions are written: beside the binary, under Program
 * Files, where only administrators and the system may write.
 *
 * Not under ProgramData, where they used to be. There every account may create
 * folders and keeps full control of what it created -- so a standard user who
 * made `ProgramData\wave` first could swap the definition between this
 * installer writing it and `schtasks /create` reading it, and the task that
 * came of it ran their command as LocalSystem.
 */
export const windowsTaskDefinition = (env: NodeJS.ProcessEnv = process.env): string =>
  join(windowsInstallDir(env), "wave-daemon.xml");
/** The scheduled task that starts the tray in the user's session. */
export const WINDOWS_TRAY_TASK = "wave tray";
export const windowsTrayTaskDefinition = (env: NodeJS.ProcessEnv = process.env): string =>
  join(windowsInstallDir(env), "wave-tray.xml");

/**
 * The task definition. Written as a file rather than assembled from schtasks
 * flags because two of these settings have no flag: restarting after a crash,
 * and running without a time limit -- and a daemon that Task Scheduler stops
 * after three days is worse than no daemon, because it looks like a network
 * fault.
 *
 * PT1M is the floor Task Scheduler enforces on a restart interval; the systemd
 * unit restarts after two seconds and `sc failure` could too, so this is the
 * one place where the task is genuinely worse than a service.
 */
const xmlText = (value: string): string =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * The frame both tasks share, so that neither can quietly drift from the other.
 *
 * The settings below are the reason these are files and not schtasks flags at
 * all: `RestartOnFailure` and `ExecutionTimeLimit` have none, and both matter
 * to both tasks. Without the time limit Task Scheduler stops the job after
 * three days -- for the daemon a failure that reads as a network fault, for the
 * tray an icon that is simply gone one morning. The battery settings are here
 * for the same kind of reason: their defaults keep a task from starting on
 * battery, which on a laptop is most of the time.
 */
function windowsTask(parts: {
  description: string;
  triggers: string;
  principal: string;
  binary: string;
  args: string;
}): string {
  return `<?xml version="1.0" encoding="UTF-16"?>
<!-- Written by \`wave install\`. -->
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>${parts.description}</Description>
  </RegistrationInfo>
  <Triggers>
${parts.triggers}
  </Triggers>
  <Principals>
    <Principal id="Author">
${parts.principal}
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>false</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <IdleSettings>
      <StopOnIdleEnd>false</StopOnIdleEnd>
      <RestartOnIdle>false</RestartOnIdle>
    </IdleSettings>
    <RestartOnFailure>
      <Interval>PT1M</Interval>
      <Count>999</Count>
    </RestartOnFailure>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>5</Priority>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>${xmlText(parts.binary)}</Command>
      <Arguments>${parts.args}</Arguments>
    </Exec>
  </Actions>
</Task>
`;
}

export function windowsTaskXml(binary: string, group?: string): string {
  return windowsTask({
    description: "wave-mesh tunnel daemon",
    triggers: `    <BootTrigger>
      <Enabled>true</Enabled>
    </BootTrigger>`,
    principal: `      <UserId>S-1-5-18</UserId>
      <RunLevel>HighestAvailable</RunLevel>`,
    binary,
    // The daemon's own default is the group `wave`; anything else is named.
    args: group && group !== DEDICATED_GROUP ? `daemon --group "${xmlText(group)}"` : "daemon",
  });
}

/**
 * The tray is the user's, not the machine's.
 *
 * So it logs on with them rather than booting with the machine, and it runs
 * with an interactive token at their own privilege level: an icon belongs in a
 * session, and an elevated one could not be clicked by the desktop it sits in.
 * `InteractiveToken` is also what lets the task be registered without their
 * password -- the same trade `/it` makes on the command line, except that a
 * file can carry the two settings a flag cannot.
 *
 * It starts the tray's own copy of the binary: wave.exe would open a console
 * window (see windows-tray-binary.ts).
 */
export function windowsTrayTaskXml(binary: string, user: string): string {
  return windowsTask({
    description: "wave-mesh tray icon",
    triggers: `    <LogonTrigger>
      <Enabled>true</Enabled>
      <UserId>${xmlText(user)}</UserId>
    </LogonTrigger>`,
    principal: `      <UserId>${xmlText(user)}</UserId>
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>`,
    binary: windowsTrayBinary(binary),
    args: "tray",
  });
}

/**
 * How long a service manager gives the daemon to stop before it kills it. A
 * daemon killed while it is still shutting forwarding leaves the gate open; see
 * stop-time.test.ts for the sum.
 */
export const STOP_TIMEOUT_SECONDS = 654;

export function systemdService(binary: string, group = "wave", socketUser?: string): string {
  const owner = socketUser ? `\nEnvironment=WAVE_SOCKET_USER=${socketUser}` : "";
  return `# Written by \`wave install\`.
[Unit]
Description=wave-mesh tunnel
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
EnvironmentFile=-${LINUX_ENV}
Environment=WAVE_SOCKET_GROUP=${group}${owner}
ExecStart=${binary} daemon
Restart=always
RestartSec=2
TimeoutStopSec=${STOP_TIMEOUT_SECONDS}
RuntimeDirectory=wave
StateDirectory=wave

[Install]
WantedBy=multi-user.target
`;
}

export function systemdTrayService(binary: string): string {
  return `# Written by \`wave install\`. Runs in the desktop session, unprivileged.
[Unit]
Description=wave-mesh tray icon
PartOf=graphical-session.target
After=graphical-session.target

[Service]
Type=simple
ExecStart=${binary} tray
Restart=on-failure
RestartSec=3

[Install]
WantedBy=graphical-session.target
`;
}

const plist = (label: string, args: string[], extra: string): string =>
  `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key>
  <array>
${args.map((arg) => `    <string>${arg}</string>`).join("\n")}
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
${extra}</dict>
</plist>
`;

export function launchdDaemon(binary: string, group = DEDICATED_GROUP): string {
  // Without WAVE_SOCKET_GROUP the daemon leaves the socket root-only, and the
  // tray -- which runs in the user's session, not as root -- could never read it.
  const variables = `<key>WAVE_SOCKET_GROUP</key><string>${group}</string>`;
  return plist(
    "net.wave.daemon",
    [binary, "daemon"],
    `  <key>EnvironmentVariables</key>\n  <dict>${variables}</dict>\n`,
  );
}

export const launchdTray = (binary: string): string => plist("net.wave.tray", [binary, "tray"], "");

/**
 * What to say when no tool on this machine can make a group.
 *
 * Naming the way out matters more than naming the lack: without the group the
 * socket stays root-only, and the person is left with `sudo wave status` and
 * no idea why. Reinstalling against a group they already have is the fix that
 * needs nothing installed.
 */
export function groupByHand(name: string, own: string | null): string {
  // The account's own group by name rather than "<name>": on the machine this
  // was written for it is `users`, which is not something anyone guesses, and
  // an instruction with a placeholder in it is one more thing to look up. The
  // cost is said out loud, because on a NAS that group tends to be everyone.
  return t().groupByHand(name, own);
}

/**
 * How to let one more account use the daemon, said as the command to run.
 * The group is whatever the socket belongs to, so this works for `--group` too.
 */
export function addMemberHint(platform: NodeJS.Platform, group: string): string {
  return platform === "win32"
    ? `net localgroup ${group} <name> /add  (elevated prompt)`
    : `sudo dseditgroup -o edit -a <name> -t user ${group}`;
}

/**
 * macOS: make the group in Directory Services, then put the account in it.
 *
 * Both are idempotent without trusting the tool's exit status: `dseditgroup`
 * fails on a group that exists, so the group is read first and only made when
 * that fails; the account is checked with `checkmember` the same way. The
 * account goes in as a positional parameter, never into the script text.
 */
export function darwinGroupCommands(group: string, user: string | undefined): string[][] {
  const tool = "/usr/sbin/dseditgroup";
  const commands = [
    ["/bin/sh", "-c", `${tool} -o read "$1" >/dev/null 2>&1 || ${tool} -o create "$1"`, "sh", group],
  ];
  if (user) {
    commands.push([
      "/bin/sh",
      "-c",
      `${tool} -o checkmember -m "$2" "$1" >/dev/null 2>&1 || ${tool} -o edit -a "$2" -t user "$1"`,
      "sh",
      group,
      user,
    ]);
  }
  return commands;
}

/** A string as PowerShell reads it between single quotes. */
const powershellQuote = (text: string): string => `'${text.replaceAll("'", "''")}'`;

/**
 * Windows: the local group and its member, through the LocalAccounts cmdlets.
 *
 * `net localgroup` would do, but "already exists" and "already a member" can
 * only be told from other failures by reading its text, and that is localised.
 * The cmdlets throw typed exceptions instead, so exactly those two are caught
 * and everything else ends the script with a failing status.
 */
export function windowsGroupCommands(group: string, account: string | undefined): string[][] {
  const powershell = (script: string): string[] => [
    "powershell.exe",
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    script,
  ];
  const commands = [
    powershell(
      `try { New-LocalGroup -Name ${powershellQuote(group)} -Description 'wavemesh: may use the daemon' -ErrorAction Stop | Out-Null } ` +
        "catch [Microsoft.PowerShell.Commands.GroupExistsException] { exit 0 }",
    ),
  ];
  if (account) {
    commands.push(
      powershell(
        `try { Add-LocalGroupMember -Group ${powershellQuote(group)} -Member ${powershellQuote(account)} -ErrorAction Stop } ` +
          "catch [Microsoft.PowerShell.Commands.MemberExistsException] { exit 0 }",
      ),
    );
  }
  return commands;
}

/** Everything the install would do, without doing any of it. */
export function planInstall(options: InstallOptions = {}): InstallPlan {
  const plan = planPlatform(options);
  const platform = options.platform ?? process.platform;
  // Only where the tray is set up: the entry sends, and the other end needs a
  // tray to receive. `--no-tray` leaves everything of the desktop alone, and
  // so does an install that knows no account to put it in.
  if (!plan.tray || (platform !== "linux" && platform !== "darwin" && platform !== "win32")) return plan;

  // "Send with wave" in the file manager (#230). Per-user files go where the
  // install knows the account's home; the Windows verb is machine-wide.
  const binary = options.binaryPath ?? defaultBinaryPath(platform);
  const fm = planFileManager({
    platform,
    binary,
    home: options.userHome,
    // The console-less copy, which only exists where the tray is installed.
    windowsRunner: platform === "win32" ? windowsTrayBinary(binary) : binary,
  });
  if (fm.files.length === 0 && fm.commands.length === 0) return plan;

  // The install runs as root and creates these directories, which would then
  // be root's inside the person's home. Every directory from the home down to
  // the file, and the file, go back to the person.
  const user = options.user;
  const home = options.userHome;
  const owned: string[] = [];
  if (user && home && platform !== "win32") {
    const group =
      platform === "linux"
        ? (primaryGroupOf(user, options.passwdPath ?? "/etc/passwd", options.groupPath ?? "/etc/group") ??
          user)
        : null;
    const owner = group ? `${user}:${group}` : user;
    const seen = new Set<string>();
    for (const file of fm.files) {
      let dir = dirname(file.path);
      const chain = [file.path];
      while (dir.startsWith(`${home}/`) && dir.length > home.length) {
        chain.push(dir);
        dir = dirname(dir);
      }
      for (const path of chain.reverse()) {
        if (seen.has(path)) continue;
        seen.add(path);
        owned.push(path);
      }
    }
    return {
      ...plan,
      files: [...plan.files, ...fm.files],
      commands: [...plan.commands, ...fm.commands],
      optional: [...(plan.optional ?? []), ...owned.map((path) => ["chown", owner, path])],
      notes: [...plan.notes, ...fm.notes],
    };
  }
  return {
    ...plan,
    files: [...plan.files, ...fm.files],
    // After everything else: a failing registry write is worth saying, but the
    // tunnel does not wait for the context menu.
    optional: [...(plan.optional ?? []), ...fm.commands],
    notes: [...plan.notes, ...fm.notes],
  };
}

function planPlatform(options: InstallOptions): InstallPlan {
  const platform = options.platform ?? process.platform;
  const binary = options.binaryPath ?? defaultBinaryPath(platform);
  const user = options.user;
  const passwd = options.passwdPath ?? "/etc/passwd";
  const groups = options.groupPath ?? "/etc/group";
  const lookup = options.lookup ?? ((name: string) => findTool(name));
  const group = chooseSocketGroup({ group: options.group, user, platform }, passwd, groups);
  // Only a dedicated group has to be created and joined; an account's own
  // group already exists and is already active in its sessions.
  const dedicated = group === "wave";

  if (platform === "linux") {
    const files: InstallPlan["files"] = [
      { path: LINUX_SERVICE, content: systemdService(binary, group, options.socketUser), mode: 0o644 },
    ];

    const commands: string[][] = [];
    const optional: string[][] = [];
    const notes: string[] = [];

    // Two tools for each of these jobs, because not every Linux has
    // shadow-utils: busybox calls both of them addgroup, and a NAS or a
    // container image may carry nothing else. Where neither is present the
    // plan says so rather than running a command that cannot work.
    if (dedicated) {
      // synogroup takes its members along with the group, so there the second
      // command confirms the membership rather than being the other half of
      // the job. It lives in /usr/syno/sbin, which is why TOOL_DIRS names it.
      // Synology's synogroup --add fails when the group already exists. A
      // repeat of the package's root setup is the normal upgrade path, so
      // only create a group the account database does not already contain.
      if (!groupExists(group, groups)) {
        const create = firstAvailable(
          [
            ["groupadd", "-f", "wave"],
            ["addgroup", "wave"],
            user ? ["synogroup", "--add", "wave", user] : ["synogroup", "--add", "wave"],
          ],
          lookup,
        );
        if (create) commands.push(create);
      }
      const member = user
        ? firstAvailable(
            [
              ["usermod", "-aG", "wave", user],
              ["addgroup", user, "wave"],
              ["synogroup", "--member", "wave", user],
            ],
            lookup,
          )
        : null;
      if (member) commands.push(member);
    }

    commands.push(
      ["systemctl", "daemon-reload"],
      ["systemctl", "enable", "wave"],
      // restart rather than start: an upgrade has to pick up the new binary.
      ["systemctl", "restart", "wave"],
    );

    // --no-tray: nothing below is touched, not even the chown of the user's
    // systemd directory -- an existing wave-tray.service stays as it is.
    const trayWanted = !options.noTray && Boolean(user && options.userHome);
    if (user && options.userHome && !options.noTray) {
      files.push({
        path: join(options.userHome, ".config/systemd/user/wave-tray.service"),
        content: systemdTrayService(binary),
        mode: 0o644,
      });
      // The account's real group, not its name. They match on most desktop
      // Linuxes and on few of the others -- where they do not, `chown
      // user:user` fails with "invalid group" and the unit stays root's,
      // which is a file the user's own systemd cannot manage.
      const owner = `${user}:${primaryGroupOf(user, passwd, groups) ?? user}`;
      optional.push(["chown", "-R", owner, join(options.userHome, ".config/systemd")]);
      if (options.userId !== undefined) {
        // `enable --now` in one go is a newer systemd's convenience, and not
        // every system has one: Synology's answered "unrecognized option
        // '--now'". Two verbs say the same thing to every version there is.
        const session = (verb: string): string[] => [
          "env",
          `XDG_RUNTIME_DIR=/run/user/${options.userId}`,
          "systemctl",
          "--user",
          verb,
          "wave-tray",
        ];
        // runuser is util-linux and missing from some systems; sudo got us
        // here, so it is the one thing we know exists.
        const asUser = (argv: string[]): string[] | null =>
          firstAvailable(
            [
              ["runuser", "-u", user, "--", ...argv],
              ["sudo", "-u", user, "--", ...argv],
            ],
            lookup,
          );
        const enable = asUser(session("enable"));
        const start = asUser(session("start"));
        if (enable && start) optional.push(enable, start);
        else notes.push(t().noRunAs(user));
      }
    }
    // Only promise the logging-out cure where the group is actually being
    // made: told to log out and back in over a group that does not exist,
    // someone spends the evening on their session instead of on the note
    // above that says what really went wrong.
    if (!dedicated) {
      notes.push(t().groupAlready(group));
    }
    // Which note the dedicated group gets -- "log out and back in" or "make it
    // yourself" -- is not knowable here: it depends on whether the commands
    // above actually produced it. install() looks and then says.
    return {
      files,
      commands,
      optional,
      notes,
      tray: trayWanted,
      socketGroup: group,
      ...(dedicated ? { requiresGroup: "wave" } : {}),
    };
  }

  if (platform === "darwin") {
    const tray = !options.noTray;
    return {
      tray,
      socketGroup: group,
      ...(dedicated ? { joinsGroup: { name: group, member: user ?? null } } : {}),
      files: [
        { path: DARWIN_DAEMON_PLIST, content: launchdDaemon(binary, group), mode: 0o644 },
        ...(tray ? [{ path: DARWIN_TRAY_PLIST, content: launchdTray(binary), mode: 0o644 }] : []),
      ],
      // launchd keeps the job definition it loaded, so bootstrapping over a
      // running service does nothing and kickstart only restarts the process
      // with the definition already in memory -- a new binary is picked up,
      // a changed plist is not. Booting the job out first is what makes an
      // upgrade actually apply.
      commands: [
        // Before the daemon starts: it looks the group up once, when it binds
        // the socket, and a group made afterwards is a socket nobody can open.
        ...(dedicated ? darwinGroupCommands(group, user) : []),
        ["launchctl", "bootout", "system", DARWIN_DAEMON_PLIST],
        ["launchctl", "bootstrap", "system", DARWIN_DAEMON_PLIST],
        ["launchctl", "kickstart", "-k", "system/net.wave.daemon"],
        ...(tray && options.userId !== undefined
          ? [
              ["launchctl", "bootout", `gui/${options.userId}`, DARWIN_TRAY_PLIST],
              ["launchctl", "bootstrap", `gui/${options.userId}`, DARWIN_TRAY_PLIST],
              ["launchctl", "kickstart", "-k", `gui/${options.userId}/net.wave.tray`],
            ]
          : []),
      ],
      notes: [
        t().groupAccess(group, addMemberHint(platform, group)),
        ...(tray && options.userId === undefined
          ? [
              "The tray agent is installed but not loaded: as the user who should see the icon, run " +
                `\`launchctl bootstrap gui/$(id -u) ${DARWIN_TRAY_PLIST}\`.`,
            ]
          : []),
      ],
    };
  }

  if (platform === "win32") {
    const definition = windowsTaskDefinition();
    const trayDefinition = windowsTrayTaskDefinition();
    const trayUser = options.noTray ? undefined : user;
    const tray = Boolean(trayUser);
    const account = options.userAccount ?? user;
    return {
      tray,
      socketGroup: group,
      ...(dedicated ? { joinsGroup: { name: group, member: account ?? null } } : {}),
      ...(options.noTray
        ? {
            trayRestart: {
              probe: ["schtasks.exe", "/query", "/tn", WINDOWS_TRAY_TASK],
              command: ["schtasks.exe", "/run", "/tn", WINDOWS_TRAY_TASK],
            },
          }
        : {}),
      // Two steps, and the order is the point. `wave down` asks the running
      // daemon to take the waves apart -- routes, and above all the NRPT
      // rules, which are registry entries and would otherwise survive the
      // process and keep pointing a namespace at a resolver that is gone.
      // Only then is the task ended, which is a hard kill and has to be: a
      // running .exe cannot be replaced, and the daemon is that .exe.
      before: [
        [binary, "down"],
        ["schtasks.exe", "/end", "/tn", WINDOWS_DAEMON_TASK],
        // The tray holds its own copy open just as firmly -- and wave.exe
        // itself, where an earlier install's task still starts that one. It
        // goes down with everything else and comes back with everything else.
        //
        // Also under --no-tray, on purpose: a tray left over from an earlier
        // install keeps wave.exe open, and the binary swap -- which is the
        // point of the install -- would fail. Ending a task changes neither
        // its definition nor its trigger, so "leave the autostart alone" still
        // holds, and `trayRestart` starts it again afterwards if it existed, so
        // the state after matches the state before. Without a tray task this
        // step fails, silently, like every step here.
        ["schtasks.exe", "/end", "/tn", WINDOWS_TRAY_TASK],
      ],
      files: [
        { path: definition, content: windowsTaskXml(binary, group), encoding: "utf16le" as const },
        ...(tray
          ? [
              {
                path: trayDefinition,
                content: windowsTrayTaskXml(binary, trayUser ?? ""),
                encoding: "utf16le" as const,
              },
            ]
          : []),
      ],
      commands: [
        // The group first: the daemon reads it when it opens the pipe, and
        // the task below starts it. Nothing here removes an account that was
        // put in earlier.
        ...(dedicated ? windowsGroupCommands(group, account) : []),
        // /f replaces an existing definition, so the same plan is a first
        // install and an upgrade without asking which one this is.
        ["schtasks.exe", "/create", "/f", "/tn", WINDOWS_DAEMON_TASK, "/xml", definition],
        ["schtasks.exe", "/run", "/tn", WINDOWS_DAEMON_TASK],
        // From a file for the same reasons the daemon's is: a tray that Task
        // Scheduler stops after three days is an icon that vanishes overnight,
        // and a crash should bring it back.
        ...(tray
          ? [["schtasks.exe", "/create", "/f", "/tn", WINDOWS_TRAY_TASK, "/xml", trayDefinition]]
          : []),
      ],
      // Started now rather than at the next sign-in, which is what launchd and
      // systemd do on the other two platforms -- the icon should be there when
      // the install says it is done. It is optional because it is the one step
      // that needs a session: run from an elevated prompt belonging to another
      // account, or over a locked machine, `/run` fails, and a tray that did
      // not start is not a tunnel that failed.
      optional: tray ? [["schtasks.exe", "/run", "/tn", WINDOWS_TRAY_TASK]] : [],
      notes: [
        t().windowsElevated,
        t().groupAccess(group, addMemberHint(platform, group)),
        // Said plainly because the failure it prevents reads as a network
        // fault: without LocalSystem, wireguard-go cannot own its UAPI pipe.
        t().windowsTask,
        // Not an instruction any more: wireguard-go and wintun.dll are copied
        // beside the binary by the install itself, and their absence is
        // reported there. This only says where they ended up.
        t().windowsBeside,
        // Nothing about the tray under --no-tray: it was asked for not to
        // exist, and "start it yourself" would undo the point.
        ...(options.noTray ? [] : [user ? t().windowsTrayAs(user) : t().windowsNoTray]),
      ],
    };
  }

  return {
    tray: false,
    socketGroup: null,
    files: [],
    commands: [],
    notes: [t().unsupportedInstall(platform)],
  };
}

/**
 * Puts a file in place even when the old one is running.
 *
 * Writing over a running executable fails with ETXTBSY -- which is exactly the
 * case when upgrading, because the service is that executable. Renaming over it
 * replaces the directory entry and leaves the running process on its old inode
 * until it restarts.
 *
 * Windows refuses that rename while the target is running, but lets a running
 * .exe be renamed itself. So there the old file steps aside first -- ending the
 * tasks is not enough: a tray can outlive its task and keep wave.exe open. Not
 * as `.old`, which is what the updater rolls back from, and under a name of its
 * own each time, because the one from the last install may be running still.
 */
export function replaceFile(
  source: string,
  target: string,
  rename: (from: string, to: string) => void = renameSync,
): void {
  mkdirSync(dirname(target), { recursive: true });
  dropReplaced(target);
  const staged = `${target}.new`;
  copyFileSync(source, staged);
  chmodSync(staged, 0o755);
  try {
    rename(staged, target);
    return;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? "";
    if (!["EPERM", "EACCES", "EBUSY"].includes(code) || !existsSync(target)) throw error;
  }
  const aside = `${target}${REPLACED}${Date.now()}`;
  rename(target, aside);
  try {
    rename(staged, target);
  } catch (error) {
    // Better the old version than none at all.
    rename(aside, target);
    throw error;
  }
  dropReplaced(target);
}

const REPLACED = ".replaced-";

/** Removes what {@link replaceFile} moved aside. What still runs stays until the next install. */
function dropReplaced(target: string): void {
  const dir = dirname(target);
  for (const name of readdirSync(dir)) {
    if (!name.startsWith(`${basename(target)}${REPLACED}`)) continue;
    try {
      rmSync(join(dir, name), { force: true });
    } catch {
      // Still running.
    }
  }
}

export const defaultBinaryPath = (platform: NodeJS.Platform = process.platform): string =>
  platform === "win32" ? "C:\\Program Files\\wave\\wave.exe" : "/usr/local/bin/wave";

/**
 * What a step said, and how it ended.
 *
 * Both streams are one field on purpose: `launchctl` reports on stderr, while
 * `sc.exe` and `schtasks.exe` report on stdout -- so a runner that reads only
 * stderr sees nothing at all from either. That is how a plan that was working
 * got reported as three failures with no message, against a filter that could
 * only ever have tested a string that is always empty.
 *
 * The code is worth less than the text here: Bun truncates a Windows exit
 * status to eight bits, so sc's 1053 arrived as 29 and its 1073 as 49. The
 * number in "[SC] StartService FAILED 1053" is the one that survives.
 */
export type Runner = (command: string[]) => Promise<{ code: number; output: string }>;

const spawnRunner: Runner = async (command) => {
  try {
    // stdin closed, never inherited: an install run from a package script has
    // no terminal, and no step may wait for an answer that cannot come.
    const proc = Bun.spawn(command, { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
    ]);
    return { code: await proc.exited, output: `${stdout}${stderr}` };
  } catch (error) {
    // Not an exit status at all: the executable is missing, which is the
    // normal case for a first install's `before` steps.
    return { code: 127, output: String(error) };
  }
};

/**
 * Two launchctl failures are the normal course of an install and not worth
 * reporting: booting out a service that was never loaded (a first install),
 * and bootstrapping one that still is (which the bootout before it should
 * have prevented, but does no harm either way).
 */
export function expectedLaunchctlNoise(command: string[], output: string): boolean {
  if (command[0] !== "launchctl") return false;
  if (command[1] === "bootout") return /Boot-out failed: 3\b|No such process/.test(output);
  if (command[1] === "bootstrap") return /Bootstrap failed: 5\b/.test(output);
  return false;
}

/**
 * A second install finding the group already there.
 *
 * `groupadd -f` is spared this -- the flag means "and do not mind if it
 * exists" -- but busybox's addgroup has no such flag and fails outright. The
 * program is matched by its base name because the plan carries full paths.
 */
export function expectedAddgroupNoise(command: string[], output: string): boolean {
  const program = command[0];
  if (!program || basename(program) !== "addgroup") return false;
  return /already (in use|exists)/i.test(output);
}

/** "This failure was the plan working." */
export const expectedNoise = (command: string[], output: string): boolean =>
  expectedLaunchctlNoise(command, output) || expectedAddgroupNoise(command, output);

/**
 * What `wave install --json` prints, and what a package script reads.
 * `ok` is the exit status: true exactly when the status is 0.
 */
export interface InstallReport {
  ok: boolean;
  /** The version of the binary that was installed. */
  version: string;
  socket: string;
  socketGroup: string | null;
  tray: "installed" | "skipped";
  notes: string[];
}

/**
 * Waits for the daemon to answer on its socket, up to `timeoutMs`.
 *
 * A restart returns before the new process listens, so "the commands
 * succeeded" is not "wave status answers". "denied" counts as an answer: the
 * socket is there and somebody is serving it, which is all this asks.
 */
export async function daemonAnswers(socketPath: string, timeoutMs = 20_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const attempt = await DaemonClient.open(socketPath);
    if (attempt.ok) {
      attempt.client.close();
      return true;
    }
    if (attempt.reason === "denied") return true;
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

/** Carries out {@link planInstall}. Must run with administrative rights. */
export async function install(
  options: InstallOptions & { selfPath?: string } = {},
  run: Runner = spawnRunner,
  log: (message: string) => void = console.log,
): Promise<number> {
  return (await runInstall(options, run, log)).ok ? 0 : 1;
}

/**
 * {@link install} with an account of what it did, for `--json`.
 *
 * Never throws: a missing right (EACCES on a write, say) is a message through
 * `log` and `ok: false`, because a caller reading JSON needs the object and
 * the exit status in every case, not a stack trace.
 */
export async function runInstall(
  options: InstallOptions & { selfPath?: string } = {},
  run: Runner = spawnRunner,
  log: (message: string) => void = console.log,
): Promise<InstallReport> {
  const platform = options.platform ?? process.platform;
  const socket = options.socketPath ?? DEFAULT_SOCKET_PATH;
  const report: InstallReport = {
    ok: false,
    version: VERSION,
    socket,
    socketGroup: null,
    tray: "skipped",
    notes: [],
  };
  try {
    const plan = planInstall({ ...options, binaryPath: options.binaryPath ?? defaultBinaryPath(platform) });
    report.socketGroup = plan.socketGroup;
    report.tray = plan.tray ? "installed" : "skipped";
    report.ok = (await execute(options, run, log, report.notes, socket)) === 0;
  } catch (error) {
    report.ok = false;
    log(t().installFailed(error instanceof Error ? error.message : String(error)));
  }
  return report;
}

async function execute(
  options: InstallOptions & { selfPath?: string },
  run: Runner,
  log: (message: string) => void,
  notes: string[],
  socket: string,
): Promise<number> {
  const platform = options.platform ?? process.platform;
  // A note is both said and kept: the human reads it, the JSON carries it.
  const note = (message: string): void => {
    notes.push(message);
    log(message);
  };
  if (platform !== "win32" && process.getuid?.() !== 0) {
    log(t().needsRoot("install"));
    return 1;
  }

  const binary = options.binaryPath ?? defaultBinaryPath(platform);
  const self = options.selfPath ?? process.execPath;
  const plan = planInstall({ ...options, binaryPath: binary });

  if (plan.files.length === 0 && plan.commands.length === 0) {
    for (const message of plan.notes) note(message);
    return 1;
  }

  // Windows cannot overwrite a running executable, and the service is that
  // executable -- so it has to stop before anything is written, not after.
  // Counted rather than merely logged: an install where every step failed used
  // to end with "wave is installed and running" and an exit status of 0, which
  // is the one thing a caller must not be told wrongly.
  let failed = 0;
  const step = async (command: string[], fatal = true): Promise<void> => {
    const result = await run(command);
    if (result.code === 0 || expectedNoise(command, result.output)) return;
    if (fatal) failed++;
    log(t().stepFailed(command.join(" "), result.output.trim() || String(result.code)));
  };

  // Asked before anything is stopped: whether the tray was there is not
  // something to find out afterwards. See InstallPlan.trayRestart.
  const trayWasThere = plan.trayRestart ? (await run(plan.trayRestart.probe)).code === 0 : false;

  // Best effort, and silent: see InstallPlan.before for why nothing here can
  // be told apart from the normal course of a first install.
  for (const command of plan.before ?? []) await run(command);

  /**
   * Everything the tunnel needs travels with the binary, always.
   *
   * The daemon runs as root or LocalSystem and sees neither the user's GOPATH
   * nor their PATH, so a dependency left where they installed it is one the
   * daemon cannot find. Copying it here is not a convenience -- it is the only
   * place the runtime will look.
   */
  const installDir = dirname(binary);
  const selfDir = dirname(self);

  const place = (source: string | null, name: string, missing: () => string): void => {
    const target = join(installDir, name);
    if (!source) {
      // Counted: an install that cannot produce a working tunnel is not an
      // install that succeeded, whatever else went right.
      failed++;
      log(missing());
      return;
    }
    if (source === target) {
      log(t().alreadyInPlace(target));
      return;
    }
    replaceFile(source, target);
    log(t().installedFrom(target, source));
  };

  const wireguard = findWireguardGo({ platform, selfDir });
  place(wireguard, platform === "win32" ? "wireguard.exe" : "wireguard-go", () =>
    missingMessage(process.env, platform),
  );

  // Without it wireguard-go starts, reports a device, and then fails to make
  // an adapter -- a failure that reads as a network fault and is a missing file.
  if (platform === "win32") {
    place(findWintun({ selfDir, beside: wireguard }), WINTUN_DLL, () =>
      missingWintunMessage(process.env, selfDir),
    );
  }

  if (self !== binary) {
    replaceFile(self, binary);
    log(t().installed(binary));
  } else {
    // Running `wave install` from the installed copy reinstalls that copy --
    // units, service, tray, all of it -- but cannot upgrade the binary, since
    // it is the binary. Saying so beats a silent no-op that looks like an
    // upgrade: the service restarts, and the old version comes back up.
    log(t().runningCopy(binary));
  }

  // Also under --no-tray where an earlier install left one: its task is
  // started again below, and must not come back as the old version. Said, not
  // counted, like everything about the tray.
  if (platform === "win32" && (plan.tray || existsSync(windowsTrayBinary(binary)))) {
    const trayBinary = windowsTrayBinary(binary);
    try {
      writeTrayBinary(binary);
      log(t().installed(trayBinary));
    } catch (error) {
      log(t().stepFailed(trayBinary, error instanceof Error ? error.message : String(error)));
    }
  }

  for (const file of plan.files) {
    mkdirSync(dirname(file.path), { recursive: true });
    // A UTF-16 file gets its BOM: schtasks reads the mark, not the extension,
    // and without it the definition is parsed as if it were bytes.
    const content =
      file.encoding === "utf16le"
        ? Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(file.content, "utf16le")])
        : Buffer.from(file.content, "utf8");
    writeFileSync(file.path, content, { mode: file.mode ?? 0o644 });
    log(t().wrote(file.path));
  }

  if (options.update) {
    // On Windows the daemon runs as LocalSystem and finds its state through
    // that account's profile, which this elevated prompt cannot name with
    // any certainty -- so there the setting goes through the service itself.
    if (platform === "win32") {
      log(t().windowsUpdateSettings);
    } else {
      const statePath = options.statePath ?? defaultStatePath(platform, process.env, true);
      const settings = await updateUpdateSettings(statePath, options.update);
      log(t().updatesSetting(settings.autoUpdate, settings.channel ?? null));
    }
  }

  // A step that fails is worth saying out loud, but the rest still runs:
  // adding a group member can fail while the service starts perfectly well.
  for (const command of plan.commands) await step(command);
  // Said, not counted: see InstallPlan.optional.
  for (const command of plan.optional ?? []) await step(command, false);
  if (plan.trayRestart && trayWasThere) await step(plan.trayRestart.command, false);

  // The CLI by name, from a shell opened afterwards. Said, not counted: the
  // tunnel works without it, and an install that exits 1 over a PATH it could
  // not edit would be retried by every script that reads the status.
  if (platform === "win32") {
    const dir = pathEntryFor(binary);
    const result = await addToMachinePath(run, dir);
    if (result.state === "failed") note(t().windowsPathFailed(result.detail));
    else {
      note(result.state === "changed" ? t().windowsPathAdded(dir) : t().windowsPathPresent(dir));
      note(t().windowsPathRestart);
    }
  }

  // Exit 0 has to mean a daemon that answers: a restart that returned and a
  // process that is already gone look the same to the commands above.
  if (failed === 0 && options.verify && !(await options.verify(socket))) {
    failed++;
    log(t().daemonNotAnswering(socket));
  }

  for (const message of plan.notes) note(message);
  // Asked of the database, not of the commands: a tool that is missing and a
  // tool whose arguments we guessed wrong leave exactly the same machine
  // behind, and the person needs the same sentence either way.
  if (plan.joinsGroup && failed === 0) {
    const { name, member } = plan.joinsGroup;
    if (!member) note(t().groupNoMember(name, addMemberHint(platform, name)));
    else note(platform === "win32" ? t().relogForGroupWindows(name) : t().relogForGroup(name));
  }
  if (plan.requiresGroup) {
    if (groupExists(plan.requiresGroup, options.groupPath)) {
      note(t().relogForGroup(plan.requiresGroup));
    } else {
      note(
        groupByHand(
          plan.requiresGroup,
          options.user ? primaryGroupOf(options.user, options.passwdPath, options.groupPath) : null,
        ),
      );
    }
  }
  if (failed > 0) {
    log(t().stepsFailed(failed));
    return 1;
  }
  log(t().installedRunning);
  return 0;
}

/** Removes what {@link install} put in place. */
export async function uninstall(
  options: InstallOptions = {},
  run: Runner = spawnRunner,
  log: (message: string) => void = console.log,
): Promise<number> {
  const platform = options.platform ?? process.platform;
  if (platform !== "win32" && process.getuid?.() !== 0) {
    log(t().needsRoot("uninstall"));
    return 1;
  }

  if (platform === "linux") {
    // Two verbs, for the same reason as in the plan: `--now` is not a thing
    // every systemd knows, and stopping is the half that actually matters.
    await run(["systemctl", "stop", "wave"]);
    await run(["systemctl", "disable", "wave"]);
  } else if (platform === "darwin") {
    await run(["launchctl", "bootout", "system", DARWIN_DAEMON_PLIST]);
  } else if (platform === "win32") {
    // Down before end, for the same reason as in the install plan: ending the
    // task kills the daemon where it stands, and the NRPT rules it wrote are
    // registry entries that would outlive it.
    await run([options.binaryPath ?? defaultBinaryPath(platform), "down"]);
    await run(["schtasks.exe", "/end", "/tn", WINDOWS_DAEMON_TASK]);
    await run(["schtasks.exe", "/delete", "/f", "/tn", WINDOWS_DAEMON_TASK]);
    await run(["schtasks.exe", "/delete", "/f", "/tn", WINDOWS_TRAY_TASK]);
    // The Explorer entry (#230); a key that is not there is not worth a word.
    for (const command of windowsVerb("").remove) await run(command);
    // Our entry and no other; the binary stays, but a PATH entry for a
    // directory nobody asked to keep is clutter that outlives the install.
    const dir = pathEntryFor(options.binaryPath ?? defaultBinaryPath(platform));
    const result = await removeFromMachinePath(run, dir);
    if (result.state === "failed") log(t().windowsPathFailed(result.detail));
    else log(result.state === "changed" ? t().windowsPathRemoved(dir) : t().windowsPathAbsent(dir));
  }

  for (const file of planInstall(options).files) {
    if (!existsSync(file.path)) continue;
    rmSync(file.path, { force: true });
    log(t().removed(file.path));
  }
  if (platform === "linux") await run(["systemctl", "daemon-reload"]);
  // The binary and the keys stay: removing a service should not throw away an
  // enrolment the user may still want.
  log(t().serviceRemoved);
  return 0;
}
