import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import {
  type DnsServer,
  isReservedZone,
  type ResolverConfig,
  reverseZonesFor,
  startDnsServer,
} from "@wave/dns";
import { withFiledropRules } from "@wave/ipc";
import { MagicSock, RelayClient } from "@wave/magicsock";
import { type Candidate, formatEndpoint, type Netmap } from "@wave/proto";
import { ControlClient, verifyNetmap } from "./api.ts";
import { confineNetmap, waveRecords } from "./confine.ts";
import { ControlSocket, type ControlSocketOptions } from "./control-socket.ts";
import { dnsFingerprint, planDns } from "./dns-plan.ts";
import { findTool } from "./install.ts";
import { type DnsSettings, type FilterResult, interfaceIndex, type LinkBackend } from "./link.ts";
import { nameFilePath, pidFilePath, RUN_DIR } from "./link-darwin.ts";
import { platformLink } from "./link-platform.ts";
import { pidFilePath as windowsPidFilePath, runDir as windowsRunDir } from "./link-windows.ts";
import { LocalServiceListeners, type LocalServiceMapping, type LocalServiceState } from "./local-services.ts";
import { desiredAddresses, desiredRoutes, planDeviceUpdate, planTakeaway } from "./reconcile.ts";
import { type RetryOptions, retrying, sleep } from "./retry.ts";
import { ensureProfile, type Profile, profileKey, updateProfile } from "./state.ts";
import { defaultSocketPath, type SetDeviceRequest, uapiReady, WgControl } from "./wgctl.ts";
import { findWireguardGo, missingMessage } from "./wireguard-go.ts";

/** 1280 is the largest size that survives any path, relays included. */
export const DEFAULT_MTU = 1280;
const NO_POLICY = "no policy: every peer may reach every port";
const STUN_REFRESH_MS = 60_000;
/** How long to wait for a path before trying a fresh source port. */
const REBIND_INTERVAL_MS = 10_000;
const MAX_REBINDS = 3;
/** A filter that failed while forwarding is at stake is tried again, netmap or not. */
const FILTER_RETRY_MS = 5_000;
const FILTER_RETRY_MAX_MS = 60_000;
/**
 * How often a tunnel that has opened the forwarding gate looks whether it is
 * still open. Something outside this tunnel can shut it -- on 07.12.2026 a
 * `wave login` in a pod's postStart hook ran a tunnel of its own beside the
 * daemon, and its stop shut the gate the daemon had just opened. The daemon
 * took its filter for installed and never opened it again: everything the
 * connector forwarded was dropped, with nothing in the log.
 */
const GATE_CHECK_MS = 30_000;
/**
 * How long stop() waits for a netmap that is still being written before its
 * first try at the gate. Part of {@link STOP_DEADLINE_MS}, not added to it.
 */
export const STOP_WAIT_MS = 10_000;
/**
 * How long after its begin a stop stays at a gate that does not hold, or waits
 * for a netmap that may open it again. What follows at the most is one removal
 * of the peers. `stop_grace_period` of the daemon in deploy/synology and the
 * systemd unit's TimeoutStopSec are worked out from both (see
 * stop-time.test.ts).
 */
export const STOP_DEADLINE_MS = 204_000;
/** Between two tries at the gate; a held xtables lock makes each try wait on its own. */
const STOP_RETRY_MS = 1_000;
/**
 * How long one write of the peers may take before it counts as failed. A
 * WireGuard that does not answer must not keep a gate open that the filter has
 * just opened: after this the gate is shut again (holdBack), whatever the write
 * is still doing.
 */
const PEER_WRITE_MS = 10_000;
/** The first and the longest wait for the forwarding gate before a tunnel is made. */
const HOLD_RETRY_MS = 1_000;
const HOLD_RETRY_MAX_MS = 30_000;

export interface EngineOptions {
  statePath: string;
  /** The server this wave is on. */
  controlUrl: string;
  /**
   * Which enrolment in the state file, by its key, when there may be several
   * at this server -- one per project or customer. Without it, the first
   * enrolment there (or a new one).
   */
  profileKey?: string;
  socketPath?: string;
  wireguardGoPath?: string;
  mtu?: number;
  interfaceName?: string;
  listenPort?: number;
  stunServers?: { ip: string; port: number }[];
  link?: LinkBackend;
  /** Serve the wave's names and route just those to our resolver. */
  dns?: boolean;
  /** Called with the enrolment link, so a UI can show it rather than parse logs. */
  onAuthUrl?: (url: string) => void;
  /** Enrols without a browser, for machines that have none (D11). */
  authKey?: string;
  /**
   * Ends enrolment, including the wait for a control server that is not there
   * yet: that wait has no end of its own. The daemon's `down` and the CLI's
   * Ctrl-C come through here.
   */
  signal?: AbortSignal;
  /** Backoff bounds of that wait; exposed for tests, like the control socket's. */
  minBackoffMs?: number;
  maxBackoffMs?: number;
  /** How often the approval is polled; exposed for tests. */
  pollMs?: number;
  /**
   * Enrolment cannot reach the control server and is waiting to try again; null
   * once it can. The daemon shows it, which keeps the wave "starting" rather
   * than "failed".
   */
  onControlWait?: (wait: ControlWait | null) => void;
  /**
   * Forwarding from the interface cannot be shut yet, so nothing is brought up
   * and the next try is waiting; null once it is shut.
   */
  onForwardingWait?: (reason: string | null) => void;
  /** Passed to the control socket; see ControlSocketOptions (D13). */
  hello?: ControlSocketOptions["hello"];
  onUpdate?: ControlSocketOptions["onUpdate"];
  onControlConnected?: () => void;
  /**
   * WireGuard's own process ended while this tunnel was still meant to run --
   * nothing carries traffic any more, whatever the control connection says.
   * Not called for a stop the tunnel was asked for.
   */
  onTunnelLost?: (message: string, tunnel: Tunnel) => void;
  log?: (message: string) => void;
}

const noop = () => {};

/** Why enrolment is waiting for the control server, and for how long. */
export interface ControlWait {
  reason: string;
  delayMs: number;
  /** Set when the server is there but refused the request's timestamp: the clock is off. */
  cause?: "clock-skew";
}

/**
 * Whether a running resolver still sits where the netmap says it should.
 *
 * A wave can be renumbered -- the server carving it a different block, say --
 * and then the address the resolver is bound to is simply gone from the
 * interface. Only rebinding repairs that; updating its records would leave it
 * listening where nothing arrives.
 */
export const resolverMoved = (
  current: { address: string; port: number } | undefined,
  next: { address: string; port: number },
): boolean => current !== undefined && (current.address !== next.address || current.port !== next.port);

/**
 * Addresses this node might be reachable at. Local interface addresses cover
 * the same-LAN case; the reflexive addresses STUN reports cover the rest.
 */
export function gatherLocalCandidates(listenPort: number, excludeInterface: string): Candidate[] {
  const candidates: Candidate[] = [];
  for (const [name, addresses] of Object.entries(networkInterfaces())) {
    if (name === excludeInterface || name === "lo") continue;
    // Other tunnels would nest wave inside them. On macOS every VPN is a
    // utun, including ours, and other mesh VPNs hand out addresses from the
    // CGNAT range -- publishing one would be a tunnel through a tunnel.
    if (
      name.startsWith("wave") ||
      name.startsWith("tailscale") ||
      name.startsWith("wg") ||
      name.startsWith("utun")
    ) {
      continue;
    }
    for (const address of addresses ?? []) {
      if (address.family !== "IPv4" || address.internal) continue;
      candidates.push({ kind: "local", ip: address.address, port: listenPort });
    }
  }
  return candidates;
}

/** How long a started wireguard-go gets to answer on its UAPI socket. */
const UAPI_READY_MS = 5_000;

/**
 * The same on Windows, where the first start on a machine installs the wintun
 * driver before there is an adapter: on 23.12.2026 that alone took three of the
 * five seconds, the start was given up while the adapter was being created, and
 * the wave stayed down until a second `wave up`. Waiting longer hides nothing:
 * a process that ends is noticed at once, whatever this says.
 */
const UAPI_READY_WINDOWS_MS = 60_000;

/**
 * Asks by connecting rather than by looking for a file: on Windows the UAPI is
 * a named pipe, which never appears in the filesystem, so `existsSync` would
 * wait out the timeout on a tunnel that was ready all along.
 */
async function waitForSocket(path: string, timeoutMs = UAPI_READY_MS): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await uapiReady(path)) return;
    await Bun.sleep(50);
  }
  throw new Error(`WireGuard UAPI socket did not appear at ${path} within ${timeoutMs / 1000}s`);
}

/**
 * wireguard-go creates the name file and writes the name into it as two steps,
 * so a watcher that only asks whether the file exists can read it empty. An
 * empty name is not a cosmetic problem: it becomes the interface we look for,
 * so the UAPI socket never appears, the start fails -- and the process that
 * owns the utun is left running under a name nobody recorded.
 */
export async function readWhenFilled(path: string, timeoutMs = 5000): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(path)) {
      const content = readFileSync(path, "utf8").trim();
      if (content) return content;
    }
    await Bun.sleep(50);
  }
  throw new Error(`${path} did not appear`);
}

/**
 * Darwin has no say in what a tunnel is called: the kernel hands out the next
 * free utun and wireguard-go reports it through WG_TUN_NAME_FILE. So "wave0"
 * is only a label there, and everything that touches the interface has to use
 * the name that comes back.
 */
export const usesDynamicName = (interfaceName: string, platform: NodeJS.Platform): boolean =>
  platform === "darwin" && !interfaceName.startsWith("utun");

/**
 * Where the tunnel's owning process is recorded.
 *
 * Only the platforms whose interface belongs to a process need one: a utun on
 * macOS and a wintun adapter on Windows both vanish with wireguard-go, so
 * `wave down` has nothing to delete and must signal instead. On Linux the
 * interface outlives the process and `ip link del` is the whole story.
 */
export const pidFileFor = (interfaceName: string, platform: NodeJS.Platform): string | null => {
  if (platform === "darwin") return pidFilePath(interfaceName);
  if (platform === "win32") return windowsPidFilePath(interfaceName);
  return null;
};

/**
 * The character device every TUN interface is made through.
 *
 * Checked before wireguard-go is started rather than after it fails, because
 * what it says then is "Failed to create TUN device" and an exit status of 1 --
 * a sentence that names neither the file nor the module. A NAS or a container
 * is where this is missing: the kernel has the driver and nobody loaded it.
 */
