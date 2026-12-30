import { spawnSync } from "node:child_process";
import { chmodSync, chownSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { dirname, join } from "node:path";
import {
  adminPipePath,
  type CertificateStatus,
  type CertWaiting,
  DEFAULT_SOCKET_PATH,
  type ExposedList,
  type ExposedName,
  type ExposeState,
  encodeMessage,
  englishText,
  FILEDROP_PORT,
  LineReader,
  type LocalServiceView,
  type Notice,
  notice,
  type PierRow,
  PLATFORM,
  type ProfileStatus,
  pathKind,
  profileStatusFromSnapshot,
  Request,
  type Status,
  type TunnelState,
  VERSION,
} from "@wave/ipc";
import { ControlClient } from "./api.ts";
import { certPaths, dueCertificates, isCertName, issueCertificate, namesOf } from "./certs.ts";
import { up as bringUp, type EngineOptions, newerTunnel, type Tunnel } from "./engine.ts";
import {
  chooseCertificate,
  ExposeListeners,
  exposedDnsName,
  exposeLabel,
  type ListenerState,
  type PemPair,
  parseLocalUrl,
  readPem,
  somethingListens,
} from "./expose.ts";
import type { HostFirewallBlock } from "./host-firewall.ts";
import { LinkCommandError } from "./link.ts";
import { platformLink } from "./link-platform.ts";
import { localServiceTarget } from "./local-services.ts";
import { describeConflict, findConflict } from "./overlap.ts";
import { type CallerCheck, callerCheckFor } from "./peer.ts";
import { ADMIN_PIPE_SDDL, applyPipeAcl, type PipeNative, windowsPipeNative } from "./pipe-acl.ts";
import { deviceLimitOf, HttpError, serverReason } from "./retry.ts";
import { probeService } from "./service-probe.ts";
import {
  ambiguity,
  ensureProfile,
  loadProfiles,
  matchProfiles,
  normaliseControlUrl,
  type Profile,
  profileKey,
  removeProfile,
  updateProfile,
} from "./state.ts";
import type { Updater } from "./update.ts";

/**
 * The privileged half of the client.
 *
 * Creating a tunnel interface, setting addresses and routes and binding port 53
 * all need CAP_NET_ADMIN, and capabilities are not inherited by the `ip` child
 * processes -- so this part runs as root, once, under a service manager. The
 * CLI and the tray then speak to it over a unix socket and need no privileges
 * of their own.
 */

/**
 * Deliberately without `controlUrl`: the daemon is installed for the machine,
 * not for a server. Which wave a tunnel belongs to is a property of its
 * profile, and profiles come from `wave login`.
 */
export interface DaemonOptions extends Omit<EngineOptions, "controlUrl"> {
  /** Our control socket. EngineOptions.socketPath is WireGuard's, a different thing. */
  controlSocketPath?: string;
  /**
   * Group allowed to use the socket; without it only root may. On Windows it
   * is a local group that gets read and write on the pipe, and the same
   * "without it" holds: SYSTEM and Administrators only.
   */
  socketGroup?: string;
  /**
   * How to set the pipe's ACL (Windows). Only the tests say otherwise; null
   * means there is no way to, and the default ACL stays.
   */
  pipeNative?: PipeNative | null;
  /**
   * Whether the other end of a connection is root or an elevated
   * Administrator -- asked before anything root-equivalent (see the `update`
   * command). Left out, macOS and Windows ask the system and Linux asks
   * nothing, because there the group alone has always decided; null says the
   * same: nobody is asked.
   */
  callerCheck?: CallerCheck | null;
  /**
   * A user who owns the socket in root's place. One account, not a group of
   * people: on Synology it is the package's own user, which DSM runs the
   * package's page as (docs/DSM.md) and which cannot be put into a group
   * reliably -- `synogroup` manages DSM's accounts, not the system users DSM
   * makes for packages.
   */
  socketUser?: string;
  /**
   * Self-updates (D13). Optional so a daemon can run without them -- the
   * tests do, and so does every run from source, where the updater would
   * only ever say it is a development build.
   */
  updater?: Updater;
  /** Brings a tunnel up. Only the tests say otherwise: they have no WireGuard to bring up. */
  bringUp?: typeof bringUp;
  /** The pauses before each new start after a failure at the interface; the tests shorten them. */
  linkRetryDelaysMs?: readonly number[];
  /**
   * A wave this daemon joins by itself, with a pre-auth key (`wave daemon
   * --join <url> --auth-key <key>`): a connector in a cluster, where nobody is
   * there to run `wave login` and a postStart hook that does it can hang the
   * kubelet. Named on the command line and nowhere else -- a device that is
   * suddenly in a wave nobody named came from an address in an env file.
   *
   * Every start of that wave carries the key, so it never falls back to the
   * browser: not after a restart with an enrolment left half done, not after
   * a first attempt that failed on DNS.
   */
  join?: { controlUrl: string; authKey: string };
}

/** Three more starts after a failure at the interface, then the wave is "failed". */
const LINK_RETRY_DELAYS_MS: readonly number[] = [2_000, 5_000, 10_000];

/** Waits, or less where `signal` ends the wait. */
function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done);
  });
}

const isPipe = (path: string): boolean => path.startsWith("\\\\");

/** How often the daemon looks for a certificate that has reached its date. */
const RENEWAL_CHECK_MS = 60 * 60 * 1000;

/** How often the daemon looks at whether an exposed name can be served yet. */
const EXPOSE_CHECK_MS = 5_000;

/**
 * How often the host firewall is asked about filedrop: seldom while it lets
 * files in, often while it does not -- then somebody may just be fixing it and
 * wants to see the hint go.
 */
const FILEDROP_CHECK_MS = 5 * 60_000;
const FILEDROP_BLOCKED_CHECK_MS = 30_000;

const describe = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * The pier zone as far as this device can tell without asking: the netmap's,
 * or -- for a tunnel that is down -- the default label under the wave's
 * domain. Only ever used to name entries that carry no full name of their own.
 */
function pierZoneFallback(
  snapshot: { pier?: { zone: string }; dnsSuffix?: string } | undefined,
  profile: Profile,
): string | null {
  if (snapshot?.pier) return snapshot.pier.zone;
  const suffix = snapshot?.dnsSuffix ?? profile.label;
  return suffix ? `pier.${suffix}` : null;
}

/** A listener's state as the pair the IPC carries: the state, and the system's words when it failed. */
function viewOf(state: ListenerState | { state: ExposeState }): {
  state: ExposeState;
  detail: string | null;
} {
  return { state: state.state, detail: "reason" in state ? state.reason : null };
}

/** Resolves a user name (or numeric id) without a native getpwnam. */
export function resolveUserId(user: string, passwdFile = "/etc/passwd"): number | null {
  if (/^\d+$/.test(user)) return Number(user);
  try {
    for (const line of readFileSync(passwdFile, "utf8").split("\n")) {
      const [name, , id] = line.split(":");
      if (name === user && id) return Number(id);
    }
  } catch {
    // No user database: the socket stays root's.
  }
  return null;
}

/**
 * A group's id from macOS's directory service.
 *
 * `/etc/group` on a Mac holds a handful of system groups and nothing anyone
 * created: a group made with `dseditgroup` -- the `wave` group -- lives in
 * Directory Services only, and a lookup that stops at the file leaves the
 * socket root-only. `dscl` is the tool that reads it.
 */
export function directoryGroupId(group: string, platform: NodeJS.Platform = process.platform): number | null {
  if (platform !== "darwin" || !/^[A-Za-z0-9._-]+$/.test(group)) return null;
  try {
    const result = spawnSync("/usr/bin/dscl", [".", "-read", `/Groups/${group}`, "PrimaryGroupID"], {
      encoding: "utf8",
      timeout: 5000,
    });
    const id = /PrimaryGroupID:\s*(\d+)/.exec(result.stdout ?? "")?.[1];
    return result.status === 0 && id ? Number(id) : null;
  } catch {
    return null;
  }
}

/** Resolves a group name (or numeric id) without a native getgrnam. */
export function resolveGroupId(
  group: string,
  groupFile = "/etc/group",
  directory: (group: string) => number | null = directoryGroupId,
): number | null {
  if (/^\d+$/.test(group)) return Number(group);
  try {
    for (const line of readFileSync(groupFile, "utf8").split("\n")) {
      const [name, , id] = line.split(":");
      if (name === group && id) return Number(id);
    }
  } catch {
    // No group database: fall through to the directory service, then root-only.
  }
  return directory(group);
}

