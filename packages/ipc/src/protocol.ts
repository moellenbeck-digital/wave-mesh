import { z } from "zod";
import { Notice } from "./notice.ts";

/**
 * The local control channel between the privileged daemon and everything that
 * wants to look at or steer the tunnel: the CLI, and later the tray.
 *
 * A unix socket rather than a port, so access is decided by file permissions
 * -- the socket is owned by root and readable by one group, which is the same
 * arrangement Docker uses. Messages are newline-delimited JSON, one request to
 * one or more replies, because the status view wants a stream.
 */

/**
 * Where the daemon listens. A named pipe on Windows and a unix socket
 * elsewhere -- node:net serves both through the same API, which is why the
 * control channel uses it rather than a Bun-specific one.
 */
export function defaultSocketPath(platform: NodeJS.Platform = process.platform): string {
  if (platform === "win32") return "\\\\.\\pipe\\wave-waved";
  if (platform === "darwin") return "/var/run/wave/waved.sock";
  return "/run/wave/waved.sock";
}

export const DEFAULT_SOCKET_PATH = defaultSocketPath();

/**
 * The second pipe on Windows, which only SYSTEM and elevated Administrators
 * can open. Same protocol; what may only be asked by an Administrator is asked
 * here, because the daemon cannot tell who is on the other end of the first.
 */
export const adminPipePath = (path: string): string => `${path}-admin`;

export const Request = z.discriminatedUnion("command", [
  z.object({
    command: z.literal("probe-service"),
    controlUrl: z.string(),
    name: z.string(),
    scope: z.enum(["public", "private"]),
  }),
  z.object({
    command: z.literal("serve"),
    controlUrl: z.string().optional(),
    name: z.string(),
    localUrl: z.string(),
  }),
  z.object({ command: z.literal("unserve"), controlUrl: z.string().optional(), name: z.string() }),
  z.object({ command: z.literal("local-services"), controlUrl: z.string().optional() }),
  z.object({ command: z.literal("status") }),
  /** Streams a status snapshot on every change until the client goes away. */
  z.object({ command: z.literal("watch") }),
  /**
   * A device can be in several waves at once, and what tells them apart is the
   * control server -- there is no second name for a connection. Without a URL,
   * "up" and "down" mean every enrolment marked autoStart, which is what keeps
   * the single-wave case a plain `wave up`.
   */
  z.object({ command: z.literal("up"), controlUrl: z.string().optional() }),
  z.object({ command: z.literal("down"), controlUrl: z.string().optional() }),
  /** Leaving a wave is never a bulk operation: it throws keys away. */
  z.object({ command: z.literal("logout"), controlUrl: z.string() }),
  /**
   * Enrols with a further server, alongside the ones already there. A pre-auth
   * key stands in for the browser, which a machine in a cluster does not have.
   */
  z.object({
    command: z.literal("login"),
    controlUrl: z.string(),
    authKey: z.string().optional(),
    /**
     * Join a further wave at a server this device is already in -- another
     * project's network on the same server. A new enrolment with keys of its
     * own; the server asks on approval which wave it goes to.
     */
    newWave: z.boolean().optional(),
    /**
     * The wave the approval page should offer first. A launcher that knows
     * which wave it came from names it here; the daemon hands it to the server
     * on the approval link, and the server preselects it only if the signed-in
     * user is a member there -- otherwise the ordinary choice. Optional so a
     * client and an older daemon still talk; an older daemon ignores it.
     */
    waveId: z.string().optional(),
  }),
  /**
   * Gets a certificate for a name in one wave, and renews it from then on.
   * Without a name it is this device's own name in that wave -- the usual case,
   * and the only one that needs no thought.
   */
  z.object({
    command: z.literal("cert"),
    controlUrl: z.string().optional(),
    names: z.array(z.string()).optional(),
    /** Ask for the wave's wildcard, which only a granted device may have. */
    wildcard: z.boolean().optional(),
    /**
     * Removed: `wave cert --hook`. Still read so that an older CLI sending one
     * is refused out loud instead of getting a certificate without its reload.
     */
    hook: z.string().optional(),
    /** Write into DSM's certificate store (true), never (false), or where DSM is found (absent). */
    dsm: z.boolean().optional(),
  }),
  z.object({ command: z.literal("certs") }),
  /**
   * Puts one of this device's names into the open network through the pier
   * (D12) and proxies it to a service here. The daemon checks the name and the
   * URL before it asks the server, and keeps the URL: only this device knows
   * what is behind the name.
   */
  z.object({
    command: z.literal("expose"),
    controlUrl: z.string().optional(),
    name: z.string(),
    localUrl: z.string(),
    /** The port on the wave address the pier splices to. Without one: 443. */
    port: z.number().int().min(1).max(65535).optional(),
  }),
  /** Takes the name out again, on the server and here. */
  z.object({ command: z.literal("unexpose"), controlUrl: z.string().optional(), name: z.string() }),
  /** What this device has put out, as the server and the daemon each know it. */
  z.object({ command: z.literal("exposed"), controlUrl: z.string().optional() }),
  /** The pier names this device answers for or serves, and how each stands. */
  z.object({ command: z.literal("pier-status") }),
  /**
   * Self-updates (D13). Without fields it only reports. `channel` and
   * `autoUpdate` change the settings -- the channel is a wish the control
   * servers may overrule, null hands it back to them. `install` installs the
   * best offer now instead of after the random delay.
   *
   * Which version and from where is never part of the request: the daemon
   * decides that from signed offers. Otherwise any member of the socket's
   * group could have root run a binary of their choosing.
   */
  z.object({
    command: z.literal("update"),
    channel: z.enum(["stable", "insiders", "develop"]).nullable().optional(),
    autoUpdate: z.boolean().optional(),
    install: z.boolean().optional(),
  }),
]);
export type Request = z.infer<typeof Request>;