export const TUN_DEVICE = "/dev/net/tun";

/**
 * Ways to make the driver appear, tried in order.
 *
 * modprobe is the answer everywhere it exists. Synology has the module and
 * neither modprobe nor a modules.dep naming it, so the file is loaded
 * directly; on any other system that path is simply not there and insmod
 * fails without doing harm.
 */
export const TUN_LOADERS: string[][] = [
  ["modprobe", "tun"],
  ["insmod", "/lib/modules/tun.ko"],
];

/** Runs a command for its exit status alone. */
export type Loader = (command: string[]) => Promise<number>;

const loadQuietly: Loader = async (command) => {
  const found = findTool(command[0] ?? "");
  if (!found) return 127;
  try {
    const proc = Bun.spawn([found, ...command.slice(1)], { stdout: "ignore", stderr: "ignore" });
    return await proc.exited;
  } catch {
    return 127;
  }
};

/**
 * Makes sure a tunnel can be created at all, and says so when it cannot.
 *
 * Loading the driver is the daemon's business rather than the operator's: it
 * already runs as root, and a NAS that needs `insmod` needs it again after
 * every reboot -- a tunnel that comes back by itself is the whole point of a
 * service. Failures here are not reported on their own; what matters is
 * whether the device is there afterwards, and the message says what to do if
 * it is not.
 */
export async function ensureTunDevice(
  platform: NodeJS.Platform = process.platform,
  run: Loader = loadQuietly,
  exists: (path: string) => boolean = existsSync,
): Promise<string | null> {
  if (platform !== "linux" || exists(TUN_DEVICE)) return null;
  for (const loader of TUN_LOADERS) {
    await run(loader);
    if (exists(TUN_DEVICE)) return null;
  }
  return missingTunMessage(platform, exists);
}

/** What to do about a missing {@link TUN_DEVICE}, or null when it is there. */
export function missingTunMessage(
  platform: NodeJS.Platform = process.platform,
  exists: (path: string) => boolean = existsSync,
): string | null {
  if (platform !== "linux" || exists(TUN_DEVICE)) return null;
  return (
    `${TUN_DEVICE} does not exist, so no tunnel interface can be made. ` +
    "Load the driver -- `modprobe tun`, or on a Synology NAS " +
    "`sudo insmod /lib/modules/tun.ko` -- and try again."
  );
}

/**
 * Keeps what a child said, so a failure can quote it.
 *
 * wireguard-go used to inherit both streams: its complaint went to the
 * daemon's journal and the caller was left holding "exited with code 1". The
 * lines are still logged as they arrive -- a tunnel that comes up should look
 * no different -- but now they are also kept, and the last of them go into the
 * error. Only the tail: a long-running tunnel would otherwise grow a log in
 * memory for the sake of a message nobody may ever read.
 */
export function watchOutput(
  stream: ReadableStream<Uint8Array> | null | undefined,
  log: (line: string) => void,
  keep: string[],
  limit = 10,
  problems?: string[],
): Promise<void> {
  if (!stream) return Promise.resolve();
  return (async () => {
    const decoder = new TextDecoder();
    let rest = "";
    const take = (line: string): void => {
      if (!line.trim()) return;
      log(line.trimEnd());
      keep.push(line.trimEnd());
      if (keep.length > limit) keep.shift();
      // The reason is rarely among the last lines: wireguard-go runs at debug
      // level here, and its UAPI chatter pushes an ERROR line out of any tail.
      if (problems && !isDebugLine(line)) {
        problems.push(line.trimEnd());
        if (problems.length > PROBLEM_LINES) problems.shift();
      }
    };
    for await (const chunk of stream) {
      rest += decoder.decode(chunk, { stream: true });
      const lines = rest.split("\n");
      rest = lines.pop() ?? "";
      for (const line of lines) take(line);
    }
    take(rest);
  })().catch(() => {
    // A stream that breaks says nothing more; the exit status still does.
  });
}

/** How many lines that are not debug output an error text keeps. */
const PROBLEM_LINES = 5;

/** wireguard-go's progress chatter, as opposed to what it complains about. */
export const isDebugLine = (line: string): boolean => /^\s*(DEBUG|VERBOSE):/i.test(line);

/**
 * What a child that ended said, for the end of an error text.
 *
 * The lines that are not debug output come first: a tail of 10 lines of
 * "UAPI: Created ... started" says nothing about why the process ended. Where
 * there are none, the text says so instead of passing the chatter off as the
 * reason. Windows reports exit code 1 for a process that was ended from
 * outside (TerminateProcess) as well, which is named because the code alone
 * reads like a crash.
 */
export function describeEnd(
  said: string[],
  problems: string[],
  code: number,
  platform: NodeJS.Platform = process.platform,
): string {
  if (problems.length > 0) return `: ${problems.join("; ")}`;
  const hint =
    platform === "win32" && code === 1
      ? "; Windows also reports 1 for a process that was ended from outside, e.g. by `wave down`, a stop or an update restart"
      : "";
  if (said.length === 0) return ` (it printed nothing${hint})`;
  const last = said.slice(-2).join("; ");
  return ` (no error line in its output${hint}; last output: ${last})`;
}

/** The interface a previous run ended up with, or the name itself on Linux. */
export function resolveInterfaceName(
  interfaceName: string,
  platform: NodeJS.Platform = process.platform,
): string {
  if (!usesDynamicName(interfaceName, platform)) return interfaceName;
  const path = nameFilePath(interfaceName);
  if (!existsSync(path)) return interfaceName;
  return readFileSync(path, "utf8").trim() || interfaceName;
}

export interface WireguardHandle {
  /** The real interface name -- on Darwin a utun, not what was asked for. */
  interfaceName: string;
  socketPath: string;
  /**
   * Settles with the reason once the process we started has ended. Only where
   * we hold the process (macOS, Windows): a wireguard-go that forked away on
   * Linux has no process of ours to watch. Never rejects.
   */
  exited?: Promise<Error>;
}

/** What ensureWireguard needs of a started process; Bun's `Subprocess` fits. */
export interface WireguardProcess {
  pid: number;
  stdout: ReadableStream<Uint8Array> | null | undefined;
  stderr: ReadableStream<Uint8Array> | null | undefined;
  exited: Promise<number>;
  kill(): void;
}

export type SpawnWireguard = (command: string[], options: { env: NodeJS.ProcessEnv }) => WireguardProcess;

const spawnWireguard: SpawnWireguard = (command, options) =>
  Bun.spawn(command, { stdout: "pipe", stderr: "pipe", env: options.env }) as unknown as WireguardProcess;

/** Starts the userspace WireGuard implementation unless it is already running. */
export async function ensureWireguard(options: {
  interfaceName: string;
  socketPath?: string;
  binary: string;
  platform?: NodeJS.Platform;
  /** Injectable so a test can stand in for the process. */
  spawn?: SpawnWireguard;
  /** How long to wait for the UAPI socket; the default depends on the platform. */
  readyTimeoutMs?: number;
  log?: (message: string) => void;
}): Promise<WireguardHandle> {
  const log = options.log ?? noop;
  const platform = options.platform ?? process.platform;
  const dynamic = usesDynamicName(options.interfaceName, platform);
  /**
   * Windows stays in the foreground for the same reason macOS does: the adapter
   * belongs to the process we started, so that process has to be the one we can
   * find again and signal. Only Linux can let wireguard-go fork away.
   */
  const foreground = dynamic || platform === "win32";
  const readyTimeoutMs =
    options.readyTimeoutMs ?? (platform === "win32" ? UAPI_READY_WINDOWS_MS : UAPI_READY_MS);

  const running = resolveInterfaceName(options.interfaceName, platform);
  const runningSocket = options.socketPath ?? defaultSocketPath(running, platform);
  if (await uapiReady(runningSocket)) return { interfaceName: running, socketPath: runningSocket };

  const nameFile = nameFilePath(options.interfaceName);
  if (dynamic) {
    // wireguard-go writes the name file before it creates the socket
    // directory, so on a machine that never ran it there is nowhere to put it.
    mkdirSync(RUN_DIR, { recursive: true, mode: 0o755 });
    // A name file left behind by a crashed run would name a stale interface.
    rmSync(nameFile, { force: true });
  }
  if (platform === "win32") mkdirSync(windowsRunDir(), { recursive: true });

  // Without -f, wireguard-go forks into the background: the process we spawned
  // exits with 0 and the interface belongs to a child we never see. Darwin
  // needs it in the foreground, because "wave down" has to signal that process
  // to make the utun go away. Windows never forks, so the flag is not offered
  // there and passing it would only fail the start.
  // A missing implementation is the most common first-run problem, so say what
  // it is and how to get it rather than reporting an empty PATH lookup.
  if (!options.binary) throw new Error(missingMessage());
  // Before the spawn, not after: without the device wireguard-go fails with a
  // sentence that names neither the file nor how to get it.
  const noTun = await ensureTunDevice(platform);
  if (noTun) throw new Error(noTun);

  const argument = dynamic ? "utun" : options.interfaceName;
  log(`starting ${options.binary} ${argument}`);
  const proc = (options.spawn ?? spawnWireguard)(
    dynamic ? [options.binary, "-f", argument] : [options.binary, argument],
    { env: dynamic ? { ...process.env, WG_TUN_NAME_FILE: nameFile } : process.env },
  );

  // Piped rather than inherited, so a failure can say what it said. The
  // reading never stops on its own where wireguard-go forks and the child
  // keeps the pipe -- which is why nothing waits on these two except the
  // paths that are about to throw.
  const said: string[] = [];
  const problems: string[] = [];
  const spoke = Promise.all([
    watchOutput(proc.stdout, log, said, 10, problems),
    watchOutput(proc.stderr, log, said, 10, problems),
  ]);
  /**
   * What it said, once it has finished saying it.
   *
   * Bounded, because the streams only close when every holder of them is gone:
   * on Linux wireguard-go forks, and a child that outlives a failed parent
   * would keep this waiting forever for a message that is already complete.
   */
  const complaint = async (code: number): Promise<string> => {
    await Promise.race([spoke, Bun.sleep(500)]);
    return describeEnd(said, problems, code, platform);
  };

  // Without -f the process we spawned exits with 0 once its child owns the
  // interface, so waiting for it to die would report a healthy start as a
  // failure. Only the foreground case can treat an exit as one.
  if (!foreground) {
    const exited = await Promise.race([
      proc.exited,
      waitForSocket(runningSocket, readyTimeoutMs).then(() => null),
    ]);
    if (exited !== null && exited !== 0) {
      throw new Error(`${options.binary} exited with code ${exited}${await complaint(exited)}`);
    }
    await waitForSocket(runningSocket, readyTimeoutMs);
    return { interfaceName: options.interfaceName, socketPath: runningSocket };
  }

  // Set before we end the process ourselves, so that its exit code is not
  // read as a crash: on Windows ending it from here is exit code 1.
  let endedByUs = false;
  let ready = false;
  const died = proc.exited.then(async (code): Promise<never> => {
    if (endedByUs) throw new Error(`${options.binary} was ended by this client (exit code ${code})`);
    const output = await complaint(code);
    throw new Error(
      code === 0
        ? `${options.binary} exited ${ready ? "after" : "before"} the interface was ready${output}`
        : `${options.binary} exited with code ${code}${ready ? " after the tunnel was up" : ""}${output}`,
    );
  });
  // Once the tunnel is up nothing waits on this any more, and an unobserved
  // rejection would take the client down with the WireGuard process. It is
  // handed on instead (`exited`): a tunnel whose process is gone is not up.
  // The tunnel says what it means, since only it knows whether it was stopped.
  const lost = died.catch((err: Error) => err);

  try {
    // Only macOS has to be told what its interface ended up being called; on
    // Windows wintun takes the name we asked for.
    const interfaceName = dynamic
      ? await Promise.race([readWhenFilled(nameFile), died])
      : options.interfaceName;
    // wave down has no other way to find the process that owns the interface.
    const pidFile = pidFileFor(interfaceName, platform);
    if (pidFile) writeFileSync(pidFile, `${proc.pid}\n`);

    const socketPath = options.socketPath ?? defaultSocketPath(interfaceName, platform);
    await Promise.race([waitForSocket(socketPath, readyTimeoutMs), died]);
    ready = true;
    return { interfaceName, socketPath, exited: lost };
  } catch (error) {
    // The interface lives exactly as long as the process holding it, and until
    // we get here nothing else knows this one exists. Letting it run would
    // leave an interface behind that no `wave down` can find, every failed
    // attempt adding another.
    endedByUs = true;
    proc.kill();
    throw error;
  }
}