interface ClientData {
  reader: LineReader;
  watch?: (status: Status) => void;
  /** Came through the pipe only an Administrator can open (Windows). */
  admin: boolean;
}

/**
 * The approval link with the wave the caller wants preselected. The server
 * checks membership; here it is only carried, URL-encoded. No wave, or a link
 * that is not a URL, leaves the link as it came.
 */
export function withWave(authUrl: string, waveId?: string): string {
  if (!waveId) return authUrl;
  try {
    const url = new URL(authUrl);
    url.searchParams.set("wave", waveId);
    return url.toString();
  } catch {
    return authUrl;
  }
}

/** One enrolment as the daemon holds it: the tunnel, plus how it is going. */
interface Runtime {
  profile: Profile;
  tunnel?: Tunnel;
  /**
   * The attempt currently building this tunnel, if any. Enrolment waits for a
   * human at a browser, so an attempt stays in flight for minutes -- long
   * enough for a second caller to arrive.
   */
  starting?: Promise<void>;
  /** Whether the attempt above carries a pre-auth key; one without may wait for a browser. */
  startingWithKey?: boolean;
  state: TunnelState;
  authUrl: string | null;
  /** The wave `login` asked the approval page to preselect; added to `authUrl`. */
  wantedWave?: string;
  message: string | null;
  /** `message` as a code, while the control server cannot be reached. */
  notice: Notice | null;
  /** Ends the attempt above -- the wait for the control server included. */
  cancel?: AbortController;
  /** Woken when the attempt starts waiting for the control server. */
  onWaiting: Array<() => void>;
  events: string[];
  /** The proxy for this wave's exposed names (D12), once there is something to proxy. */
  expose?: ExposeListeners;
  /** How each exposed name's listener stood at the last look, by full name. */
  exposeStates?: Map<string, ListenerState>;
}

export class Daemon {
  /** Keyed by profile name, in the order the state file lists them. */
  private readonly runtimes = new Map<string, Runtime>();
  private readonly changingLocalServices = new Set<string>();
  /** The stops of tunnels that are under way; see {@link stopTunnel}. */
  private readonly stopping = new Set<Promise<void>>();
  /** Tunnels whose WireGuard process ended before the attempt that built them had returned. */
  private readonly lostEarly = new WeakMap<Tunnel, string>();
  /** Daemon-level lines, the ones that belong to no single tunnel. */
  private readonly events: string[] = [];
  private readonly watchers = new Set<(status: Status) => void>();
  private server?: Server;
  /** Windows only, see {@link listenForAdmins}. */
  private adminServer?: Server;
  private ticker?: ReturnType<typeof setInterval>;
  private renewals?: ReturnType<typeof setInterval>;
  private exposing?: ReturnType<typeof setInterval>;
  private reconciling: Promise<void> | null = null;
  /** The tunnels whose filedrop port the host firewall drops, by interface. */
  private filedropBlocks = new Map<string, HostFirewallBlock>();
  private filedropChecked = { at: 0, ifaces: "" };
  private filedropChecking = false;
  private readingStatus?: Promise<Status>;
  private publishing?: Promise<void>;
  private publishAgain = false;

  constructor(private readonly options: DaemonOptions) {}

  private readonly log = (message: string): void => {
    for (const line of message.split("\n")) if (line.trim()) this.events.push(line.trim());
    while (this.events.length > 8) this.events.shift();
    (this.options.log ?? console.log)(message);
  };

  /** A log that lands on one profile, so its lines stay with its tunnel. */
  private logFor(profile: Profile) {
    // Filed under the key the runtime is kept by; printed under the same, so a
    // second wave at one server is told apart from the first in the log too.
    const name = profileKey(profile);
    return (message: string): void => {
      const runtime = this.runtimes.get(name);
      for (const line of message.split("\n")) {
        if (line.trim()) runtime?.events.push(line.trim());
      }
      while ((runtime?.events.length ?? 0) > 8) runtime?.events.shift();
      (this.options.log ?? console.log)(`[${name}] ${message}`);
    };
  }

  /**
   * Every profile the state file knows, whether or not it is running. A
   * configured but stopped wave still belongs in `wave status` -- otherwise
   * there is no way to see that it exists.
   */
  private async sync(): Promise<Profile[]> {
    const profiles = await loadProfiles(this.options.statePath);
    for (const profile of profiles) {
      const runtime = this.runtimes.get(profileKey(profile));
      if (runtime) runtime.profile = profile;
      else {
        this.runtimes.set(profileKey(profile), {
          profile,
          state: "stopped",
          authUrl: null,
          message: null,
          notice: null,
          onWaiting: [],
          events: [],
        });
      }
    }
    // A profile that was logged out elsewhere should not linger in the view.
    const known = new Set(profiles.map((profile) => profileKey(profile)));
    for (const [name, runtime] of this.runtimes) {
      if (!known.has(name) && !runtime.tunnel) this.runtimes.delete(name);
    }
    return profiles;
  }

  status(): Promise<Status> {
    // UI heartbeats and several watchers must not multiply UAPI reads while
    // a tunnel is slow. The next tick still obtains a fresh snapshot.
    this.readingStatus ??= this.readStatus().finally(() => {
      this.readingStatus = undefined;
    });
    return this.readingStatus;
  }

  private async readStatus(): Promise<Status> {
    await this.sync().catch(() => []);
    const profiles: ProfileStatus[] = await Promise.all(
      [...this.runtimes.values()].map(async (runtime) => ({
        ...profileStatusFromSnapshot(await runtime.tunnel?.snapshot(), {
          id: profileKey(runtime.profile),
          label: runtime.profile.label ?? undefined,
          controlUrl: runtime.profile.controlUrl,
          state: runtime.state,
          authUrl: runtime.authUrl,
          waveId: runtime.wantedWave,
          message: runtime.message,
          notice: runtime.notice,
          events: [...runtime.events],
        }),
        localServices: this.localServiceRows(runtime),
        ...this.filedropFirewallOf(runtime),
      })),
    );
    return {
      daemon: {
        version: VERSION,
        platform: PLATFORM,
        update: this.options.updater?.status() ?? null,
        capabilities: ["private-services", "service-probe"],
      },
      profiles,
      events: [...this.events],
    };
  }

  private filedropFirewallOf(runtime: Runtime): Pick<ProfileStatus, "filedropFirewall"> {
    const iface = runtime.tunnel?.linkName;
    const block = iface && this.filedropBlocks.get(iface);
    return block ? { filedropFirewall: { ...block, interface: iface } } : {};
  }

  /**
   * Whether files sent to this device get past its own firewall (#230). The
   * tray is what receives them and says so, but only root may ask ufw. Without
   * anyone watching the status nobody receives and nobody would read the hint,
   * so a server or a NAS never asks.
   */
  async checkFiledropFirewall(now = Date.now()): Promise<void> {
    const link = this.options.link ?? platformLink();
    if (!link.hostFirewalls || this.filedropChecking || this.watchers.size === 0) return;
    const ifaces = [...this.runtimes.values()].flatMap((runtime) =>
      runtime.state === "up" && runtime.tunnel ? [runtime.tunnel.linkName] : [],
    );
    const key = ifaces.join(" ");
    const every = this.filedropBlocks.size > 0 ? FILEDROP_BLOCKED_CHECK_MS : FILEDROP_CHECK_MS;
    if (key === this.filedropChecked.ifaces && now - this.filedropChecked.at < every) return;
    this.filedropChecking = true;
    try {
      const blocks = await link.hostFirewalls(ifaces, FILEDROP_PORT);
      for (const [iface, block] of blocks) {
        if (this.filedropBlocks.has(iface)) continue;
        this.log(
          `${block.tool} drops incoming TCP ${FILEDROP_PORT} on ${iface}, so no files arrive there; ` +
            `to let them in: ${block.command}`,
        );
      }
      this.filedropBlocks = blocks;
    } finally {
      this.filedropChecked = { at: now, ifaces: key };
      this.filedropChecking = false;
    }
  }

  private publish(): Promise<void> {
    if (this.watchers.size === 0) return Promise.resolve();
    if (this.publishing) {
      this.publishAgain = true;
      return this.publishing;
    }
    this.publishing = (async () => {
      do {
        this.publishAgain = false;
        const status = await this.status();
        for (const watcher of this.watchers) watcher(status);
        // A mutation during collection gets one follow-up, not one new task
        // for every tick and caller that arrived in the meantime.
      } while (this.publishAgain && this.watchers.size > 0);
    })().finally(() => {
      this.publishing = undefined;
    });
    return this.publishing;
  }