export const TunnelState = z.enum(["stopped", "starting", "waiting-for-approval", "up", "failed"]);
export type TunnelState = z.infer<typeof TunnelState>;

/**
 * How a wave is written where an address would be too long: its host and port.
 * Only ever a label -- the identity is the whole URL, and every command takes
 * that. The scheme is noise in a list.
 */
/** What a wave is called on screen: its DNS suffix, or its server's host. */
export const profileName = (profile: { label?: string; controlUrl: string }): string =>
  profile.label || waveLabel(profile.controlUrl);

/** What commands are given to mean exactly this wave. */
export const profileKeyOf = (profile: { id?: string; controlUrl: string }): string =>
  profile.id ?? profile.controlUrl;

export function waveLabel(controlUrl: string): string {
  try {
    return new URL(controlUrl).host;
  } catch {
    return controlUrl;
  }
}

/**
 * How a peer is being reached.
 *
 * "loose" is the honest middle. No path has been confirmed -- the probes have
 * not come back, or timed out -- but WireGuard handshook a moment ago, and
 * without a confirmed path the magic socket sprays each packet to every known
 * candidate. Traffic does flow that way; it is just wasteful and unmeasured.
 * Calling that "connecting" says the tunnel is down while it carries data,
 * which is what it did while a ping through it answered in 16 ms.
 */
export type PathKind = "direct" | "relay" | "loose" | "idle" | "none";

/** WireGuard rekeys every two minutes under traffic; beyond that we know nothing. */
const HANDSHAKE_FRESH_SECONDS = 180;

export function pathKind(peer: { via: string | null; lastHandshakeSecondsAgo: number | null }): PathKind {
  if (peer.via === "relay") return "relay";
  // Nothing sent to it for a while, so nothing probes it: no path is measured,
  // and none is needed until something is sent. Not "connecting" -- that would
  // call every quiet peer broken.
  if (peer.via === "idle") return "idle";
  if (peer.via) return "direct";
  const shook = peer.lastHandshakeSecondsAgo;
  return shook !== null && shook < HANDSHAKE_FRESH_SECONDS ? "loose" : "none";
}

/** One wave as this device sees it, named by the server it belongs to. */
/** A name in the wave that is not a device, as a view has to show it. */
export const ServiceView = z.object({
  name: z.string(),
  dnsName: z.string(),
  ipv4: z.string(),
  /** Where to open it, as the server wrote it out. Never assembled here. */
  url: z.string(),
});
export type ServiceView = z.infer<typeof ServiceView>;

/**
 * A name a device has put into the open network through the pier (D12), as the
 * pier node -- and the device that owns it -- read it from the netmap.
 */
export const PierView = z.object({
  name: z.string(),
  dnsName: z.string(),
  /** The wave address of the device that answers for the name. */
  ipv4: z.string(),
  port: z.number().int().min(1).max(65535),
});
export type PierView = z.infer<typeof PierView>;