export interface TunnelSnapshot {
  /** Last successful local WireGuard read; null means it has not answered yet. */
  wireguardUpdatedAt?: number | null;
  /** Which enrolment this tunnel belongs to -- the server is the identity. */
  controlUrl: string;
  interfaceName: string;
  /** Everything on the interface: this node, plus one per service it serves. */
  addresses: string[];
  /** This node itself -- the part of `addresses` that is not a service. */
  self?: {
    hostname: string;
    dnsName: string;
    ipv4: string;
    ipv6: string;
    /** Set when this device is the one fronting names -- a connector (D11). */
    services: Array<{ name: string; dnsName: string; ipv4: string; url: string }>;
    /** The member this device belongs to, from the netmap (filedrop, #230). */
    userId?: string;
  };
  dnsSuffix?: string;
  /**
   * Names put into the open network (D12): all of them on the pier node; one's
   * own and those of reachable peers elsewhere, which the resolver answers.
   */
  piers: Array<{ name: string; dnsName: string; ipv4: string; port: number }>;
  /** The pier zone while the wave has a pier, and whether this node is it. */
  pier?: { zone: string; self: boolean };
  relay?: { url: string; connected: boolean };
  /** The control connection: up or not, and since when (a new value is a reconnect). */
  control?: { connected: boolean; since: number | null };
  /**
   * The forwarding gate of this interface, where the platform has one (Linux):
   * open once the policy holds. Absent where there is no gate to speak of.
   */
  forwarding?: "open" | "shut";
  peers: Array<{
    hostname: string;
    dnsName: string;
    ipv4: string;
    ipv6: string;
    /** "relay", an address, or undefined while no path is confirmed. */
    via?: string;
    rttMs?: number;
    lastHandshakeSecondsAgo?: number;
    /**
     * Which key exchange the tunnel to this peer uses (D17): "hybrid" adds
     * ML-KEM-768 to X25519. Only said once there was a handshake -- before
     * that nothing was exchanged at all.
     */
    handshake?: "hybrid" | "classic";
    /** What this peer answers for besides itself -- a connector's names (D11). */
    services: Array<{ name: string; dnsName: string; ipv4: string; url: string }>;
    /** The member the peer's device belongs to, from the netmap (filedrop, #230). */
    userId?: string;
    /** What the control server says about the peer being connected. */
    online?: boolean;
  }>;
}

/**
 * What the wave's resolver answers on this device.
 *
 * Services sit in the same zone as the devices and answer the same way (D11).
 * Nothing else on this side knows they exist: their addresses come in the
 * connector's allowedIps, so the routes are already there, and being inside
 * the wave's own block puts their PTRs in the same reverse zones as everything
 * else.
 *
 * Names put out through the pier (D12) too, with the owner's wave address: the
 * public record points at the pier, but from inside the wave the direct way is
 * the shorter one, and the certificate on the device is for the name either
 * way. The pier zone sits under the wave's suffix, so the queries come here.
 */
export const resolverRecords = (netmap: Netmap): ResolverConfig["records"] => waveRecords(netmap);

/**
 * The port filter this node installs: the netmap's own, plus the one TCP port
 * filedrop (#230) uses, for exactly the sources a rule already lets reach this
 * node -- so "the target is reachable by the ACL" is all it takes to send a
 * file, and the policy needs neither a port nor a permission for it. `null`
 * stays `null`: no policy is no filter.
 */
export const filterOf = (netmap: Netmap) =>
  withFiledropRules(netmap.packetFilter, { ipv4: netmap.self.ipv4, ipv6: netmap.self.ipv6 });

/**
 * The names one node answers for.
 *
 * A netmap lists the services of the whole wave and names the node fronting
 * each one; every view wants them the other way round, under their machine.
 */