  /** What every running tunnel has configured, for the overlap check. */
  private claims(except: string) {
    const claims = [];
    for (const runtime of this.runtimes.values()) {
      if (profileKey(runtime.profile) === except) continue;
      const netmap = runtime.tunnel?.currentNetmap();
      if (!netmap) continue;
      claims.push({
        controlUrl: runtime.profile.label ?? profileKey(runtime.profile),
        cidrs: [...netmap.self.addresses, ...netmap.peers.flatMap((peer) => peer.allowedIps)],
      });
    }
    return claims;
  }

  /**
   * At the daemon's start, before any tunnel comes up: an interface an earlier
   * run left behind forwards nothing until its policy holds again. All of them
   * at once, because bringing them up goes one after the other. One try each;
   * bringing a tunnel up insists (holdUntilShut).
   */
  async shutForwarding(): Promise<void> {
    const link = this.options.link ?? platformLink();
    const profiles = await this.sync().catch((error) => {
      this.log(
        "the state could not be read, so no forwarding gate was shut at the start: " +
          (error instanceof Error ? error.message : String(error)),
      );
      return [];
    });
    for (const profile of profiles) {
      const problem = await link.holdForwarding?.(profile.interfaceName);
      if (problem) this.log(`forwarding from ${profile.interfaceName} could not be shut: ${problem}`);
    }
  }

  /** Without a name: every profile that asked to come up on its own. */
  async up(name?: string): Promise<Notice | null> {
    const profiles = await this.sync();

    // Nothing to bring up is not a failure -- it is a device that has not
    // joined a wave yet, and `up` is not how it joins one.
    if (!name && profiles.length === 0) {
      return this.refuse(notice("not-enrolled"));
    }

    const wanted = name ? matchProfiles(profiles, name) : profiles.filter((p) => p.autoStart);

    if (name && wanted.length !== 1) {
      return this.refuse(wanted.length === 0 ? notice("no-such-wave", { name }) : ambiguity(name, wanted));
    }
    // Sequentially: two enrolments starting at once would race for the same
    // interface number, and the second would want a link the first just took.
    // But not behind a control server that is down: that wait has no end, and
    // the waves at servers that are up must not stand in line for it.
    for (const profile of wanted) {
      const runtime = this.runtimes.get(profileKey(profile));
      const attempt = this.upOne(profile);
      await Promise.race([
        attempt,
        new Promise<void>((resolve) => {
          // Already waiting is as good as becoming so: an attempt that was
          // under way before this call has long since said it.
          if (runtime?.notice) resolve();
          else runtime?.onWaiting.push(resolve);
        }),
      ]);
    }
    return null;
  }

  /**
   * Says no, out loud and to the caller. Logging alone was not enough: the CLI
   * printed "left ..." over a logout that had removed nothing, because the
   * only answer it ever got back was "ok".
   */
  private async refuse(refusal: Notice): Promise<Notice> {
    // The journal in English, the caller as a code: see notice.ts.
    this.log(englishText(refusal));
    await this.publish();
    return refusal;
  }

  /**
   * WireGuard wants one control socket per interface, so the configured path
   * says where they live rather than naming one: /run/wireguard/wave0.sock
   * means wave1 gets /run/wireguard/wave1.sock. Sharing one would leave the
   * second tunnel talking to the first one's device.
   */
  private socketFor(interfaceName: string): string | undefined {
    if (!this.options.socketPath) return undefined;
    return join(dirname(this.options.socketPath), `${interfaceName}.sock`);
  }

  private async upOne(profile: Profile, given?: string): Promise<void> {
    const runtime = this.runtimes.get(profileKey(profile));
    if (!runtime || runtime.tunnel) return;
    const authKey = given ?? this.joinKey(profile);
    // Guarding on the finished tunnel alone is not enough: it is only assigned
    // once `bringUp` returns, and between "login" and someone clicking approve
    // that can be minutes. A second caller would start a second enrolment, and
    // whichever one lost would then overwrite the winner's state with its own
    // timeout -- a wave reported as failed while its tunnel carries traffic.
    //
    // Except where the attempt under way has no key and this one has: that one
    // may be waiting for a browser nobody will open (a restart brought the wave
    // up without its key), and the key is the approval it waits for. It is
    // ended, and this one goes ahead in its place.
    if (runtime.starting) {
      if (!authKey || runtime.startingWithKey) return runtime.starting;
      this.logFor(profile)("a pre-auth key is at hand: the enrolment without one is given up for it");
      runtime.cancel?.abort();
      await runtime.starting.catch(() => {});
      if (runtime.tunnel) return;
      if (runtime.starting) return runtime.starting;
    }

    const starting = this.startOne(runtime, profile, authKey);
    runtime.starting = starting;
    runtime.startingWithKey = Boolean(authKey);
    try {
      await starting;
    } finally {
      if (runtime.starting === starting) {
        runtime.starting = undefined;
        runtime.startingWithKey = undefined;
      }
    }
  }

  /** The key of the wave this daemon joins by itself, for exactly that enrolment. */
  private joinKey(profile: Profile): string | undefined {
    const join = this.options.join;
    if (!join) return undefined;
    return profileKey(profile) === normaliseControlUrl(join.controlUrl) ? join.authKey : undefined;
  }

  /**
   * The enrolment `--join` names, written to the state before anything comes
   * up -- so the gate is shut for its interface at the start and `up` brings it
   * up with the key. An enrolment already there is kept as it is.
   */
  async join(): Promise<void> {
    const join = this.options.join;
    if (!join) return;
    const controlUrl = normaliseControlUrl(join.controlUrl);
    if (!controlUrl) throw new Error(`--join: ${join.controlUrl} is not a control server address`);
    await ensureProfile(this.options.statePath, controlUrl);
    await this.sync();
  }

  private async startOne(runtime: Runtime, profile: Profile, authKey?: string): Promise<void> {
    runtime.state = "starting";
    runtime.message = null;
    runtime.notice = null;
    // A link from an attempt without a key is not one to follow any more.
    if (authKey) runtime.authUrl = null;
    const cancel = new AbortController();
    runtime.cancel = cancel;
    let failure: Notice | null = null;
    void this.publish();

    try {
      const tunnel = await this.bringUpRetrying(profile, cancel.signal, {
        ...this.options,
        authKey,
        signal: cancel.signal,
        // Still "starting", not "failed": the server being down is not this
        // wave's fault and does not end the attempt. The sentence in `message`
        // stays English for an older client; see notice.ts.
        onControlWait: (wait) => {
          const waiting =
            wait &&
            (wait.cause === "clock-skew"
              ? notice("waiting-for-clock")
              : notice("waiting-for-control", { reason: wait.reason }));
          runtime.notice = waiting;
          runtime.message = waiting && englishText(waiting);
          if (waiting) for (const wake of runtime.onWaiting.splice(0)) wake();
          void this.publish();
        },
        // The same: waiting, not failed, and `up` must not stand in line for it.
        onForwardingWait: (reason) => {
          const waiting = reason === null ? null : notice("waiting-for-filter", { reason });
          runtime.notice = waiting;
          runtime.message = waiting && englishText(waiting);
          if (waiting) for (const wake of runtime.onWaiting.splice(0)) wake();
          void this.publish();
        },
        controlUrl: profile.controlUrl,
        profileKey: profileKey(profile),
        interfaceName: profile.interfaceName,
        listenPort: profile.listenPort,
        socketPath: this.socketFor(profile.interfaceName),
        log: this.logFor(profile),
        // Every server this device is in gets to make an offer; the updater
        // takes the best valid one of them all.
        hello: this.options.updater ? () => (this.options.updater as Updater).hello() : undefined,
        onUpdate: (offer) => this.options.updater?.receive(profile.controlUrl, offer),
        onControlConnected: () => void this.options.updater?.confirm(),
        onTunnelLost: (message, lost) => void this.tunnelLost(runtime, lost, message),
        onAuthUrl: (url) => {
          runtime.authUrl = withWave(url, runtime.wantedWave);
          runtime.state = "waiting-for-approval";
          void this.publish();
        },
      });

      // Only now are the addresses known, so this is the first moment the
      // overlap can be seen -- and the tunnel has to go again if there is one.
      const netmap = tunnel.currentNetmap();
      const wanted = netmap
        ? [...netmap.self.addresses, ...netmap.peers.flatMap((peer) => peer.allowedIps)]
        : [];
      const conflict = findConflict(wanted, this.claims(profileKey(profile)));
      if (conflict) {
        await this.stopTunnel(tunnel, "its addresses overlap another wave's");
        throw new Error(describeConflict(profile.label ?? profile.controlUrl, conflict));
      }

      // Its WireGuard process ended while the tunnel was still being built:
      // that is a failure, not a tunnel to put in the list as up.
      const lostEarly = this.lostEarly.get(tunnel);
      if (lostEarly !== undefined) {
        await this.stopTunnel(tunnel, "its WireGuard process ended");
        throw new Error(lostEarly);
      }

      // `down` came while the tunnel was being built: it has already said
      // "stopped", so the tunnel must not appear behind its back.
      if (cancel.signal.aborted) await this.stopTunnel(tunnel, "`down` came while it was being built");
      else {
        runtime.tunnel = tunnel;
        runtime.authUrl = null;
        runtime.state = "up";
      }
    } catch (error) {
      // Stopped on purpose by `down`, which has set the state itself.
      if (!cancel.signal.aborted) {
        runtime.state = "failed";
        runtime.message = error instanceof Error ? error.message : String(error);
        // The free device limit is not a fault to read off the wire: it gets
        // its words, with the same `used / limit` and next step as the web.
        const full = deviceLimitOf(error);
        if (full) {
          failure = notice("device-limit", {
            limit: String(full.limit),
            ...(full.used === null ? {} : { used: String(full.used) }),
            ...(full.upgradeUrl === null ? {} : { upgradeUrl: full.upgradeUrl }),
          });
          runtime.message = englishText(failure);
        }
        this.log(`${profile.label ?? profileKey(profile)} could not come up: ${runtime.message}`);
      }
    } finally {
      // Only the attempt that is still current: `down` may have been followed
      // by an `up` that has its own controller and its own waiting line.
      if (runtime.cancel === cancel) {
        runtime.cancel = undefined;
        // The waiting line ends with the attempt; a refusal with a next step stays.
        runtime.notice = failure;
        runtime.onWaiting = [];
      }
    }
    void this.publish();
  }