export const ProfileStatus = z.object({
  localServices: z.array(z.lazy(() => LocalServiceView)).optional(),
  /** Age of the underlying WireGuard data, independent of the socket's liveness. */
  wireguardUpdatedAt: z.number().nullable().optional(),
  /**
   * The enrolment's key, what commands take to mean exactly this wave: the
   * server's address for the first enrolment there, an id of its own for every
   * further one. Optional so a tray and a daemon of different builds still
   * talk; absent, it is the address.
   */
  id: z.string().optional(),
  /** The server this wave is on. Several waves can share one. */
  controlUrl: z.string(),
  /** The wave's DNS suffix once known, so two waves at one server have names. */
  label: z.string().optional(),
  state: TunnelState,
  /** Set while the daemon waits for someone to open the enrolment link. */
  authUrl: z.string().nullable().default(null),
  /** The wave `login` asked the approval page to preselect, if it named one. */
  waveId: z.string().optional(),
  message: z.string().nullable().default(null),
  /**
   * `message` as a code to be said in the reader's language; see notice.ts.
   * Only set while the daemon waits for a control server it cannot reach --
   * a tray or CLI that does not know the field shows the English `message`.
   * Optional rather than defaulted, so a status built by hand stays valid.
   */
  notice: Notice.nullish(),
  interfaceName: z.string().nullable().default(null),
  addresses: z.array(z.string()).default([]),
  /**
   * This node's own identity in the wave. `ipv6` is here because `addresses`
   * is not the same thing: since D11 it also carries the addresses of the
   * services this node answers for, and something that needs to know which of
   * them is *itself* cannot subtract them from that list.
   */
  self: z
    .object({
      hostname: z.string(),
      dnsName: z.string(),
      ipv4: z.string(),
      ipv6: z.string().default(""),
      /** What this device itself fronts -- it is a connector, then (D11). */
      services: z.array(ServiceView).default([]),
      /** The member this device belongs to, from the signed netmap (filedrop, #230). */
      userId: z.string().optional(),
    })
    .nullable()
    .default(null),
  dnsSuffix: z.string().nullable().default(null),
  /**
   * The names the pier serves, when this device is the pier node, or the ones
   * it has put out itself (D12). Empty for everybody else -- the netmap does
   * not tell them. Optional rather than defaulted, so a daemon from before the
   * pier and a status built by hand both stay valid.
   */
  piers: z.array(PierView).optional(),
  relay: z.object({ url: z.string(), connected: z.boolean() }).nullable().default(null),
  /**
   * The control connection, and since when it stands: a new `since` is a
   * reconnect. Optional, so a daemon from before it and a status built by hand
   * both stay valid.
   */
  control: z.object({ connected: z.boolean(), since: z.number().nullable() }).optional(),
  /**
   * The forwarding gate of the interface (Linux): "open" once the policy holds.
   * Absent where the platform has no gate, or from an older daemon.
   */
  forwarding: z.enum(["open", "shut"]).optional(),
  /**
   * A firewall of this machine that drops files sent to it in this wave
   * (filedrop, #230), and the command that lets them in. Absent when nothing is
   * in the way, when it could not be asked, and from an older daemon.
   */
  filedropFirewall: z.object({ tool: z.string(), interface: z.string(), command: z.string() }).optional(),
  peers: z
    .array(
      z.object({
        hostname: z.string(),
        dnsName: z.string(),
        ipv4: z.string(),
        ipv6: z.string(),
        via: z.string().nullable().default(null),
        rttMs: z.number().nullable().default(null),
        lastHandshakeSecondsAgo: z.number().nullable().default(null),
        /**
         * Which key exchange the tunnel uses (D17): "hybrid" is post-quantum,
         * null before any handshake and from an older daemon.
         */
        handshake: z.enum(["hybrid", "classic"]).nullable().default(null),
        /**
         * What this peer answers for besides itself (D11).
         *
         * Under the peer and nowhere else: a service has no keys and no tunnel
         * of its own, so the node that fronts it is the only thing it can be
         * shown against -- a connector without them looks like a machine that
         * joined and then did nothing. A default is fine here, unlike in a
         * netmap: nothing signs this.
         */
        services: z.array(ServiceView).default([]),
        /** The member the peer's device belongs to, from the signed netmap (filedrop, #230). */
        userId: z.string().optional(),
        /** Whether the control server says the device is connected; optional so older daemons stay valid. */
        online: z.boolean().optional(),
      }),
    )
    .default([]),
  /** The last few log lines of this tunnel: netmaps applied, paths changed. */
  events: z.array(z.string()).default([]),
});
export type ProfileStatus = z.infer<typeof ProfileStatus>;