const servicesOf = (netmap: Netmap, nodeId: string) =>
  (netmap.services ?? [])
    .filter((service) => service.viaNodeId === nodeId)
    .map((service) => ({
      name: service.name,
      dnsName: service.dnsName,
      ipv4: service.ipv4,
      // The server writes the address out; a control server from before it
      // did leaves the field empty, and https on the name is the same answer
      // it would give today. The one place on this side that builds one.
      url: service.url ?? `https://${service.dnsName}`,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

export interface ApplyResult {
  version: number;
  peers: number;
  peersUpserted: number;
  peersRemoved: number;
  addressesAdded: string[];
  routesAdded: string[];
  routesRemoved: string[];
}

/**
 * Which tunnel the gate of an interface belongs to: the last one made for that
 * name. `down` and `up` make a new tunnel for the same interface while the old
 * one may still be finishing -- a netmap it was writing when it was stopped --
 * and whatever the old one does to the gate then is not its to do any more:
 * shutting it would close the new tunnel, which has opened it with its own
 * policy and does not know. Only for as long as that newer one runs: once it is
 * stopped too, shutting the gate harms nobody and may be all that is left to do.
 */
const gateOwners = new Map<string, Tunnel>();

/**
 * The running tunnel, other than `than`, that has taken the interface `linkName`.
 * What takes the interface away -- `link.remove` -- is not the business of a
 * tunnel that is gone while one is there: it would remove the new one's device.
 */
export function newerTunnel(linkName: string, than?: Tunnel): Tunnel | undefined {
  const owner = gateOwners.get(linkName);
  return owner && owner !== than && owner.isRunning() ? owner : undefined;
}

/** A write of the device that writes nothing. */
const NO_UPDATE = (): SetDeviceRequest => ({ upsert: [], remove: [] });

/** Rejects after `ms`; `work` is left to finish or hang, its outcome is dropped. */
function within<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} took longer than ${ms} ms`)), ms);
  });
  work.catch(() => {});
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/**
 * A running tunnel: userspace WireGuard, the magic socket in front of it, and
 * the control connection that keeps both in sync.
 */
export class Tunnel {
  private wireguardUpdatedAt: number | null = null;
  private handshakes = new Map<string, number>();
  /** Peers WireGuard holds with `hybrid=true` (D17), from the same read. */
  private hybridPeers = new Set<string>();
  private stunTimer?: ReturnType<typeof setInterval>;
  private published = "";
  /** What the last policy line said; starts as "no policy", which is not news. */
  private filterSaid = NO_POLICY;
  /** The filter rules last installed, so an unchanged netmap costs no `nft`. */
  private filterApplied?: string;
  private netmap?: Netmap;
  private localListeners?: LocalServiceListeners;
  private pendingHints = new Map<string, Candidate[]>();
  private rebindTimer?: ReturnType<typeof setInterval>;
  private rebinds = 0;
  private relay?: { url: string; client: RelayClient };
  private dns?: DnsServer;
  /** What the link was last told, so a change is seen and exactly that is taken back. */
  private dnsApplied?: DnsSettings;
  private dnsFingerprint = "";
  /** The filter and the peers are written one netmap at a time, in order. */
  private configuring: Promise<unknown> = Promise.resolve();
  private filterRetry?: ReturnType<typeof setTimeout>;
  private filterRetryDelay: number;
  private stopped = false;
  private stopping?: Promise<void>;
  /**
   * What a netmap leaves on the link -- addresses, routes, DNS, the local
   * services -- is not all in: its device write failed, or the link was being
   * set up when it did. The retry of the device writes it too.
   */
  private owed = false;
  /** What the last removal of all peers failed with, so a retry does not repeat it. */
  private removalSaid?: string;
  /**
   * The gate was shut by {@link holdBack} and the peers have not been written
   * since. While it is, the peers go in first and the filter -- which opens the
   * gate -- after them: a gate that opened before could stay open for as long as
   * the write takes, with peers behind it that the policy does not cover.
   */
  private gateShut = false;
  /**
   * This tunnel's filter has opened the gate, and nothing of this tunnel has
   * shut it since. Only then is "the filter is installed" also "forwarding is
   * open" -- and only then is it worth asking whether someone else shut it.
   */
  private gateOpen = false;
  /** What was last said about the gate, so it is said once per change. */
  private gateSaid?: string;
  private gateWatch?: ReturnType<typeof setInterval>;

  constructor(
    readonly state: Profile,
    private readonly wg: WgControl,
    private readonly magic: MagicSock,
    private readonly wireguardPort: number,
    private readonly mtu: number,
    private readonly log: (message: string) => void,
    private readonly configuredStun: { ip: string; port: number }[] = [],
    private readonly control?: ControlSocket,
    /** The interface as the kernel knows it; on Darwin a utun, not state.interfaceName. */
    readonly linkName: string = state.interfaceName,
    private readonly link: LinkBackend = platformLink(),
    private readonly dnsEnabled: boolean = true,
    private readonly filterRetryMs: number = FILTER_RETRY_MS,
    private readonly stopWaitMs: number = STOP_WAIT_MS,
    private readonly peerWriteMs: number = PEER_WRITE_MS,
    private readonly stopDeadlineMs: number = STOP_DEADLINE_MS,
    private readonly stopRetryMs: number = STOP_RETRY_MS,
    private readonly gateCheckMs: number = GATE_CHECK_MS,
  ) {
    this.filterRetryDelay = filterRetryMs;
    gateOwners.set(linkName, this);
  }

  /** The running tunnel that has taken this one's interface since, if any. */
  private successor(): Tunnel | undefined {
    return newerTunnel(this.linkName, this);
  }

  /** False once {@link stop} has been asked for. */
  isRunning(): boolean {
    return !this.stopped;
  }

  /** Why WireGuard's process is gone while this tunnel was meant to run, if it is. */
  private lost?: string;

  lostReason(): string | undefined {
    return this.lost;
  }

  /**
   * Watches the process that owns the interface. When it ends without this
   * tunnel having been stopped, the tunnel is dead -- no peer, no route, no
   * name works -- and must not go on reporting "connected" on the strength of
   * a control connection that is still up.
   */
  watchWireguard(exited: Promise<Error>, onLost?: (message: string, tunnel: Tunnel) => void): void {
    void exited.then((error) => {
      if (this.stopped) {
        this.log(`WireGuard process of ${this.linkName} ended after the tunnel was stopped`);
        return;
      }
      this.lost = error.message;
      this.log(`tunnel ${this.linkName} is down: ${error.message}`);
      onLost?.(error.message, this);
    });
  }

  /** Whether the gate of this tunnel's interface is still this tunnel's to touch. */
  private ownsGate(): boolean {
    return !this.successor();
  }

  currentNetmap(): Netmap | undefined {
    return this.netmap;
  }

  localServiceStatus(): LocalServiceState[] {
    return this.localListeners?.states ?? [];
  }

  async updateLocalServices(mappings: LocalServiceMapping[]): Promise<void> {
    this.state.localServices = mappings.map((mapping) => ({ ...mapping }));
    if (this.stopped || !this.netmap || (!mappings.length && !this.localListeners)) return;
    this.localListeners ??= new LocalServiceListeners(this.log);
    await this.localListeners.reconcile(mappings, this.netmap);
  }

  status() {
    return this.magic.status();
  }

  /**
   * Brings WireGuard, addresses and routes in line with the netmap. Every peer
   * gets a loopback endpoint, so a change of path never touches WireGuard.
   */
  async apply(signed: Netmap): Promise<ApplyResult> {
    // Before anything reads it: peers, routes and the filter all come from here.
    const { netmap, refused } = confineNetmap(signed);
    if (refused.length > 0) {
      this.log(`netmap v${netmap.version}: refused ${refused.join(", ")} — not a wave address`);
    }
    const result: ApplyResult = {
      version: netmap.version,
      peers: 0,
      peersUpserted: 0,
      peersRemoved: 0,
      addressesAdded: [],
      routesAdded: [],
      routesRemoved: [],
    };
    // First, a stop included: the listeners serve until the gate is shut, and
    // what a netmap takes away from them has to take effect until then.
    this.localListeners?.policy(netmap);
    // Here and between the steps: a stopped tunnel sets nothing up any more.
    // The interface may be a newer tunnel's by then.
    if (this.stopped) return result;
    this.netmap = netmap;
    this.syncRelay(netmap);
    try {
      await this.magic.setPeers(
        netmap.peers.map((peer) => ({
          nodeKey: peer.nodeKey,
          discoKey: peer.discoKey,
          candidates: peer.candidates.map((candidate) => ({ ip: candidate.ip, port: candidate.port })),
        })),
      );
    } catch (error) {
      this.owed = true;
      await this.holdForUnapplied(netmap);
      throw error;
    }

    // Punching comes before the WireGuard and routing work: every millisecond
    // spent here widens the gap between the two sides starting to punch, and
    // that gap has to stay below the round-trip time to the peer.
    if (netmap.self.candidates.length > 0) this.magic.enableProbing();
    for (const [nodeId, candidates] of [...this.pendingHints]) this.punch(nodeId, candidates);

    let written: { update: SetDeviceRequest; peers: number; removed: number };
    try {
      written = await this.inTurn(() => this.configureDevice());
    } catch (error) {
      // Nothing of the link was done: the retry of the device does it.
      this.owed = true;
      throw error;
    }
    const { update, peers, removed } = written;
    result.peers = peers;
    result.peersUpserted = update.upsert.length;
    result.peersRemoved = removed + update.remove.length;

    try {
      await this.syncLink(netmap, result);
      this.owed = false;
    } catch (error) {
      this.owed = true;
      throw error;
    }

    return result;
  }

  /**
   * Interface, addresses, routes, DNS, then the local services: each step only
   * while the tunnel runs, and after the addresses exist -- the resolver binds
   * to one of them. `force` has DNS handed to the link again even where the
   * names did not change: something else may have set it in the meantime.
   */
  private async syncLink(netmap: Netmap, result?: ApplyResult, force = false): Promise<void> {
    if (this.stopped) return;
    try {
      await this.link.setUp(this.linkName, this.mtu);
      if (this.stopped) return;
      const addresses = await this.link.syncAddresses(this.linkName, desiredAddresses(netmap));
      if (result) result.addressesAdded = addresses.added;
      if (this.stopped) return;
      const routes = await this.link.syncRoutes(this.linkName, desiredRoutes(netmap));
      if (result) {
        result.routesAdded = routes.added;
        result.routesRemoved = routes.removed;
      }
      if (!this.stopped) {
        if (force) this.dnsFingerprint = "";
        await this.syncDns(netmap);
      }
      await this.updateLocalServices(this.state.localServices);
    } finally {
      // A call of this tunnel that was still under way when a newer one took
      // the interface may be the last to change addresses, routes or DNS: the
      // newer one puts its own back at once.
      this.successor()?.writeOver();
    }
  }

  /**
   * A netmap that failed before its filter was reached: if it changes the
   * policy, the old one must not go on deciding what is forwarded. Where
   * forwarding cannot be shut, the peers go, as in {@link configureDevice}.
   * Never throws: the caller has the error worth reporting.
   */
  private async holdForUnapplied(netmap: Netmap): Promise<void> {
    await this.inTurn(async () => {
      if (JSON.stringify(filterOf(netmap)) === this.filterApplied) return;
      await this.holdBack("the new policy was not applied", "the new policy is not in");
    });
  }

  /**
   * What the netmap asks for is not all in place: shuts the gate and has the
   * whole of it written again, the filter included. Where forwarding cannot be
   * shut, the peers go. Called in turn only; never throws.
   */
  private async holdBack(shut: string, unshut: string): Promise<void> {
    this.filterApplied = undefined;
    this.forgetGate();
    // A stopped tunnel whose interface a newer one has taken over: its late
    // failure is no reason to shut the gate of the one that runs.
    if (!this.ownsGate()) {
      this.log(`not shutting forwarding from ${this.linkName}: a newer tunnel owns it`);
      return;
    }
    const problem = await this.link.holdForwarding?.(this.linkName);
    // One may have taken the interface while the gate was being shut.
    const next = this.successor();
    if (next) {
      next.writeOver();
      return;
    }
    // Before the peers: whatever happens to them, it is tried again.
    this.retryFilter(true);
    if (!problem) {
      this.gateShut = Boolean(this.link.holdForwarding);
      // Without a gate on this platform there is nothing to claim about it.
      const held = this.link.holdForwarding
        ? `nothing is forwarded from ${this.linkName} until it is`
        : "trying again";
      this.log(`${shut}; ${held}`);
      return;
    }
    // `gateShut` stays as it was: a hold that fails opens nothing, so a gate
    // shut before is shut still. Where that is not so, the caller has said so.
    this.log(
      `forwarding from ${this.linkName} could not be shut (${problem}) and ${unshut}; removing all peers`,
    );
    await this.removePeers();
  }

  /**
   * The one gate left where forwarding cannot be shut. Not on a device that is a
   * newer tunnel's by now. Never throws.
   */
  private async removePeers(): Promise<void> {
    try {
      const current = await this.wg.getDevice();
      if (!this.ownsGate()) return;
      if (current.peers.length > 0) {
        await this.wg.setDevice({ upsert: [], remove: current.peers.map((peer) => peer.publicKey) });
      }
      this.removalSaid = undefined;
    } catch (error) {
      const said = `the peers could not be removed: ${error instanceof Error ? error.message : String(error)}`;
      if (said !== this.removalSaid) this.log(said);
      this.removalSaid = said;
    } finally {
      this.successor()?.writeOver();
    }
  }

  /**
   * An earlier tunnel of this interface has written to it, or shut its gate,
   * while this one was already there. What is remembered as installed may not be
   * any more, so the newest netmap is written again.
   */
  private writeOver(): void {
    this.writeAgain(async () => {
      if (!this.netmap) {
        // Nothing of this tunnel is in yet: nothing may be forwarded.
        this.forgetGate();
        const problem = await this.link.holdForwarding?.(this.linkName);
        if (problem) this.log(`forwarding from ${this.linkName} could not be shut: ${problem}`);
        return;
      }
      // Dropped in the same turn as the writing, so that a write under way now
      // cannot call the filter installed again afterwards.
      this.filterApplied = undefined;
      // A gate that is meant to be shut may just have been opened, so it counts
      // as shut again only once this hold has gone through.
      if (this.gateShut) {
        this.gateShut = false;
        await this.holdBack("an earlier tunnel wrote to the interface", "the netmap is not in");
      }
      await this.configureDevice();
      // And the link: a call of the earlier tunnel that was still under way may
      // have set addresses, routes or DNS of its own netmap. Not left for the
      // next netmap, which may be hours away.
      const newest = this.netmap;
      if (newest && !this.stopped) {
        this.owed = true;
        await this.syncLink(newest, undefined, true);
        this.owed = false;
      }
    });
  }

  /** What a retry writes: the device, and the link where {@link owed} says it is not in. */
  private async retryWrite(): Promise<void> {
    await this.configureDevice();
    const netmap = this.netmap;
    if (this.owed && netmap && !this.stopped) {
      await this.syncLink(netmap);
      this.owed = false;
    }
  }

  /** Writes in turn, outside a netmap's arrival; a failure is tried again. */
  private writeAgain(work: () => Promise<unknown>): void {
    if (this.stopped) return;
    void this.inTurn(async () => {
      if (!this.stopped) await work();
    }).catch((error) => {
      this.log(`policy retry failed: ${error instanceof Error ? error.message : String(error)}`);
      // A failed write of the peers has asked for the next one already.
      if (!this.filterRetry) this.retryFilter(true);
    });
  }

  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const next = this.configuring.then(work);
    this.configuring = next.catch(() => {});
    return next;
  }

  /**
   * What the netmap takes away, then the filter, then the peers. The filter
   * opens the gate, so what WireGuard may no longer hold goes first; a new peer
   * comes after it -- before WireGuard learns one, so there is no moment in
   * which it can send and the ports it may use are not yet in place. Always the
   * newest netmap: one that waited for its turn must not put an older policy
   * back.
   *
   * After a failed write the order is the other way round (see
   * {@link gateShut}): with the gate shut the peers cannot forward anything,
   * and the filter opens it only once they are in. A write that fails or hangs
   * again leaves the gate shut.
   *
   * Where the filter failed *and* forwarding could not be shut, WireGuard gets
   * no peer at all: that is the one gate left.
   */
  private async configureDevice() {
    // A netmap or a retry that arrives while the tunnel is being stopped must
    // not open the gate that stop() has just shut. Asked again after every
    // wait: from then on only what the netmap takes away is written.
    const nothing = { update: NO_UPDATE(), peers: 0, removed: 0 };
    if (this.stopped) return nothing;
    const netmap = this.netmap as Netmap;
    const peersFirst = this.gateShut;
    let update: SetDeviceRequest | undefined;
    let removed = 0;
    if (peersFirst) update = await this.writePeers(netmap);
    else {
      try {
        removed = (await this.writePeers(netmap, true)).remove.length;
      } catch (error) {
        // The port filter still follows the netmap, and never opens anything:
        // what is to be taken away is still on the device. A gate that could not
        // be shut may hold all the same -- the one shut before this tunnel was
        // made, or that of the other IP family.
        if (!this.stopped) await this.syncFilter(netmap, true);
        // The retry writes it again, and that is what opens the gate.
        this.filterApplied = undefined;
        throw error;
      }
    }
    if (this.stopped) return nothing;
    const result = await this.syncFilter(netmap);
    if (this.stopped) return nothing;
    let allowed = netmap;
    if (result?.forwarding === "open") {
      if (peersFirst) {
        // The peers are in, the policy is not, and the gate cannot be shut again.
        this.gateShut = false;
        await this.holdBack("the policy was not applied", "the policy is not in");
        return { update: update as SetDeviceRequest, peers: 0, removed };
      }
      allowed = { ...netmap, peers: [] };
      this.log("no peers are configured: forwarding from the tunnel cannot be shut and the policy is not in");
    }
    if (!peersFirst) update = await this.writePeers(allowed);
    // Shut still, and peers in: the next try starts with the peers, too.
    this.gateShut = result?.forwarding === "held";
    this.retryFilter(Boolean(result?.forwarding));
    return { update: update as SetDeviceRequest, peers: allowed.peers.length, removed };
  }

  /**
   * Writes the peers the netmap asks for, or with `takeawayOnly` just what it
   * takes away. A stopped tunnel only ever takes away, and writes nothing once a
   * newer one has the interface. Any failure -- a write that hangs included,
   * after {@link peerWriteMs} -- shuts the gate again: the filter may just have
   * opened it, and WireGuard still holds whatever peers it had before, ones this
   * netmap takes away included. Then throws.
   */
  private async writePeers(netmap: Netmap, takeawayOnly = false): Promise<SetDeviceRequest> {
    // Set once `within` has given up: the call it leaves behind goes on, and
    // must not write what it planned from a netmap that is out of date by then.
    let abandoned = false;
    try {
      return await within(
        (async () => {
          const current = await this.wg.getDevice();
          if (abandoned) return NO_UPDATE();
          if (this.stopped && !this.ownsGate()) return NO_UPDATE();
          const update =
            takeawayOnly || this.stopped
              ? (planTakeaway(current, netmap) ?? NO_UPDATE())
              : planDeviceUpdate(
                  current,
                  netmap,
                  { privateKey: this.state.nodeKey.privateKey, listenPort: this.wireguardPort },
                  (peer) => {
                    const endpoint = this.magic.endpointForWireguard(peer.nodeKey);
                    return endpoint ? formatEndpoint(endpoint) : undefined;
                  },
                  this.wg.hybridCapable,
                );
          if (takeawayOnly && update.upsert.length === 0 && update.remove.length === 0) return update;
          // The server alone decides which pairs are hybrid, and a server that
          // takes it back does so silently: the tunnel goes on, classical, and
          // the label disappears. Say it once where somebody will look -- this
          // is also what a control server that wants to read the traffic later
          // would do.
          for (const peer of update.upsert) {
            const before = current.peers.find((held) => held.publicKey === peer.publicKey);
            if (before?.hybrid && peer.hybrid === false) {
              const name =
                netmap.peers.find((known) => known.nodeKey === peer.publicKey)?.hostname ?? peer.publicKey;
              this.log(
                `${name}: the control server took the post-quantum handshake back; the tunnel is classical now`,
              );
            }
          }
          try {
            await this.wg.setDevice(update);
          } finally {
            this.successor()?.writeOver();
            // It may have arrived after a later write of this tunnel, with or
            // without a newer tunnel behind it: what it set is written over.
            if (abandoned) this.writeOver();
          }
          return update;
        })(),
        this.peerWriteMs,
        "writing the peers",
      );
    } catch (error) {
      abandoned = true;
      await this.holdBack("the peers were not written", "the peers are not written");
      throw error;
    }
  }

  /** The next netmap may be hours away; a filter that holds something up does not wait for it. */
  private retryFilter(needed: boolean): void {
    if (this.filterRetry) clearTimeout(this.filterRetry);
    this.filterRetry = undefined;
    if (!needed || this.stopped) {
      this.filterRetryDelay = this.filterRetryMs;
      return;
    }
    this.filterRetry = setTimeout(() => {
      this.filterRetry = undefined;
      this.writeAgain(() => this.retryWrite());
    }, this.filterRetryDelay);
    this.filterRetryDelay = Math.min(this.filterRetryDelay * 2, FILTER_RETRY_MAX_MS);
  }

  /** Said once per change; the hold of {@link holdBack} says its own line. */
  private sayGate(said: string): void {
    if (said === this.gateSaid) return;
    this.gateSaid = said;
    this.log(said);
  }

  /** The gate is being shut by this tunnel, or may be: it is not open any more. */
  private forgetGate(): void {
    this.gateOpen = false;
    this.gateSaid = undefined;
  }

  /**
   * Whether the gate this tunnel opened has been shut by someone else since --
   * another process with a tunnel for this interface, or a hand. Asked only
   * where the filter would otherwise be taken for done, and never throws: a
   * question without an answer changes nothing.
   */
  private async gateShutBehind(keepShut: boolean): Promise<boolean> {
    if (keepShut || this.stopped || !this.gateOpen || !this.link.forwardingHeld) return false;
    const held = await this.link.forwardingHeld(this.linkName).catch(() => null);
    if (held !== true || this.stopped || !this.gateOpen) return false;
    this.log(
      `forwarding from ${this.linkName} was shut, though this tunnel's policy holds ` +
        "(another process, or by hand); opening it again",
    );
    this.forgetGate();
    this.filterApplied = undefined;
    return true;
  }

  /**
   * Looks now and then whether the gate is still open: a netmap may be hours
   * away, and until it comes nothing is forwarded. Started once the gate is
   * open, ended by {@link stop}.
   */
  private watchGate(): void {
    if (this.gateWatch || !this.link.forwardingHeld || this.gateCheckMs <= 0) return;
    this.gateWatch = setInterval(() => {
      if (this.stopped || !this.gateOpen || !this.netmap) return;
      this.writeAgain(async () => {
        if (!this.netmap || !this.ownsGate()) return;
        // Found shut, the whole netmap is written again: the filter, which
        // opens the gate, and the peers behind it, in the usual order.
        if (await this.gateShutBehind(false)) await this.configureDevice();
      });
    }, this.gateCheckMs);
    (this.gateWatch as { unref?: () => void }).unref?.();
  }

  /**
   * The port half of the wave's policy (M7). Said once per change, because the
   * one thing worse than a filter that could not be installed is one that
   * silently was not: who may reach this device is still limited by the
   * netmap, but which ports and which direction is then not.
   */
  private async syncFilter(netmap: Netmap, keepShut = false): Promise<FilterResult | null> {
    const rules = filterOf(netmap);
    const wanted = JSON.stringify(rules);
    if (wanted === this.filterApplied && !(await this.gateShutBehind(keepShut))) return null;
    let result: FilterResult;
    try {
      // Asked again by the link right before it opens: a tunnel that is being
      // stopped by then opens nothing any more.
      result = await this.link.syncFilter(this.linkName, rules, { keepShut, mayOpen: () => !this.stopped });
    } finally {
      this.successor()?.writeOver();
    }
    // Remembered only once it holds: a filter that failed is tried again with
    // the next netmap rather than taken for done. Forgotten on a failure --
    // going back to the last good policy has to be applied again, because the
    // failure shut the forwarding gate.
    //
    // And remembered only where it also opened the gate: rules that were written
    // with the gate kept shut are not "done" -- the next call has to open it,
    // whether the rules changed in between or not.
    const opened = result.enforced && !keepShut && !this.stopped;
    const gate = Boolean(this.link.holdForwarding);
    this.filterApplied = result.enforced && (opened || !gate) ? wanted : undefined;
    if (gate) {
      if (opened) {
        this.gateOpen = true;
        this.sayGate(
          `forwarding from ${this.linkName} is open: ${rules === null ? "no policy" : `policy of ${rules.length} rule(s) holds`}`,
        );
        this.watchGate();
      } else {
        this.gateOpen = false;
        this.sayGate(
          `forwarding from ${this.linkName} stays shut: ${
            this.stopped
              ? "the tunnel is being stopped"
              : result.enforced
                ? "the netmap is not in as a whole yet"
                : `the policy is not in (${result.reason ?? "unknown"})`
          }`,
        );
      }
    }
    const held =
      result.forwarding === "held" ? "; what cannot be filtered is not forwarded from the tunnel" : "";
    // Written without opening the gate: the netmap is not in as a whole, so the
    // policy is not called enforced. Without a gate there is nothing to leave.
    const waiting = (keepShut || this.stopped) && result.enforced && Boolean(this.link.holdForwarding);
    const why = this.stopped
      ? "the tunnel is being stopped"
      : this.gateShut
        ? "forwarding from the tunnel is not opened until the peers are written"
        : "forwarding from the tunnel could not be shut and may be open, although the peers are not written";
    const said =
      rules === null
        ? result.forwarding
          ? `the filter could not be cleared (${result.reason})${held}`
          : NO_POLICY
        : waiting
          ? `policy written: ${rules.length} rule(s); ${why}`
          : result.enforced
            ? `policy enforced: ${rules.length} rule(s) let traffic in`
            : `policy NOT enforced here (${result.reason}); peers are limited by the netmap, ports are not${held}`;
    if (said !== this.filterSaid) {
      this.log(said);
      // Only under a policy: without one there is nothing to enforce, and the
      // server shows nothing either way. One that waits is reported once open.
      if (rules !== null && !waiting) {
        this.control?.reportFilter(
          result.enforced ? { enforced: true } : { enforced: false, reason: result.reason },
        );
      }
    }
    this.filterSaid = said;
    return result;
  }

  /**
   * Connects to the relay the netmap names, so peers that no direct path
   * reaches are still usable. The relay is just another path: it loses to a
   * direct one on round-trip time as soon as punching succeeds.
   */
  private syncRelay(netmap: Netmap): void {
    const relay = netmap.relays[0];
    const stun = netmap.relays.flatMap((entry) => (entry.stun ? [entry.stun] : []));
    if (stun.length > 0 || this.configuredStun.length > 0) {
      this.magic.setStunServers([...this.configuredStun, ...stun]);
    }

    if (!relay) {
      if (this.relay) {
        this.relay.client.close();
        this.relay = undefined;
        this.magic.setRelay(undefined);
      }
      return;
    }
    if (this.relay?.url === relay.url) return;

    this.relay?.client.close();
    const client = new RelayClient({
      url: relay.url.replace(/^http/, "ws"),
      discoPublicKey: this.state.discoKey.publicKey,
      discoPrivateKey: this.state.discoKey.privateKey,
      onPacket: (sender, payload) => this.magic.onRelayPacket(sender, payload),
      log: this.log,
    });
    client.connect();
    this.relay = { url: relay.url, client };
    this.magic.setRelay(client);
    this.log(`relay ${relay.id} at ${relay.url}`);
  }

  /**
   * Serves the wave's names and asks the system to send only those here.
   *
   * Deliberately narrow: the resolver listens on this node's own tunnel
   * address, and the operating system is told to route just the wave's names
   * and any delegated suffixes to it. Every other name on the machine keeps
   * resolving exactly as it did before wave was installed.
   *
   * What counts as the wave's names depends on the zone: a reserved one
   * (`.internal`) is routed whole, a domain the user owns only name by name --
   * its apex and `www` are not ours. See {@link planDns}.
   */
  private async syncDns(netmap: Netmap): Promise<void> {
    if (!this.dnsEnabled) return;

    // The wave's own addresses decide which reverse zones are ours; every node
    // in it shares them.
    const reverse = reverseZonesFor(netmap.self.addresses);
    const config: ResolverConfig = {
      zone: netmap.dns.suffix,
      records: resolverRecords(netmap),
      // Under a domain the user owns, a name the wave does not know is not ours
      // to call nonexistent.
      authoritative: isReservedZone(netmap.dns.suffix),
      routes: netmap.dns.routes,
      reverse,
    };

    // Where a resolver may listen is the backend's to know: one wave per tunnel
    // address on Linux, one port per wave on macOS.
    const endpoint = this.link.resolverEndpoint(netmap.self.ipv4, interfaceIndex(this.state.interfaceName));

    const running = this.dns;
    if (running && resolverMoved(running, endpoint)) {
      this.log(
        `resolver moves from ${running.address}:${running.port} to ${endpoint.address}:${endpoint.port}`,
      );
      running.close();
      this.dns = undefined;
      // Take back what points at the old address -- on macOS the files carry the
      // port -- and force the link to be told again; the names did not change,
      // but where to send them did.
      if (this.dnsApplied) await this.link.revertDns(this.linkName, this.dnsApplied).catch(() => {});
      this.dnsApplied = undefined;
      this.dnsFingerprint = "";
    }

    if (!this.dns) {
      try {
        this.dns = await startDnsServer({
          address: endpoint.address,
          port: endpoint.port,
          config,
          log: this.log,
        });
      } catch (error) {
        this.log(`no name resolution: ${error instanceof Error ? error.message : String(error)}`);
        return;
      }
      // Stopped while it was starting: nothing would close it any more.
      if (this.stopped) {
        this.dns.close();
        this.dns = undefined;
        return;
      }
    } else {
      this.dns.update(config);
    }

    // The reverse zones are routed here too, or the system resolver would send
    // "what is 10.77.0.2 called?" upstream, where nobody knows and nobody says
    // so -- and anything that looks a name up before printing simply waits.
    const plan = planDns({
      zone: netmap.dns.suffix,
      records: config.records,
      routes: netmap.dns.routes,
      reverse,
    });
    const fingerprint = dnsFingerprint(plan, this.dns.address, this.dns.port);
    if (fingerprint === this.dnsFingerprint) return;

    // A reserved zone doubles as the search domain, so `ping laptop` works
    // without spelling out the suffix; any other zone has none.
    const settings: DnsSettings = {
      resolver: this.dns.address,
      port: this.dns.port,
      suffixes: plan.suffixes,
      names: plan.names,
      search: plan.search,
    };
    const configured = await this.link
      .configureDns(this.linkName, settings)
      .catch(() => ({ routed: false, searched: false }));
    this.dnsFingerprint = fingerprint;
    // Kept even if the link declined: it is what `stop` takes back, and taking
    // back what was never set is harmless.
    this.dnsApplied = settings;
    // Stopped while the system was being told: stop() may be past taking it back.
    if (this.stopped) {
      await this.revertOwnDns(settings);
      return;
    }

    if (!configured.routed) {
      this.log(
        "this system offers no way to route single domains to a resolver, so wave names will not resolve; " +
          "everything else is untouched",
      );
      return;
    }
    const routed = [...plan.suffixes, ...(plan.names.length > 0 ? [`${plan.names.length} wave names`] : [])];
    if (plan.search === undefined) {
      this.log(
        `resolving ${routed.join(", ")} via ${this.dns.address}; ${netmap.dns.suffix} is not a reserved zone, ` +
          "so only the wave's own names are routed and there is no search domain",
      );
      return;
    }
    this.log(
      configured.searched
        ? `resolving ${routed.join(", ")} via ${this.dns.address}; a bare hostname finds ${plan.search}`
        : `resolving ${routed.join(", ")} via ${this.dns.address}; this platform has no per-interface ` +
            `search domain, so names need their .${plan.search} suffix`,
    );
  }

  /** Takes DNS settings back, unless the interface is a newer tunnel's by now. */
  private async revertOwnDns(settings: DnsSettings): Promise<void> {
    if (!this.ownsGate()) return;
    await this.link.revertDns(this.linkName, settings).catch(() => {});
    // One may have taken the interface while the system was being told.
    this.successor()?.writeOver();
  }

  /** Everything the status view needs, gathered in one place. */
  async snapshot(): Promise<TunnelSnapshot> {
    const netmap = this.netmap;
    const paths = new Map(this.magic.status().map((peer) => [peer.nodeKey, peer]));
    const device = await this.wg.getDevice().catch(() => undefined);
    if (device) {
      this.handshakes = new Map(device.peers.map((peer) => [peer.publicKey, peer.lastHandshakeSeconds]));
      this.hybridPeers = new Set(device.peers.filter((peer) => peer.hybrid).map((peer) => peer.publicKey));
      this.wireguardUpdatedAt = Date.now();
    }

    return {
      wireguardUpdatedAt: this.wireguardUpdatedAt,
      // Which enrolment this is, so a device in several waves can tell them
      // apart in `wave status` and in the tray.
      controlUrl: this.state.controlUrl,
      // The name the kernel actually gave the interface, which on Darwin is a
      // utun rather than the label in the state file.
      interfaceName: this.linkName,
      addresses: netmap?.self.addresses ?? [],
      self: netmap
        ? {
            hostname: netmap.self.hostname,
            dnsName: netmap.self.dnsName,
            ipv4: netmap.self.ipv4,
            ipv6: netmap.self.ipv6,
            services: servicesOf(netmap, netmap.self.id),
            ...(netmap.self.userId ? { userId: netmap.self.userId } : {}),
          }
        : undefined,
      dnsSuffix: netmap?.dns.suffix,
      piers: (netmap?.piers ?? []).map((pier) => ({
        name: pier.name,
        dnsName: pier.dnsName,
        ipv4: pier.ipv4,
        port: pier.port,
      })),
      pier: netmap?.pier
        ? { zone: netmap.pier.zone, self: netmap.pier.nodeId === netmap.self.id }
        : undefined,
      relay: this.relay ? { url: this.relay.url, connected: this.relay.client.connected } : undefined,
      control: this.control?.connection,
      forwarding: this.link.holdForwarding ? (this.gateOpen ? "open" : "shut") : undefined,
      peers: (netmap?.peers ?? []).map((peer) => {
        const path = paths.get(peer.nodeKey);
        const handshake = this.handshakes.get(peer.nodeKey) ?? 0;
        return {
          services: netmap ? servicesOf(netmap, peer.id) : [],
          ...(peer.userId ? { userId: peer.userId } : {}),
          online: peer.online,
          hostname: peer.hostname,
          dnsName: peer.dnsName,
          ipv4: peer.ipv4,
          ipv6: peer.ipv6,
          // "idle" before anything else: an idle peer's path is the last one
          // known, not one measured -- the same word the mobile core uses.
          via: path?.idle
            ? "idle"
            : path?.viaRelay
              ? "relay"
              : path?.best
                ? formatEndpoint(path.best)
                : undefined,
          rttMs: path?.rttMs,
          lastHandshakeSecondsAgo: handshake
            ? Math.max(0, Math.round(Date.now() / 1000 - handshake))
            : undefined,
          // There is no fallback between the two (D17): a handshake that
          // completed on a peer set hybrid was a hybrid one.
          handshake: handshake ? (this.hybridPeers.has(peer.nodeKey) ? "hybrid" : "classic") : undefined,
        };
      }),
    };
  }

  /** Tells a specific peer's paths to start probing again, right now. */
  punch(nodeId: string, candidates: Candidate[]): void {
    const peer = this.netmap?.peers.find((p) => p.id === nodeId);
    if (!peer) {
      // A hint can overtake the netmap that introduces the peer.
      this.pendingHints.set(nodeId, candidates);
      return;
    }
    this.pendingHints.delete(nodeId);
    this.magic.punchNow(
      peer.nodeKey,
      candidates.map((candidate) => ({ ip: candidate.ip, port: candidate.port })),
    );
  }

  /** Starts probing; called once our own candidates have reached the server. */
  startProbing(): void {
    this.magic.enableProbing();
  }

  /** Rediscovers our own addresses and publishes them if they changed. */
  async refreshCandidates(): Promise<Candidate[]> {
    const { mapping } = await this.magic.discoverReflexive();
    const candidates: Candidate[] = [
      ...gatherLocalCandidates(this.magic.port, this.linkName),
      ...this.magic
        .reflexiveCandidates()
        .map((mapped: { ip: string; port: number }) => ({ kind: "stun" as const, ...mapped })),
    ];

    const fingerprint = candidates
      .map((c) => `${c.kind}:${c.ip}:${c.port}`)
      .sort()
      .join(",");
    if (fingerprint !== this.published) {
      this.published = fingerprint;
      this.control?.publishEndpoints(candidates);
      const explained =
        mapping === "undetermined"
          ? "NAT behaviour undetermined (needs a second STUN server)"
          : `NAT mapping ${mapping}`;
      this.log(`published ${candidates.length} candidate(s); ${explained}`);
    }
    return candidates;
  }

  /**
   * Watches for a port nobody can reach any more and moves to a fresh one
   * when that happens (see wantsRebind: nobody, not somebody). A NAT port collision cannot be detected directly -- it looks
   * exactly like a peer being offline -- so the recovery is simply tried a few
   * times before giving up and waiting for a relay (M4).
   */
  startConnectivityWatch(intervalMs = REBIND_INTERVAL_MS, maxAttempts = MAX_REBINDS): void {
    this.rebindTimer = setInterval(() => {
      if (!this.magic.needsRebind() || this.rebinds >= maxAttempts) return;
      this.rebinds++;
      void this.magic
        .rebind()
        .then(() => this.refreshCandidates())
        .catch((error) =>
          this.log(`rebind failed: ${error instanceof Error ? error.message : String(error)}`),
        );
    }, intervalMs);
  }

  startCandidateRefresh(): void {
    this.stunTimer = setInterval(() => void this.refreshCandidates().catch(() => {}), STUN_REFRESH_MS);
  }

  /** Says `hello` again, after an update setting changed (D13). */
  announce(): void {
    this.control?.hello();
  }

  /**
   * Shuts the gate behind this tunnel: whatever outlives this process -- a
   * wireguard-go that forked away -- must not keep forwarding until a daemon has
   * applied a policy again. Stays at it until the gate holds and nothing under
   * way (`writing`) can open it again, at the longest until `deadline`.
   *
   * Where the gate does not hold, the peers go, after every try: whoever ends
   * this process before the deadline finds them gone. The same where something
   * is still being written when the time is up.
   *
   * Only the own gate: a tunnel made since for the same interface has opened it
   * with its own policy, and shuts it itself when it is stopped. It writes
   * everything again instead, over whatever this one still put there.
   *
   * `afterFirst` runs once, behind the first try.
   */
  private async shutBehind(
    writing: Promise<unknown>,
    deadline: number,
    afterFirst: () => Promise<unknown> = async () => {},
  ): Promise<void> {
    let pending: typeof afterFirst | undefined = afterFirst;
    const first = async () => {
      const run = pending;
      pending = undefined;
      await run?.();
    };
    if (!this.ownsGate()) {
      this.log(`not shutting forwarding from ${this.linkName}: a newer tunnel owns it`);
      await first();
      return;
    }
    let said = false;
    // Without a gate on this platform there is nothing to stay at.
    while (this.link.holdForwarding) {
      // Asked before the try: only what is written by then cannot undo it.
      const written = await settlesWithin(writing, 0);
      // One may have taken the interface since the last look.
      if (this.successor()) break;
      const problem = await this.holdWithin(deadline - Date.now());
      if (this.successor()) break;
      if (problem === null) {
        await first();
        if (written) break;
        if (await settlesWithin(writing, Math.max(0, deadline - Date.now()))) continue;
        if (this.successor()) break;
        this.log(
          `the netmap is still not written; a call still running may open forwarding from ` +
            `${this.linkName} again; removing all peers`,
        );
        await this.removeInTime();
        break;
      }
      if (!said) {
        this.log(`forwarding from ${this.linkName} could not be shut (${problem}); removing all peers`);
      }
      said = true;
      await this.removeInTime();
      await first();
      const left = deadline - Date.now();
      if (left <= 0) {
        this.log(`forwarding from ${this.linkName} was not shut in the time a stop has (${problem})`);
        break;
      }
      await Bun.sleep(Math.min(this.stopRetryMs, left));
    }
    // One may have taken the interface while the gate was being shut.
    this.successor()?.writeOver();
    await first();
  }

  /**
   * The removal of all peers during a stop, which must not hang with it. Each
   * call to WireGuard gives up by itself; this holds should one not.
   */
  private async removeInTime(): Promise<void> {
    await settlesWithin(this.removePeers(), Math.min(this.peerWriteMs, this.stopDeadlineMs));
  }

  /**
   * One try at the gate, given no longer than the stop has left: a tool that
   * never returns must not keep the peers from being removed.
   */
  private async holdWithin(ms: number): Promise<string | null> {
    const attempt = Promise.resolve(this.link.holdForwarding?.(this.linkName) ?? null).catch((error) =>
      error instanceof Error ? error.message : String(error),
    );
    if (await settlesWithin(attempt, Math.max(0, ms))) return attempt;
    // Should it land after all, what it shuts may be a newer tunnel's by then.
    void attempt.then(() => this.successor()?.writeOver());
    return "no answer in time";
  }

  /** Asked twice -- a second signal, say -- it is the same stop. */
  stop(): Promise<void> {
    this.stopping ??= this.shutDown();
    return this.stopping;
  }

  private async shutDown(): Promise<void> {
    this.stopped = true;
    this.log(`stopping ${this.linkName}`);
    this.retryFilter(false);
    if (this.gateWatch) clearInterval(this.gateWatch);
    this.gateWatch = undefined;
    this.gateOpen = false;
    const deadline = Date.now() + this.stopDeadlineMs;
    // A netmap still being written would open the gate again behind our back.
    // Waited for before the first try only so long: something that hangs must
    // not keep the gate from being shut before this process is killed.
    const pending = this.configuring;
    const waitMs = Math.min(this.stopWaitMs, this.stopDeadlineMs);
    if (!(await settlesWithin(pending, waitMs))) {
      this.log(
        `a netmap is still being written after ${waitMs} ms; shutting forwarding from ` +
          `${this.linkName} without waiting for it`,
      );
    }
    // The local services serve until the first try at the gate is through.
    await this.shutBehind(pending, deadline, async () => this.localListeners?.close());
    // Not written even now: should it finish after all, in a process that lives
    // on (the daemon after `down`), shut behind it again.
    if (!(await settlesWithin(pending, 0))) {
      void pending.then(() => this.shutBehind(pending, Date.now() + this.stopDeadlineMs));
    }
    if (this.stunTimer) clearInterval(this.stunTimer);
    if (this.rebindTimer) clearInterval(this.rebindTimer);
    if (this.dns) {
      // Exactly what was set, names included: a stale list would leave files or
      // rules behind that nothing else removes.
      const applied = this.dnsApplied ?? { resolver: this.dns.address, port: this.dns.port, suffixes: [] };
      // Not under a newer tunnel of this interface: it would lose its names.
      await this.revertOwnDns(applied);
      this.dns.close();
    }
    this.relay?.client.close();
    this.control?.close();
    await this.magic.close();
  }
}