  /**
   * Brings the tunnel up, and again after a pause where the start failed at the
   * interface itself (an `ip addr add` that found the address already there, a
   * route the kernel removed under us). Such a failure is a race, not a state:
   * on a fresh pod two of three starts hit one, and each time the wave stayed
   * "failed" until the pod was restarted. A failed start has taken everything
   * off again (see `unwind` in engine.ts), so the next one starts clean. Any
   * other failure, and the last of these, goes to the caller as before.
   */
  private async bringUpRetrying(
    profile: Profile,
    signal: AbortSignal,
    options: Parameters<typeof bringUp>[0],
  ): Promise<Tunnel> {
    const delays = this.options.linkRetryDelaysMs ?? LINK_RETRY_DELAYS_MS;
    for (let attempt = 0; ; attempt++) {
      try {
        return await (this.options.bringUp ?? bringUp)(options);
      } catch (error) {
        const delay = delays[attempt];
        if (!(error instanceof LinkCommandError) || delay === undefined || signal.aborted) throw error;
        this.log(
          `${profile.label ?? profileKey(profile)} did not come up (${error.message}); ` +
            `trying again in ${delay / 1000}s`,
        );
        await abortableSleep(delay, signal);
        if (signal.aborted) throw error;
      }
    }
  }

  /**
   * Stops the tunnel and takes its interface away -- unless a newer tunnel has
   * the interface by now, whose device that would be. Every stop under way is
   * remembered until it is done: a `down` has already forgotten its tunnel, and
   * {@link stop} must still wait for the last thing it does to the gate.
   */
  private stopTunnel(tunnel: Tunnel, reason: string): Promise<void> {
    // Said before the stop starts, so the journal gives the cause of an
    // interface going away and not only the exit code it leaves behind.
    this.log(`stopping ${tunnel.linkName}: ${reason}`);
    const stopping = this.haltTunnel(tunnel);
    this.stopping.add(stopping);
    const forget = () => void this.stopping.delete(stopping);
    stopping.then(forget, forget);
    return stopping;
  }

  private async haltTunnel(tunnel: Tunnel): Promise<void> {
    await tunnel.stop();
    if (newerTunnel(tunnel.linkName, tunnel)) {
      this.log(`not removing ${tunnel.linkName}: a newer tunnel holds it`);
      return;
    }
    await (this.options.link ?? platformLink()).remove(tunnel.linkName).catch(() => {});
  }

  /**
   * The tunnel's WireGuard process is gone. The control connection may still be
   * up and the daemon's last word "up" -- that is what this ends: the tunnel is
   * stopped and the wave shows why it failed, until `up` brings it back.
   */
  private async tunnelLost(runtime: Runtime, tunnel: Tunnel, message: string): Promise<void> {
    if (runtime.tunnel !== tunnel) {
      // Still being built (startOne looks), or already replaced or taken down.
      this.lostEarly.set(tunnel, message);
      return;
    }
    runtime.tunnel = undefined;
    runtime.state = "failed";
    runtime.message = message;
    await this.stopTunnel(tunnel, "its WireGuard process ended");
    await runtime.expose?.close();
    runtime.expose = undefined;
    this.log(`${runtime.profile.label ?? profileKey(runtime.profile)} is down: ${message}`);
    await this.publish();
  }

  /** Waits for every stop of a tunnel that is under way, those that failed included. */
  private async stoppingDone(): Promise<void> {
    while (this.stopping.size > 0) await Promise.allSettled([...this.stopping]);
  }

  async down(wanted?: string): Promise<Notice | null> {
    let matched: Set<string> | null = null;
    if (wanted) {
      const found = matchProfiles(await this.sync(), wanted);
      if (found.length !== 1) {
        return this.refuse(
          found.length === 0 ? notice("no-such-wave", { name: wanted }) : ambiguity(wanted, found),
        );
      }
      matched = new Set(found.map((p) => profileKey(p)));
    }
    for (const runtime of this.runtimes.values()) {
      if (matched && !matched.has(profileKey(runtime.profile))) continue;
      const tunnel = runtime.tunnel;
      runtime.tunnel = undefined;
      runtime.state = "stopped";
      runtime.authUrl = null;
      // An enrolment still waiting -- for a human or for the control server --
      // ends here; left running it would retry forever with nobody to see it.
      if (runtime.cancel) {
        runtime.cancel.abort();
        runtime.message = null;
        runtime.notice = null;
      }
      if (tunnel) await this.stopTunnel(tunnel, "`down`");
      // The proxy answers on the tunnel's address, so it goes with the tunnel.
      await runtime.expose?.close();
      runtime.expose = undefined;
    }
    await this.publish();
    return null;
  }

  /** Leaves one wave and forgets its keys; the others are untouched. */
  async logout(wanted: string): Promise<Notice | null> {
    const found = matchProfiles(await this.sync(), wanted);
    // Never a bulk operation, and never a guess: this throws keys away.
    if (found.length !== 1) {
      return this.refuse(
        found.length === 0 ? notice("no-such-wave", { name: wanted }) : ambiguity(wanted, found),
      );
    }

    const profile = found[0] as Profile;
    const key = profileKey(profile);
    const url = profile.controlUrl;
    const name = profile.label ?? url;
    await this.down(key);
    // Best effort: the local enrolment goes away either way.
    await new ControlClient(profile).logout().catch((error) => this.log(`${name} logout: ${error}`));
    await removeProfile(this.options.statePath, key);
    this.runtimes.delete(key);
    // The server's offers stay while another wave there is still enrolled.
    const remaining = await loadProfiles(this.options.statePath).catch(() => []);
    if (!remaining.some((other) => other.controlUrl === url)) this.options.updater?.forget(url);
    this.log(`left ${name}`);
    await this.publish();
    return null;
  }

  /**
   * Enrols with a further server. The profile is written before the tunnel is
   * attempted, so a device that gets interrupted mid-enrolment can simply be
   * told `wave up` again rather than starting over.
   */
  async login(wanted: string, authKey?: string, newWave = false, waveId?: string): Promise<Notice | null> {
    const controlUrl = normaliseControlUrl(wanted);
    if (!controlUrl) return this.refuse(notice("not-a-control-url", { name: wanted }));

    // A further wave at a server this device is already in -- another
    // project's network there -- is a new enrolment; the approval asks which.
    const profile = await ensureProfile(this.options.statePath, controlUrl, { another: newWave });
    await this.sync();
    // Named before the attempt starts: the link is made when the server answers.
    const runtime = this.runtimes.get(profileKey(profile));
    if (runtime) runtime.wantedWave = waveId || undefined;
    await this.upOne(profile, authKey);
    return null;
  }