/** Where self-updating stands (D13). */
export const UpdateStatus = z.object({
  autoUpdate: z.boolean(),
  /** The channel this device asked for; null leaves it to the servers. */
  wish: z.string().nullable().default(null),
  /** What each server assigned, which is what actually applies there. */
  channels: z
    .array(z.object({ controlUrl: z.string(), channel: z.string(), offered: z.array(z.string()) }))
    .default([]),
  /** The best valid offer that is newer than this build, if any. */
  available: z.string().nullable().default(null),
  state: z.enum(["idle", "scheduled", "installing", "unavailable"]),
  /** Why not, when it cannot or will not: a dev build, a package manager... */
  message: z.string().nullable().default(null),
  /** The same, as a code to be said in the reader's language; see notice.ts. */
  notice: Notice.nullable().default(null),
  scheduledAt: z.string().nullable().default(null),
});
export type UpdateStatus = z.infer<typeof UpdateStatus>;

/** The daemon itself: which build it is, and how it updates. */
export const DaemonInfo = z.object({
  capabilities: z.array(z.string()).optional(),
  version: z.string(),
  platform: z.string(),
  update: UpdateStatus.nullable().default(null),
});
export type DaemonInfo = z.infer<typeof DaemonInfo>;

export const Status = z.object({
  /**
   * Missing from a daemon older than D13, and from a CLI running a tunnel on
   * its own. The tray compares it with its own version, and a tray that finds
   * itself out of step with the daemon steps aside.
   */
  daemon: DaemonInfo.optional(),
  profiles: z.array(ProfileStatus).default([]),
  /**
   * Log lines from the daemon itself, the ones that belong to no single
   * tunnel -- a profile refused for overlapping with another, a socket that
   * would not bind.
   */
  events: z.array(z.string()).default([]),
});
export type Status = z.infer<typeof Status>;

/** One certificate this device holds, and where its two files are. */
export const CertificateStatus = z.object({
  profileId: z.string().optional(),
  controlUrl: z.string(),
  name: z.string(),
  notAfter: z.string(),
  renewAt: z.string(),
  keyPath: z.string(),
  chainPath: z.string(),
});
export type CertificateStatus = z.infer<typeof CertificateStatus>;

/**
 * The wave writes its zone by hand, so the certificate waits for a person.
 * A command rather than a status, because the caller is the person: it prints
 * the records and asks again later, and the order is taken up where it was.
 */
export const CertWaiting = z.object({
  name: z.string(),
  records: z.array(z.object({ name: z.string(), value: z.string() })).min(1),
});
export type CertWaiting = z.infer<typeof CertWaiting>;

/**
 * Where one pier name stands on this device. For its own names `listening` is
 * the only state in which the name works and every other one says what is
 * missing; the last two are for the names a pier node splices to others.
 */
export const ExposeState = z.enum([
  "listening",
  "no-certificate",
  "certificate-expired",
  "no-address",
  "tunnel-down",
  "failed",
  /** The name was just taken out. */
  "removed",
  /** The server has the name, this device has no service for it. */
  "unmapped",
  /** This device has a service for the name, the server no longer has the name. */
  "not-claimed",
  /** `served` rows: the device behind the name can be reached through the tunnel. */
  "reachable",
  /** `served` rows: it cannot -- offline, or no path yet. */
  "unreachable",
]);
export type ExposeState = z.infer<typeof ExposeState>;

/**
 * One name this device has put out. No DNS state: one wildcard record covers
 * the whole pier zone, and it is the operator's, written with `set-pier`.
 */
export const ExposedName = z.object({
  profileId: z.string().optional(),
  controlUrl: z.string(),
  name: z.string(),
  dnsName: z.string(),
  port: z.number().int().min(1).max(65535),
  /** The service behind it; null for a claim the server has and this device does not remember. */
  localUrl: z.string().nullable().default(null),
  state: ExposeState,
  /** Why not, when `state` is `failed`: the system's own words. */
  detail: z.string().nullable().default(null),
  /**
   * A firewall of this machine that drops what the pier sends, and the line
   * that lets it in. Defaulted: nothing signs the IPC, and an older daemon
   * simply has no hint to give.
   */
  firewall: z
    .object({ tool: z.string(), interface: z.string(), command: z.string() })
    .nullable()
    .default(null),
});
export type ExposedName = z.infer<typeof ExposedName>;