/** Whether `work`, which never rejects, is done within `ms`. */
async function settlesWithin(work: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), ms);
  });
  try {
    return await Promise.race([work.then(() => true), late]);
  } finally {
    clearTimeout(timer);
  }
}

/** What enrolment needs of its caller to retry and to be stopped. */
export type EnrolOptions = Pick<
  EngineOptions,
  "signal" | "minBackoffMs" | "maxBackoffMs" | "pollMs" | "onControlWait"
>;

/**
 * The retry for one contact with the control server. A device that has
 * enrolled at this address before knows it to be good, which is what lets a
 * DNS failure be waited out instead of reported (see retry.ts).
 */
function retryFor(
  state: Profile,
  log: (message: string) => void,
  options: EnrolOptions,
  withKey = false,
): RetryOptions {
  return {
    signal: options.signal,
    // A pre-auth key is not a typo a person just made: it was deployed, with
    // its address, on a machine nobody watches -- a name that does not resolve
    // there is a resolver that is not up yet, and is waited out like one.
    knownAddress: Boolean(state.netmapPublicKey) || withKey,
    minBackoffMs: options.minBackoffMs,
    maxBackoffMs: options.maxBackoffMs,
    onWait: (wait) => {
      const reason = wait.reason.replace(/\s+/g, " ").trim();
      if (wait.cause === "clock-skew") {
        // Right after boot, before NTP has set the clock; it passes by itself.
        log(
          `system clock differs from the control server's (${reason}) — waiting for time synchronization, retrying in ${wait.delayMs}ms`,
        );
      } else {
        log(`control server not reachable (${reason}) — retrying in ${wait.delayMs}ms`);
      }
      options.onControlWait?.({ reason, delayMs: wait.delayMs, cause: wait.cause });
    },
    onRecovered: () => {
      log("control server reachable again");
      options.onControlWait?.(null);
    },
  };
}