  /**
   * Gets a certificate for one wave and keeps it from then on.
   *
   * Named like every other command that means one wave: by its control server.
   * Without a name it is this device's own name there, which is the case that
   * needs no thought -- and with one, the server decides whether it is this
   * device's to ask for.
   */
  async cert(
    wanted?: string,
    names?: string[],
    wildcard?: boolean,
    dsm?: boolean,
  ): Promise<CertificateStatus[] | { waiting: CertWaiting } | Notice> {
    const profiles = await this.sync();
    if (profiles.length === 0) {
      return this.refuse(notice("not-enrolled"));
    }

    const found = wanted ? matchProfiles(profiles, wanted) : profiles;
    if (found.length !== 1) {
      return this.refuse(
        found.length === 0
          ? notice("no-such-wave", { name: wanted ?? "" })
          : wanted
            ? ambiguity(wanted, found)
            : notice("cert-which-wave", { count: String(found.length) }),
      );
    }

    const profile = found[0] as Profile;
    const log = this.logFor(profile);
    try {
      const result = await issueCertificate({
        statePath: this.options.statePath,
        profile,
        names,
        wildcard,
        dsm,
        log,
      });
      // Handed straight back rather than waited on: the records need a person,
      // and the caller is the only one here who can reach one.
      if ("waiting" in result) return { waiting: { name: result.name, records: result.waiting } };

      await this.sync();
      await this.publish();
      return [{ profileId: profileKey(profile), controlUrl: profile.controlUrl, ...result.issued }];
    } catch (error) {
      // What was asked for, in the words it was asked in. `--wildcard` sends no
      // names at all -- the suffix comes from the netmap, which is exactly what
      // a failure here may not have got to -- so an empty list is not "no name"
      // but "the wildcard", and without either it is the wave itself.
      return this.refuse(
        notice("cert-failed", {
          ...(names?.length ? { names: names.join(", ") } : wildcard ? { wildcard: "1" } : {}),
          controlUrl: profile.controlUrl,
          reason: describe(error),
        }),
      );
    }
  }

  /**
   * The one wave a command is about: named by its server, or the only one.
   * The same rule as `cert`, with its own words for the case of several.
   */
  private async oneProfile(wanted: string | undefined): Promise<Profile | Notice> {
    const profiles = await this.sync();
    if (profiles.length === 0) return this.refuse(notice("not-enrolled"));
    const found = wanted ? matchProfiles(profiles, wanted) : profiles;
    if (found.length !== 1) {
      return this.refuse(
        found.length === 0
          ? notice("no-such-wave", { name: wanted ?? "" })
          : wanted
            ? ambiguity(wanted, found)
            : notice("expose-which-wave", { count: String(found.length) }),
      );
    }
    return found[0] as Profile;
  }

  /** The wave's domain: the live netmap's when the tunnel is up, the last one seen otherwise. */
  private async suffixOf(profile: Profile): Promise<{ suffix: string | null; hostname: string | null }> {
    const snapshot = await this.runtimes.get(profileKey(profile))?.tunnel?.snapshot();
    return {
      suffix: snapshot?.dnsSuffix ?? profile.label ?? null,
      hostname: snapshot?.self?.hostname ?? null,
    };
  }

  /**
   * The zone this wave's pier names live in (D12): the live netmap's while the
   * tunnel is up and the wave has a pier, otherwise the server's word for it.
   * Asked rather than assumed, because the label is the operator's to choose.
   */
  private async pierZoneOf(profile: Profile, hostname: string | null): Promise<string | Notice> {
    const snapshot = await this.runtimes.get(profileKey(profile))?.tunnel?.snapshot();
    if (snapshot?.pier) return snapshot.pier.zone;
    try {
      return (await new ControlClient(profile).piers()).zone;
    } catch (error) {
      return this.pierFailure(error, profile, "", hostname);
    }
  }

  /** What a refusal from the pier routes means to this device's owner. */
  private async pierFailure(
    error: unknown,
    profile: Profile,
    name: string,
    hostname: string | null,
  ): Promise<Notice> {
    if (error instanceof HttpError) {
      const reason = serverReason(error);
      if (error.status === 403 && reason.includes("allow-pier")) {
        return this.refuse(notice("pier-not-allowed", { device: hostname ?? "<device>" }));
      }
      return this.refuse(notice("pier-refused", { name, reason }));
    }
    return this.refuse(notice("pier-failed", { controlUrl: profile.controlUrl, reason: describe(error) }));
  }

  /**
   * Puts a name into the open network and proxies it to a service here (D12).
   *
   * Everything that can be checked on this device is checked first -- the name,
   * the URL, the port -- and nothing is changed until the server has accepted
   * the claim. What the server decides (the operator's lock, a name that is
   * taken) comes back as the server's own words, with the next step where
   * there is one. The claim is made even when there is no certificate yet; the
   * listener opens by itself once one covers the name.
   */
  async expose(
    wanted: string | undefined,
    name: string,
    localUrl: string,
    port = 443,
  ): Promise<ExposedName | Notice> {
    const profile = await this.oneProfile(wanted);
    if ("code" in profile) return profile;
    const { hostname } = await this.suffixOf(profile);
    const local = parseLocalUrl(localUrl);
    if (!local) return this.refuse(notice("expose-bad-url", { url: localUrl }));
    const zone = await this.pierZoneOf(profile, hostname);
    if (typeof zone !== "string") return zone;

    const label = exposeLabel(name, zone);
    if (!label) return this.refuse(notice("expose-bad-name", { name, suffix: zone }));

    // The device's own listener behind its own name would proxy to itself.
    const runtime = this.runtimes.get(profileKey(profile));
    const self = (await runtime?.tunnel?.snapshot())?.self;
    if (self && local.port === port && [self.ipv4, self.ipv6, self.dnsName].includes(local.host)) {
      return this.refuse(notice("expose-loop", { url: local.url }));
    }

    // The claim opens the pier's way to this port at once. If something other
    // than our own listener already answers there, the internet would reach it
    // directly, without TLS in front -- so that is a refusal, before the claim.
    if (self?.ipv4 && !runtime?.expose?.holds(port) && (await somethingListens(self.ipv4, port))) {
      return this.refuse(notice("expose-port-busy", { port: String(port), address: self.ipv4 }));
    }

    const log = this.logFor(profile);
    let response: Awaited<ReturnType<ControlClient["exposePier"]>>;
    try {
      response = await new ControlClient(profile).exposePier(label, port);
    } catch (error) {
      return this.pierFailure(error, profile, name, hostname);
    }

    const key = profileKey(profile);
    const current = (await this.sync()).find((entry) => profileKey(entry) === key) ?? profile;
    const exposed = [
      ...current.exposed.filter((entry) => entry.name !== label),
      { name: label, dnsName: response.dnsName, localUrl: local.url, port: response.port },
    ];
    await updateProfile(this.options.statePath, key, { exposed });
    log(`exposing ${response.dnsName} on port ${response.port} -> ${local.url}`);
    await this.sync();
    await this.reconcileExpose();
    await this.publish();

    const fqdn = response.dnsName.toLowerCase();
    const state = this.runtimes.get(key)?.exposeStates?.get(fqdn);
    const firewall = await this.firewallFor(profile, response.port);
    if (firewall) {
      log(
        `${firewall.tool} drops incoming TCP ${response.port} on ${firewall.interface}, so the pier cannot ` +
          `reach ${response.dnsName}; to let it in: ${firewall.command}`,
      );
    }
    return {
      profileId: profileKey(profile),
      controlUrl: profile.controlUrl,
      name: label,
      dnsName: response.dnsName,
      port: response.port,
      localUrl: local.url,
      ...viewOf(state ?? { state: "tunnel-down" }),
      firewall,
    };
  }