/** `wave expose --list`: what the operator allows, and the names. */
export const ExposedList = z.object({
  profileId: z.string().optional(),
  controlUrl: z.string(),
  /** Whether the operator has allowed the pier for this device. */
  allowed: z.boolean(),
  /** The zone the names live in, e.g. `pier.wave.example.com`. */
  zone: z.string(),
  /** Where the world reaches the pier; null while no pier is named. */
  pier: z.object({ publicIpv4: z.string().nullable(), publicIpv6: z.string().nullable() }).nullable(),
  names: z.array(ExposedName),
});
export type ExposedList = z.infer<typeof ExposedList>;

/**
 * One line of `wave pier status`. `own` is a name this device answers for,
 * with the state of its listener; `served` is a name this device -- as the
 * pier node -- splices to another one, with whether that device can be reached.
 */
export const PierRow = z.object({
  profileId: z.string().optional(),
  controlUrl: z.string(),
  kind: z.enum(["own", "served"]),
  dnsName: z.string(),
  port: z.number().int().min(1).max(65535),
  /** `own`: the service behind it. */
  localUrl: z.string().nullable().default(null),
  /** `served`: the device it goes to, and its wave address. */
  target: z.object({ hostname: z.string().nullable(), ipv4: z.string() }).nullable().default(null),
  /** `own`: the listener. `served`: `listening` when the device can be reached, `failed` when not. */
  state: ExposeState,
  detail: z.string().nullable().default(null),
});
export type PierRow = z.infer<typeof PierRow>;

export const LocalServiceView = z.object({
  profileId: z.string(),
  name: z.string(),
  localUrl: z.string(),
  url: z.string().nullable(),
  ipv4: z.string().nullable(),
  ipv6: z.string().nullable(),
  state: z.enum(["listening", "not-advertised", "failed", "tunnel-down"]),
  detail: z.string().nullable(),
});
export type LocalServiceView = z.infer<typeof LocalServiceView>;

export const Response = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("service-probe"),
    profileId: z.string(),
    name: z.string(),
    scope: z.enum(["public", "private"]),
    state: z.enum(["reachable", "failed"]),
    detail: z.string().nullable(),
    checkedAt: z.number(),
  }),
  z.object({ type: z.literal("local-services"), services: z.array(LocalServiceView) }),
  z.object({ type: z.literal("status"), status: Status }),
  z.object({ type: z.literal("certs"), certs: z.array(CertificateStatus) }),
  z.object({ type: z.literal("cert-waiting"), waiting: CertWaiting }),
  z.object({ type: z.literal("exposed"), exposed: ExposedName }),
  z.object({ type: z.literal("exposed-list"), list: ExposedList }),
  z.object({ type: z.literal("pier-status"), rows: z.array(PierRow) }),
  z.object({
    type: z.literal("update"),
    update: UpdateStatus,
    message: z.string().nullable().default(null),
    notice: Notice.nullable().default(null),
  }),
  z.object({ type: z.literal("ok") }),
  /**
   * `message` is the English sentence and always there; `notice` says the
   * same as a code, for a reader that can put it in its person's language.
   */
  z.object({ type: z.literal("error"), message: z.string(), notice: Notice.nullable().default(null) }),
]);
export type Response = z.infer<typeof Response>;

export const encodeMessage = (message: unknown): string => `${JSON.stringify(message)}\n`;

/**
 * The longest line a request may be, in characters. Requests are a command and
 * a handful of names and URLs -- a few hundred bytes; a megabyte is room for
 * anything that could be added, and still nothing a daemon minds holding.
 */
export const MAX_REQUEST_LINE = 1024 * 1024;

/**
 * The longest line a response may be. A status carries every peer of every
 * wave with its services, and that is the big one: measured, a wave of 1000
 * peers with 20 services each is 4 MB of JSON, about 4 kB a peer. Eight times
 * that, so the limit is never what a large wave runs into.
 */
export const MAX_RESPONSE_LINE = 32 * 1024 * 1024;

/**
 * Splits a byte stream into lines. A socket hands over whatever arrived, which
 * may be half a message or three of them.
 *
 * A line has a longest length. The daemon runs as root and reads from every
 * member of the socket's group: without a limit, one of them sending bytes and
 * never a newline grows the daemon until the machine kills it -- and the
 * tunnels with it. Past the limit the reader is done for good: it keeps
 * nothing, returns nothing, and says so in {@link overflowed}, on which the
 * owner of the socket closes it. It does not throw, because `push` is called
 * from inside a socket's data handler, where an exception has no catcher.
 *
 * The default is the request's limit -- the side that must not trust its
 * peer. Whoever reads responses asks for the larger one.
 */