async function waitForApproval(
  state: Profile,
  client: ControlClient,
  registration: { authUrl: string; pollSecret: string },
  log: (message: string) => void,
  onAuthUrl: ((url: string) => void) | undefined,
  options: EnrolOptions,
) {
  onAuthUrl?.(registration.authUrl);
  log(`\nOpen this link to connect this device:\n\n    ${registration.authUrl}\n`);
  log("Waiting for the browser…");
  const deadline = Date.now() + 15 * 60 * 1000;
  const timedOut = new Error("timed out waiting for approval");
  while (Date.now() < deadline) {
    // A poll that cannot reach the server is waited out, but the 15 minutes
    // keep running: the request expires on the server whether or not we could
    // ask after it.
    const poll = await retrying((signal) => client.poll(registration.pollSecret, signal), {
      ...retryFor(state, log, options),
      deadline: { at: deadline, error: timedOut },
    });
    if (poll.status === "authorized") return poll;
    if (poll.status === "expired") throw new Error("enrolment request expired — run `wave up` again");
    // The browser approval is one click now, so poll often enough to feel instant.
    await sleep(options.pollMs ?? 1000, options.signal);
  }
  throw timedOut;
}

/** Registers if needed, waits for approval, and returns the first netmap. */
export async function enrol(
  state: Profile,
  statePath: string,
  log: (message: string) => void,
  onAuthUrl?: (url: string) => void,
  authKey?: string,
  options: EnrolOptions = {},
): Promise<{ state: Profile; netmap: Netmap }> {
  const client = new ControlClient(state);
  // Until the server answers there is nothing to enrol with, so this waits for
  // as long as it takes -- or until `options.signal` says stop.
  const registration = await retrying(
    (signal) => client.register(authKey, signal),
    retryFor(state, log, options, Boolean(authKey)),
  );
  // With a key there is nobody at a browser: the server either takes the key
  // or refuses it, and a link to click would wait for good.
  if (registration.status !== "authorized" && authKey) {
    throw new Error("the control server did not take the pre-auth key and asked for a browser instead");
  }
  const authorized =
    registration.status === "authorized"
      ? registration
      : await waitForApproval(state, client, registration, log, onAuthUrl, options);

  if (state.netmapPublicKey && state.netmapPublicKey !== authorized.netmapPublicKey) {
    throw new Error(
      "control server presented a different netmap signing key than the one pinned at enrolment",
    );
  }
  const netmapPublicKey = state.netmapPublicKey ?? authorized.netmapPublicKey;
  const netmap = verifyNetmap(authorized.netmap, netmapPublicKey, state.nodeKey.publicKey);
  // The wave's own name, kept for when it is not running: with several waves
  // at one server, the server's address names all of them.
  const label = netmap.dns.suffix || state.label;
  const next: Profile = { ...state, nodeId: authorized.nodeId, netmapPublicKey, label };
  await updateProfile(statePath, profileKey(state), { nodeId: next.nodeId, netmapPublicKey, label });
  return { state: next, netmap };
}