  /** Takes a name out again: on the server first, so a failure there changes nothing here. */
  async unexpose(wanted: string | undefined, name: string): Promise<ExposedName | Notice> {
    const profile = await this.oneProfile(wanted);
    if ("code" in profile) return profile;
    const { hostname } = await this.suffixOf(profile);
    const zone = await this.pierZoneOf(profile, hostname);
    if (typeof zone !== "string") return zone;
    const label = exposeLabel(name, zone);
    if (!label) return this.refuse(notice("expose-bad-name", { name, suffix: zone }));

    const key = profileKey(profile);
    let result: Awaited<ReturnType<ControlClient["unexposePier"]>> | null = null;
    try {
      result = await new ControlClient(profile).unexposePier(label);
    } catch (error) {
      // The server not knowing the name is how it looks after `deny-pier`; what
      // is left here is then only the local half, and that is still removed.
      const known = profile.exposed.some((entry) => entry.name === label);
      if (!(error instanceof HttpError && error.status === 404 && known)) {
        if (error instanceof HttpError && error.status === 404) {
          return this.refuse(notice("unexpose-unknown", { name }));
        }
        return this.pierFailure(error, profile, name, hostname);
      }
    }

    const entry = profile.exposed.find((item) => item.name === label);
    await updateProfile(this.options.statePath, key, {
      exposed: profile.exposed.filter((item) => item.name !== label),
    });
    const dnsName = result?.dnsName ?? (entry ? exposedDnsName(entry, zone) : `${label}.${zone}`);
    this.logFor(profile)(`no longer exposing ${dnsName}`);
    await this.sync();
    await this.reconcileExpose();
    await this.publish();
    return {
      profileId: profileKey(profile),
      controlUrl: profile.controlUrl,
      name: label,
      dnsName,
      port: result?.port ?? entry?.port ?? 443,
      localUrl: entry?.localUrl ?? null,
      state: "removed",
      detail: null,
      firewall: null,
    };
  }

  /** What the operator allows for this device and the names it has, with where each one stands here. */
  async exposedList(wanted: string | undefined): Promise<ExposedList | Notice> {
    const profile = await this.oneProfile(wanted);
    if ("code" in profile) return profile;
    const { hostname } = await this.suffixOf(profile);
    let remote: Awaited<ReturnType<ControlClient["piers"]>>;
    try {
      remote = await new ControlClient(profile).piers();
    } catch (error) {
      return this.pierFailure(error, profile, "", hostname);
    }

    const runtime = this.runtimes.get(profileKey(profile));
    const states = runtime?.exposeStates ?? new Map<string, ListenerState>();
    const names: ExposedName[] = [];
    for (const pier of remote.piers) {
      const entry = profile.exposed.find((item) => item.name === pier.name);
      const state: ListenerState | { state: ExposeState } = !entry
        ? { state: "unmapped" }
        : (states.get(pier.dnsName.toLowerCase()) ?? { state: "tunnel-down" });
      names.push({
        profileId: profileKey(profile),
        controlUrl: profile.controlUrl,
        name: pier.name,
        dnsName: pier.dnsName,
        port: pier.port,
        localUrl: entry?.localUrl ?? null,
        ...viewOf(state),
        firewall: entry ? await this.firewallFor(profile, pier.port) : null,
      });
    }
    for (const entry of profile.exposed) {
      if (remote.piers.some((pier) => pier.name === entry.name)) continue;
      names.push({
        profileId: profileKey(profile),
        controlUrl: profile.controlUrl,
        name: entry.name,
        dnsName: exposedDnsName(entry, remote.zone),
        port: entry.port,
        localUrl: entry.localUrl,
        state: "not-claimed",
        detail: null,
        firewall: null,
      });
    }
    return {
      profileId: profileKey(profile),
      controlUrl: profile.controlUrl,
      allowed: remote.allowed,
      zone: remote.zone,
      pier: remote.pier,
      names,
    };
  }

  /**
   * Whether a firewall here keeps the pier from the listener on `port`
   * (host-firewall.ts). Asked on the interface the tunnel really has; without
   * a tunnel there is nothing to ask about yet.
   */
  private async firewallFor(profile: Profile, port: number): Promise<ExposedName["firewall"]> {
    const tunnel = this.runtimes.get(profileKey(profile))?.tunnel;
    if (!tunnel) return null;
    const link = this.options.link ?? platformLink();
    const block = await link.hostFirewall?.(tunnel.linkName, port).catch(() => null);
    return block ? { ...block, interface: tunnel.linkName } : null;
  }

  /**
   * What `wave pier status` shows: this device's own names with the state of
   * their listener, and -- on the pier node -- every name it splices, with
   * whether the device behind it can be reached. The reason a name does not
   * work is the state, not a log line.
   */
  async pierStatus(): Promise<PierRow[]> {
    const profiles = await this.sync();
    await this.reconcileExpose();
    const rows: PierRow[] = [];
    for (const profile of profiles) {
      const runtime = this.runtimes.get(profileKey(profile));
      const snapshot = await runtime?.tunnel?.snapshot();
      const zone = pierZoneFallback(snapshot, profile);
      const own = new Set<string>();
      for (const entry of profile.exposed) {
        const dnsName = zone ? exposedDnsName(entry, zone) : (entry.dnsName ?? entry.name);
        own.add(dnsName.toLowerCase());
        rows.push({
          profileId: profileKey(profile),
          controlUrl: profile.controlUrl,
          kind: "own",
          dnsName,
          port: entry.port,
          localUrl: entry.localUrl,
          target: null,
          ...viewOf(runtime?.exposeStates?.get(dnsName.toLowerCase()) ?? { state: "tunnel-down" }),
        });
      }
      // Only the pier node splices; everywhere else the netmap lists the names
      // of reachable peers for the resolver, and this device serves none of them.
      if (!snapshot?.pier?.self) continue;
      for (const pier of snapshot.piers) {
        if (own.has(pier.dnsName.toLowerCase()) || pier.ipv4 === snapshot.self?.ipv4) continue;
        const peer = snapshot.peers.find((candidate) => candidate.ipv4 === pier.ipv4);
        const reachable =
          !!peer &&
          pathKind({
            via: peer.via ?? null,
            lastHandshakeSecondsAgo: peer.lastHandshakeSecondsAgo ?? null,
          }) !== "none";
        rows.push({
          profileId: profileKey(profile),
          controlUrl: profile.controlUrl,
          kind: "served",
          dnsName: pier.dnsName,
          port: pier.port,
          localUrl: null,
          target: { hostname: peer?.hostname ?? null, ipv4: pier.ipv4 },
          state: reachable ? "reachable" : "unreachable",
          detail: null,
        });
      }
    }
    return rows;
  }

  /** The certificate and key a name is served with, read fresh -- a renewal needs no restart. */
  private async certificateFor(runtime: Runtime, fqdn: string): Promise<PemPair | "none" | "expired"> {
    const choice = chooseCertificate(runtime.profile.certs, fqdn);
    if (!choice) return "none";
    if ("expired" in choice) return "expired";
    return (await readPem(certPaths(this.options.statePath, choice.record.name))) ?? "none";
  }

  /**
   * Brings the proxies in line with the state: a listener per port for every
   * wave whose tunnel is up and that has names a certificate covers, on that
   * wave's own address -- and none for a wave that is down, gone or has no
   * names. Safe to call at any time, and one run at a time.
   */
  private reconcileExpose(): Promise<void> {
    // After the one in flight, not instead of it: what called this has just
    // changed something, and a run that began before that has not seen it.
    const run = (this.reconciling ?? Promise.resolve()).then(() => this.runReconcile());
    this.reconciling = run.catch(() => {});
    return run;
  }

  private async runReconcile(): Promise<void> {
    for (const runtime of this.runtimes.values()) {
      const profile = runtime.profile;
      const snapshot = await runtime.tunnel?.snapshot().catch(() => undefined);
      if (profile.exposed.length === 0 || !snapshot) {
        // Nothing to proxy, or nowhere to listen: whatever was open is closed.
        await runtime.expose?.close();
        runtime.expose = undefined;
        // Readers take a missing entry for "tunnel-down".
        runtime.exposeStates = new Map();
        continue;
      }
      const zone = pierZoneFallback(snapshot, profile);
      if (!zone) continue;
      runtime.expose ??= new ExposeListeners({
        certificate: (fqdn) => this.certificateFor(runtime, fqdn),
        log: this.logFor(profile),
      });
      const targets = profile.exposed.flatMap((entry) => {
        const local = parseLocalUrl(entry.localUrl);
        return local ? [{ fqdn: exposedDnsName(entry, zone), local, port: entry.port }] : [];
      });
      try {
        runtime.exposeStates = await runtime.expose.reconcile(snapshot.self?.ipv4 ?? null, targets);
      } catch (error) {
        this.logFor(profile)(`expose: ${describe(error)}`);
      }
    }
    // A wave that was logged out takes its listeners with it.
    for (const runtime of this.runtimes.values()) {
      if (!runtime.tunnel && runtime.expose) {
        await runtime.expose.close();
        runtime.expose = undefined;
      }
    }
  }