export class LineReader {
  private buffer = "";
  private dead = false;

  constructor(private readonly maxLine: number = MAX_REQUEST_LINE) {}

  /** True once a line was longer than allowed; nothing is read after that. */
  get overflowed(): boolean {
    return this.dead;
  }

  push(chunk: string): string[] {
    if (this.dead) return [];
    this.buffer += chunk;
    // Only split when this chunk can have ended a line: a long line arrives in
    // many chunks, and going over all of it for each one is quadratic.
    const lines = chunk.includes("\n") ? this.buffer.split("\n") : [this.buffer];
    this.buffer = lines.pop() ?? "";
    // The unfinished rest, and every finished line: a line that arrives whole
    // in one chunk is as much too long as one that trickles in.
    if (this.buffer.length > this.maxLine || lines.some((line) => line.length > this.maxLine)) {
      this.dead = true;
      this.buffer = "";
      return [];
    }
    return lines.filter((line) => line.trim().length > 0);
  }
}

/** The shape {@link Tunnel.snapshot} returns, without importing the engine. */
export interface SnapshotLike {
  wireguardUpdatedAt?: number | null;
  controlUrl: string;
  interfaceName: string;
  addresses: string[];
  self?: {
    hostname: string;
    dnsName: string;
    ipv4: string;
    ipv6?: string;
    services?: Array<{ name: string; dnsName: string; ipv4: string; url: string }>;
    userId?: string;
  };
  dnsSuffix?: string;
  piers?: Array<{ name: string; dnsName: string; ipv4: string; port: number }>;
  relay?: { url: string; connected: boolean };
  control?: { connected: boolean; since: number | null };
  forwarding?: "open" | "shut";
  peers: Array<{
    hostname: string;
    dnsName: string;
    ipv4: string;
    ipv6: string;
    via?: string;
    rttMs?: number;
    lastHandshakeSecondsAgo?: number;
    handshake?: "hybrid" | "classic";
    /** The names this peer fronts, already sorted, each with its address. */
    services?: Array<{ name: string; dnsName: string; ipv4: string; url: string }>;
    userId?: string;
    online?: boolean;
  }>;
}

/** One conversion, used by the daemon and by the CLI running on its own. */
export function profileStatusFromSnapshot(
  snapshot: SnapshotLike | undefined,
  extra: {
    id?: string;
    label?: string;
    controlUrl: string;
    state: TunnelState;
    authUrl?: string | null;
    waveId?: string;
    message?: string | null;
    notice?: Notice | null;
    events?: string[];
  },
): ProfileStatus {
  const base = {
    id: extra.id ?? extra.controlUrl,
    label: extra.label,
    controlUrl: extra.controlUrl,
    state: extra.state,
    authUrl: extra.authUrl ?? null,
    waveId: extra.waveId,
    message: extra.message ?? null,
    notice: extra.notice ?? null,
    events: extra.events ?? [],
  };
  if (!snapshot) return ProfileStatus.parse(base);

  return ProfileStatus.parse({
    ...base,
    wireguardUpdatedAt: snapshot.wireguardUpdatedAt,
    interfaceName: snapshot.interfaceName,
    addresses: snapshot.addresses,
    self: snapshot.self ?? null,
    dnsSuffix: snapshot.dnsSuffix ?? null,
    piers: snapshot.piers ?? [],
    relay: snapshot.relay ?? null,
    ...(snapshot.control ? { control: snapshot.control } : {}),
    ...(snapshot.forwarding ? { forwarding: snapshot.forwarding } : {}),
    peers: snapshot.peers.map((peer) => ({
      hostname: peer.hostname,
      dnsName: peer.dnsName,
      ipv4: peer.ipv4,
      ipv6: peer.ipv6,
      via: peer.via ?? null,
      rttMs: peer.rttMs ?? null,
      lastHandshakeSecondsAgo: peer.lastHandshakeSecondsAgo ?? null,
      handshake: peer.handshake ?? null,
      services: peer.services ?? [],
      ...(peer.userId ? { userId: peer.userId } : {}),
      ...(peer.online === undefined ? {} : { online: peer.online }),
    })),
  });
}

export const emptyStatus = (message: string | null = null): Status =>
  Status.parse({ profiles: [], events: message ? [message] : [] });