/**
 * What a start put on the machine, filled in as each piece appears so that a
 * failure halfway can take exactly those pieces off again.
 */
export interface Started {
  /** The name the kernel gave the interface -- on macOS not the one we asked for. */
  linkName?: string;
  magic?: MagicSock;
  tunnel?: Tunnel;
}

/**
 * Shuts forwarding from the interface before anything can come through it, and
 * does not go on without: an earlier run may have left the interface up with
 * its peers, and a connector beside us forwards as soon as there are addresses.
 * Tried for as long as it takes, or until `signal` says stop.
 */
export async function holdUntilShut(
  link: LinkBackend,
  iface: string,
  log: (message: string) => void,
  options: Pick<EngineOptions, "signal" | "onForwardingWait" | "minBackoffMs" | "maxBackoffMs"> = {},
): Promise<void> {
  let delay = options.minBackoffMs ?? HOLD_RETRY_MS;
  let last: string | undefined;
  for (;;) {
    const problem = await link.holdForwarding?.(iface);
    if (!problem) break;
    if (problem !== last) {
      log(`forwarding from ${iface} cannot be shut yet, so it is not brought up (${problem}); trying again`);
    }
    last = problem;
    options.onForwardingWait?.(problem);
    await sleep(delay, options.signal);
    delay = Math.min(delay * 2, options.maxBackoffMs ?? HOLD_RETRY_MAX_MS);
  }
  if (last !== undefined) options.onForwardingWait?.(null);
}