  /** What this device holds, across every wave. */
  async localServices(wanted?: string): Promise<LocalServiceView[] | Notice> {
    const profile = await this.oneProfile(wanted);
    if ("code" in profile) return profile;
    const key = profileKey(profile);
    return this.localServiceRows(this.runtimes.get(key) as Runtime);
  }

  private localServiceRows(runtime: Runtime): LocalServiceView[] {
    const { profile, tunnel } = runtime;
    const key = profileKey(profile);
    const states = tunnel?.localServiceStatus?.() ?? [];
    return profile.localServices.map((entry) => ({
      profileId: key,
      ...entry,
      url: null,
      ipv4: null,
      ipv6: null,
      state: tunnel ? "not-advertised" : "tunnel-down",
      detail: null,
      ...states.find((state) => state.name === entry.name),
    }));
  }

  async serve(
    wanted: string | undefined,
    given: string,
    localUrl?: string,
  ): Promise<LocalServiceView[] | Notice> {
    const profile = await this.oneProfile(wanted);
    if ("code" in profile) return profile;
    const key = profileKey(profile);
    const name = given.trim().toLowerCase();
    if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(name) || name.slice(2, 4) === "--")
      return this.refuse(notice("local-service-name"));
    const target = localUrl === undefined ? undefined : localServiceTarget(localUrl);
    if (localUrl !== undefined && !target) return this.refuse(notice("local-service-url"));
    if (this.changingLocalServices.has(key)) return this.refuse(notice("local-service-busy"));
    this.changingLocalServices.add(key);
    try {
      const mappings = [
        ...profile.localServices.filter((entry) => entry.name !== name),
        ...(target ? [{ name, localUrl: target.url }] : []),
      ];
      // Separate server namespace; never posts the connector's replacement endpoint.
      await new ControlClient(profile).syncLocalServices(mappings.map((entry) => entry.name));
      const saved = await updateProfile(this.options.statePath, key, { localServices: mappings });
      if (!saved) throw new Error("The wave was left while saving the service");
      await this.sync();
      await this.runtimes.get(key)?.tunnel?.updateLocalServices(mappings);
      await this.publish();
      return this.localServices(key);
    } catch (error) {
      return this.refuse(notice("local-service-failed", { name, reason: describe(error) }));
    } finally {
      this.changingLocalServices.delete(key);
    }
  }

  /** What this device holds, across every wave. */
  async certs(): Promise<CertificateStatus[]> {
    const profiles = await this.sync();
    return profiles.flatMap((profile) =>
      // A record whose name is no name has no place a certificate could be;
      // left out, so that one such entry does not take the whole list with it.
      profile.certs
        .filter((record) => isCertName(record.name))
        .map((record) => ({
          profileId: profileKey(profile),
          controlUrl: profile.controlUrl,
          ...record,
          ...certPaths(this.options.statePath, record.name),
        })),
    );
  }

  /**
   * Renews what has reached its date, silently and on its own.
   *
   * The whole point of the first issuance being a command is that this one is
   * not: a service that stops serving HTTPS after ninety days because nobody
   * ran anything is the failure this exists to prevent. A renewal that fails
   * is logged and tried again on the next round -- the date stays in the past
   * until one succeeds.
   */
  async renewDue(now: Date = new Date()): Promise<void> {
    for (const profile of await this.sync()) {
      for (const record of dueCertificates(profile, now)) {
        const log = this.logFor(profile);
        try {
          const result = await issueCertificate({
            statePath: this.options.statePath,
            profile,
            names: namesOf(record),
            dsm: record.dsm,
            log,
          });
          // Written by a version that still ran hooks. The new record has
          // none, so this is said once, at the renewal that drops it.
          if (record.hook) {
            log(
              `${record.name}: the renewal hook "${record.hook}" is no longer run (wave cert --hook was removed); reload the service that uses the certificate yourself`,
            );
          }
          // Nobody is watching a renewal, so a record that has to be made by
          // hand is said out loud and left: the date stays in the past, the
          // next round asks again, and the order at the CA stays open.
          if ("waiting" in result) {
            for (const wanted of result.waiting) {
              log(`${record.name} needs a TXT record: ${wanted.name} = ${wanted.value}`);
            }
          }
        } catch (error) {
          log(`could not renew ${record.name}: ${describe(error)}`);
        }
      }
    }
  }

  /**
   * Binds the control socket and starts serving. node:net rather than a
   * Bun-specific listener, because the same call gives a named pipe on
   * Windows and a unix socket everywhere else.
   */
  async listen(): Promise<string> {
    const path = this.options.controlSocketPath ?? DEFAULT_SOCKET_PATH;
    if (!isPipe(path)) {
      mkdirSync(dirname(path), { recursive: true, mode: 0o755 });
      if (existsSync(path)) rmSync(path, { force: true });
    }

    this.server = this.controlServer(() => false);
    await new Promise<void>((resolve, reject) => {
      this.server?.once("error", reject);
      this.server?.listen(path, resolve);
    });

    await this.applyPermissions(path);
    if (isPipe(path)) await this.listenForAdmins(adminPipePath(path));
    this.ticker = setInterval(() => {
      void this.checkFiledropFirewall().catch(() => {});
      void this.publish();
    }, 1000);
    // Hourly, and once at the start: a renewal window is days wide, so the
    // exact moment does not matter -- being there at all does.
    this.renewals = setInterval(() => void this.renewDue().catch(() => {}), RENEWAL_CHECK_MS);
    void this.renewDue().catch(() => {});
    // A certificate that arrives, a tunnel that comes up: the listener for a
    // name opens within seconds of whichever happens last, with nobody asking.
    this.exposing = setInterval(() => void this.reconcileExpose().catch(() => {}), EXPOSE_CHECK_MS);
    return path;
  }

  /** One listener of the control protocol; `admin` is asked as each client connects. */
  private controlServer(admin: () => boolean): Server {
    return createServer((socket: Socket) => {
      const client: ClientData = { reader: new LineReader(), admin: admin() };
      socket.setEncoding("utf8");
      socket.on("data", (chunk: string) => {
        for (const line of client.reader.push(chunk)) void this.handle(socket, client, line);
        // A line that never ends is nobody's request; the reader has stopped
        // keeping it, and the connection goes with it.
        if (client.reader.overflowed) socket.destroy();
      });
      socket.on("error", () => socket.destroy());
      socket.on("close", () => {
        if (client.watch) this.watchers.delete(client.watch);
      });
    });
  }

  /**
   * The second pipe, where Windows itself decides who is an Administrator: the
   * ACL lets nobody else open it. Until that ACL is in place a client is nobody
   * special, and without it the pipe is closed again -- then updates can still
   * not be asked for, but by nobody who should not. Never a reason not to start.
   */
  private async listenForAdmins(path: string): Promise<void> {
    let restricted = false;
    const server = this.controlServer(() => restricted);
    try {
      const native = await this.pipeNative();
      if (!native) throw new Error("there is no way to set an ACL here");
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(path, resolve);
      });
      native.setDacl(path, ADMIN_PIPE_SDDL);
      restricted = true;
      this.adminServer = server;
    } catch (error) {
      server.close();
      this.log(`no control pipe for Administrators (${describe(error)}); \`wave update\` will be refused`);
    }
  }

  /** What sets a pipe's ACL here, or null. */
  private async pipeNative(): Promise<PipeNative | null> {
    if (this.options.pipeNative !== undefined) return this.options.pipeNative;
    if (process.platform !== "win32") return null;
    return await windowsPipeNative().catch((error) => {
      this.log(`could not load the Windows security functions (${describe(error)})`);
      return null;
    });
  }

  /**
   * Access is decided by the socket's permissions: root always, plus one group
   * if configured. Without a group the socket stays root-only rather than
   * falling back to something more permissive.
   */
  private async applyPermissions(path: string): Promise<void> {
    if (isPipe(path)) {
      // A named pipe carries an ACL instead of a mode. The default limits it
      // to SYSTEM and Administrators; the group `wave` is added on top of
      // that, and only where it exists (see pipe-acl.ts).
      const native = await this.pipeNative();
      applyPipeAcl(path, this.options.socketGroup, native, (message) => this.log(message));
      return;
    }
    const owner = this.options.socketUser ? resolveUserId(this.options.socketUser) : null;
    if (this.options.socketUser && owner === null) {
      this.log(`user ${this.options.socketUser} does not exist; the control socket stays root's`);
    }
    const group = this.options.socketGroup ? resolveGroupId(this.options.socketGroup) : null;
    if (group === null) {
      chmodSync(path, 0o600);
      if (this.options.socketGroup) {
        this.log(`group ${this.options.socketGroup} does not exist; only root can use the control socket`);
      }
      if (owner !== null) this.handOver(path, owner, 0);
      return;
    }
    try {
      chownSync(path, owner ?? 0, group);
      chmodSync(path, 0o660);
      this.log(
        `control socket at ${path} for group ${this.options.socketGroup}` +
          (owner !== null ? ` and user ${this.options.socketUser}` : ""),
      );
    } catch (error) {
      chmodSync(path, 0o600);
      this.log(`could not hand the socket to the group (${error}); only root can use it`);
    }
  }

  /** The socket to one user beside root; a failure leaves it root's alone. */
  private handOver(path: string, owner: number, group: number): void {
    try {
      chownSync(path, owner, group);
      this.log(`control socket at ${path} for user ${this.options.socketUser}`);
    } catch (error) {
      this.log(`could not hand the socket to ${this.options.socketUser} (${error}); only root can use it`);
    }
  }

  /**
   * Whether the caller may do what only root may. Fails closed: a check that
   * errors, or cannot tell, is a no. Where no check applies (Linux) everyone
   * who got through the socket's group is let through, as before.
   */
  private async callerIsAdmin(socket: Socket, client: ClientData): Promise<boolean> {
    if (client.admin) return true;
    const check = this.options.callerCheck === undefined ? callerCheckFor() : this.options.callerCheck;
    if (!check) return true;
    try {
      return (await check(socket)) === true;
    } catch {
      return false;
    }
  }

  private async handle(socket: Socket, client: ClientData, line: string): Promise<void> {
    const reply = (message: unknown) => socket.write(encodeMessage(message));
    const refusal = (said: Notice) => ({ type: "error", message: englishText(said), notice: said });

    // A line that is not JSON is an unknown command like any other. Thrown
    // from here it would be a rejection nobody handles -- `handle` is not
    // awaited -- and anyone allowed on the socket could end the daemon with it.
    let json: unknown;
    try {
      json = JSON.parse(line);
    } catch {
      json = null;
    }
    const parsed = Request.safeParse(json);
    if (!parsed.success) {
      reply(refusal(notice("unknown-command")));
      return;
    }

    switch (parsed.data.command) {
      case "status":
        reply({ type: "status", status: await this.status() });
        return;
      case "watch": {
        // One callback per connection, so closing removes exactly that one.
        client.watch ??= (status: Status) => reply({ type: "status", status });
        this.watchers.add(client.watch);
        reply({ type: "status", status: await this.status() });
        return;
      }
      case "up": {
        const refused = await this.up(parsed.data.controlUrl);
        if (refused) reply(refusal(refused));
        else reply({ type: "status", status: await this.status() });
        return;
      }
      case "serve":
      case "unserve":
      case "local-services": {
        const request = parsed.data;
        const result =
          request.command === "local-services"
            ? await this.localServices(request.controlUrl)
            : await this.serve(
                request.controlUrl,
                request.name,
                request.command === "serve" ? request.localUrl : undefined,
              );
        reply(Array.isArray(result) ? { type: "local-services", services: result } : refusal(result));
        return;
      }
      case "probe-service": {
        const request = parsed.data;
        const profile = await this.oneProfile(request.controlUrl);
        if ("code" in profile) {
          reply(refusal(profile));
          return;
        }
        const mapping = (request.scope === "private" ? profile.localServices : profile.exposed).find(
          (entry) => entry.name === request.name,
        );
        if (!mapping) {
          reply(refusal(notice("service-not-mapped")));
          return;
        }
        reply({
          type: "service-probe",
          profileId: profileKey(profile),
          name: request.name,
          scope: request.scope,
          ...(await probeService(mapping.localUrl, request.scope)),
          checkedAt: Date.now(),
        });
        return;
      }
      case "down": {
        const refused = await this.down(parsed.data.controlUrl);
        reply(refused ? refusal(refused) : { type: "ok" });
        return;
      }
      case "logout": {
        const refused = await this.logout(parsed.data.controlUrl);
        reply(refused ? refusal(refused) : { type: "ok" });
        return;
      }
      case "login": {
        const refused = await this.login(
          parsed.data.controlUrl,
          parsed.data.authKey,
          parsed.data.newWave,
          parsed.data.waveId,
        );
        if (refused) reply(refusal(refused));
        else reply({ type: "status", status: await this.status() });
        return;
      }
      case "cert": {
        // `--hook` is gone: a shell command run as root on every renewal, set
        // through a socket open to ordinary accounts, was a way to root. An
        // older CLI still sends one; it is refused rather than dropped, or the
        // service it meant to reload would quietly keep the old certificate.
        if (parsed.data.hook !== undefined) {
          reply(refusal(notice("cert-hook-removed")));
          return;
        }
        const result = await this.cert(
          parsed.data.controlUrl,
          parsed.data.names,
          parsed.data.wildcard,
          parsed.data.dsm,
        );
        if ("code" in result) reply(refusal(result));
        else if ("waiting" in result) reply({ type: "cert-waiting", waiting: result.waiting });
        else reply({ type: "certs", certs: result });
        return;
      }
      case "certs":
        reply({ type: "certs", certs: await this.certs() });
        return;
      case "expose": {
        const result = await this.expose(
          parsed.data.controlUrl,
          parsed.data.name,
          parsed.data.localUrl,
          parsed.data.port,
        );
        reply("code" in result ? refusal(result) : { type: "exposed", exposed: result });
        return;
      }
      case "unexpose": {
        const result = await this.unexpose(parsed.data.controlUrl, parsed.data.name);
        reply("code" in result ? refusal(result) : { type: "exposed", exposed: result });
        return;
      }
      case "exposed": {
        const result = await this.exposedList(parsed.data.controlUrl);
        reply("code" in result ? refusal(result) : { type: "exposed-list", list: result });
        return;
      }
      case "pier-status":
        reply({ type: "pier-status", rows: await this.pierStatus() });
        return;
      case "update": {
        const updater = this.options.updater;
        if (!updater) {
          reply(refusal(notice("updates-from-source")));
          return;
        }
        const { channel, autoUpdate, install } = parsed.data;
        // Installing is free for whoever may use the socket: the daemon alone
        // picks the release, checks its signature, its channel and that it is
        // newer -- asking only brings forward what automatic updates would do
        // anyway. The channel and the switch are different: they decide which
        // binaries root will run from now on, or that it runs none. With the
        // socket open to a group of ordinary accounts (macOS, Windows) that is
        // root's to say; anyone who cannot be shown to be root or an
        // Administrator gets the status and the reason, and nothing changes.
        if (
          (channel !== undefined || autoUpdate !== undefined) &&
          !(await this.callerIsAdmin(socket, client))
        ) {
          const said = notice("update-admin-only");
          this.log("update refused: the caller is not root or an Administrator, or could not be told");
          reply({ type: "update", update: updater.status(), message: englishText(said), notice: said });
          return;
        }
        if (channel !== undefined || autoUpdate !== undefined) {
          await updater.configure({ channel, autoUpdate });
          // The servers assign the channel, so they have to hear the new wish
          // now and not with the next reconnect.
          for (const runtime of this.runtimes.values()) runtime.tunnel?.announce();
        }
        // On success the process ends here and the caller hears nothing but
        // the socket closing -- which is what "restarting" looks like.
        const said = install ? await updater.installNow() : null;
        reply({ type: "update", update: updater.status(), message: said && englishText(said), notice: said });
        return;
      }
    }
  }

  async stop(): Promise<void> {
    this.options.updater?.stop();
    if (this.ticker) clearInterval(this.ticker);
    if (this.renewals) clearInterval(this.renewals);
    if (this.exposing) clearInterval(this.exposing);
    this.watchers.clear();
    this.server?.close();
    this.adminServer?.close();
    // Before the tunnels: a retry timer left behind would keep the process alive.
    for (const runtime of this.runtimes.values()) runtime.cancel?.abort();
    // A `down` that is stopping its tunnel -- SIGTERM arrives during it -- has
    // forgotten the tunnel already; its last hold on the gate is waited for here.
    await this.stoppingDone();
    for (const runtime of this.runtimes.values()) await runtime.expose?.close();
    for (const runtime of this.runtimes.values()) {
      if (runtime.tunnel) this.log(`stopping ${runtime.tunnel.linkName}: the daemon is stopping`);
      await runtime.tunnel?.stop();
    }
    await this.stoppingDone();
  }
}