/** Enrols, starts the tunnel and keeps it in sync until stopped. */
export async function up(options: EngineOptions): Promise<Tunnel> {
  const log = options.log ?? noop;
  const link = options.link ?? platformLink();
  const initial = await ensureProfile(options.statePath, options.controlUrl, {
    interfaceName: options.interfaceName,
    listenPort: options.listenPort,
    // Exactly this enrolment: with several at one server, the address alone
    // would bring up the first one's keys.
    key: options.profileKey,
  });
  // Before enrolment, which may wait for a control server without end.
  await holdUntilShut(link, initial.interfaceName, log, options);
  const { state, netmap } = await enrol(
    initial,
    options.statePath,
    log,
    options.onAuthUrl,
    options.authKey,
    options,
  );

  // Everything below leaves something on the machine, so a failure below takes
  // it off again. A half-built tunnel is worse than none: wireguard-go keeps
  // the interface, the magic socket keeps the UDP port, and the addresses and
  // routes stay on an interface nobody owns any more. The next attempt then
  // trips over its predecessor instead of over whatever went wrong the first
  // time -- on Windows a leftover host route is enough to make it fail for
  // good, because `New-NetRoute` refuses a route that is already there.
  const started: Started = {};
  try {
    return await start(started, state, netmap, link, log, options);
  } catch (error) {
    await unwind(started, link, log);
    throw error;
  }
}

/**
 * Takes the pieces off in the order they went on, and quietly: the error that
 * brought us here is the one worth reporting, and a cleanup failure on top of
 * it would only bury it. It is still logged, because a leftover interface is
 * the next attempt's problem and should be findable.
 *
 * `tunnel.stop()` already closes the magic socket, so the socket is only closed
 * on its own if the tunnel never came to exist.
 */
export async function unwind(
  started: Started,
  link: LinkBackend,
  log: (message: string) => void,
): Promise<void> {
  const failed = (what: string, error: unknown) =>
    log(`could not ${what} after a failed start: ${error instanceof Error ? error.message : error}`);

  if (started.tunnel) await started.tunnel.stop().catch((error) => failed("stop the tunnel", error));
  else if (started.magic) await started.magic.close().catch((error) => failed("close the socket", error));
  if (started.linkName) {
    // Not under a newer tunnel of this interface: the device is its own by now.
    if (newerTunnel(started.linkName, started.tunnel)) {
      log(`not removing ${started.linkName} after a failed start: a newer tunnel holds it`);
    } else {
      await link.remove(started.linkName).catch((error) => failed("remove the interface", error));
    }
  }
}

/**
 * What a netmap from the control server does to the tunnel, and the line it
 * leaves in the log. A tunnel that is stopping applies nothing, and says so
 * rather than reporting "0 peer(s)" -- which reads as a netmap without peers.
 */
export async function applyNetmap(
  tunnel: Pick<Tunnel, "isRunning" | "apply"> | undefined,
  next: Netmap,
  log: (message: string) => void,
): Promise<void> {
  if (!tunnel) return;
  if (!tunnel.isRunning()) {
    log(`netmap v${next.version}: not applied, the tunnel is stopping`);
    return;
  }
  const startedAt = Date.now();
  const result = await tunnel.apply(next);
  const appliedIn = Date.now() - startedAt;
  log(
    `netmap v${result.version}: ${result.peers} peer(s), ${result.peersUpserted} changed, ` +
      `${result.peersRemoved} removed (applied in ${appliedIn}ms)`,
  );
  // Deliberately not rediscovering our own addresses here: STUN takes
  // hundreds of milliseconds, and blocking this handler delays every
  // later message -- including the netmap that carries a peer's addresses.
}

async function start(
  started: Started,
  state: Profile,
  netmap: Netmap,
  link: LinkBackend,
  log: (message: string) => void,
  options: EngineOptions,
): Promise<Tunnel> {
  const wireguard = await ensureWireguard({
    interfaceName: state.interfaceName,
    socketPath: options.socketPath,
    binary: options.wireguardGoPath ?? findWireguardGo() ?? "",
    log,
  });
  started.linkName = wireguard.interfaceName;

  // WireGuard listens on a port of its own choosing and only ever talks to the
  // magic socket over loopback; peers never learn that port.
  const wg = new WgControl(wireguard.socketPath);
  await wg.setDevice({ privateKey: state.nodeKey.privateKey, listenPort: 0, upsert: [], remove: [] });
  const wireguardPort = (await wg.getDevice()).listenPort;
  // Asked of the process that runs, before the first peer is written: an
  // upstream wireguard-go refuses the whole set over a `hybrid=` it does not
  // know (D17). The server hears the answer once control is up.
  const hybrid = await wg.probeHybrid(state.nodeKey.publicKey);
  log(
    hybrid
      ? `${wireguard.interfaceName}: wireguard-go takes the hybrid post-quantum handshake`
      : `${wireguard.interfaceName}: wireguard-go has no hybrid handshake; peers stay classical`,
  );

  const magic = new MagicSock({
    listenPort: state.listenPort,
    discoPrivateKey: state.discoKey.privateKey,
    discoPublicKey: state.discoKey.publicKey,
    wireguardPort,
    stunServers: options.stunServers,
    log,
    verbose: process.env.WAVE_VERBOSE === "1",
  });
  await magic.start();
  started.magic = magic;

  let tunnel: Tunnel | undefined;
  const control = new ControlSocket({
    state,
    issuedAt: netmap.issuedAt,
    log,
    hello: options.hello,
    onUpdate: options.onUpdate,
    onConnected: options.onControlConnected,
    onNetmap: (next) => applyNetmap(tunnel, next, log),
    onDiscoHint: (nodeId, candidates) => tunnel?.punch(nodeId, candidates),
  });

  tunnel = new Tunnel(
    state,
    wg,
    magic,
    wireguardPort,
    options.mtu ?? DEFAULT_MTU,
    log,
    options.stunServers ?? [],
    control,
    wireguard.interfaceName,
    link,
    options.dns ?? true,
  );
  started.tunnel = tunnel;
  if (wireguard.exited) tunnel.watchWireguard(wireguard.exited, options.onTunnelLost);
  await tunnel.apply(netmap);
  log(
    `${wireguard.interfaceName} up as ${netmap.self.ipv4} (${netmap.self.dnsName}), ` +
      `${netmap.peers.length} peer(s)`,
  );

  control.reportCapabilities({ hybridHandshake: hybrid });
  control.connect();
  await tunnel.refreshCandidates();
  tunnel.startCandidateRefresh();
  tunnel.startConnectivityWatch();
  return tunnel;
}
