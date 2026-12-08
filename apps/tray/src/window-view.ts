import {
  type ProfileStatus,
  pathKind,
  pathWords,
  profileKeyOf,
  profileName,
  readNotice,
  type Status,
  tunnelWords,
  waveLabel,
} from "@wave/ipc";
import { locale, t, type WindowLabels } from "./messages.ts";
import { type Unreachable, updateNotice } from "./view.ts";

/**
 * What the window shows, derived from the daemon's status.
 *
 * Kept free of any toolkit so the layout can be tested without opening a
 * window -- the GTK and Cocoa sides only turn these rows into widgets.
 */

export interface ConnectionRow {
  /** The control server: what identifies a connection, and what an action names. */
  controlUrl: string;
  /** How it is written in the window -- host and port, the scheme left off. */
  label: string;
  /**
   * The control server the profile is configured for, exactly as written there:
   * scheme, port and path included.
   *
   * The profile's own `controlUrl`, never rebuilt from the label or the key --
   * the label can be the wave's DNS suffix, and the key an id of its own for
   * every second enrolment at a server. It is what tells two waves of the same
   * name, or two servers, apart. Written out whole like a service's address;
   * each backend cuts it to fit and keeps the full text one hover away.
   */
  server: string;
  /** Whether the switch is on. */
  connected: boolean;
  /** On its way up or down, so the switch should not fight the user. */
  busy: boolean;
  /** This device's address in that wave, or why there is none. */
  detail: string;
}

/**
 * A name in the wave that is not a machine: reached through one of them (D11).
 *
 * It sits under the machine that fronts it and nowhere else -- a service has
 * no keys and no tunnel of its own, so there is nothing else to show it
 * against, and a connector without them looks like a machine that joined and
 * then did nothing.
 */
export interface ServiceRow {
  /** Stable across updates, like a machine's. */
  key: string;
  /** What is written on the row: the name under the wave's suffix. */
  label: string;
  /**
   * What clicking it opens, exactly as the control server wrote it.
   *
   * Never assembled here: the scheme belongs to the cluster and the zone to
   * the wave, and both are known only on the server. A view that rebuilt the
   * address would be a fourth spelling of it.
   */
  url: string;
  address: string;
}

export interface MachineRow {
  /** Stable across updates, so a widget can be reused rather than rebuilt. */
  key: string;
  hostname: string;
  address: string;
  /**
   * The fully qualified name, and what the copy button puts on the clipboard.
   *
   * The address would be shorter, but it is the wrong thing to carry away: it
   * is assigned by the wave and can change, while the name keeps pointing at
   * the machine. Pasted into a config or a browser, only one of the two still
   * means something tomorrow.
   */
  dnsName: string;
  path: string;
  online: boolean;
  /** Which wave it belongs to, written short; only shown when there are two. */
  waveLabel: string;
  /**
   * What it answers for besides itself, folded away until it is asked for.
   *
   * A connector brings as many names as the cluster has ingresses, and written
   * out they would push the machines below it out of a card that is 420 points
   * wide. Which of them are open is the window's business, not this view's:
   * the list is rebuilt on every status push, so the state cannot live in a
   * row that only lives a second.
   */
  services: ServiceRow[];
}

export interface WindowView {
  title: string;
  subtitle: string;
  connections: ConnectionRow[];
  machines: MachineRow[];
  /** True once a second wave makes the peer list ambiguous on its own. */
  labelMachines: boolean;
  /** Shown instead of the machine list when there is nothing to show. */
  emptyMachines: string;
  /**
   * The words a backend draws on its own: section headings, the count of
   * services, tooltips. Carried here so that GTK, Cocoa and the Windows card
   * each render what they are given, in the tray's language, instead of each
   * keeping an English copy of its own. Optional only for views built by hand
   * -- the backends' own tests -- which then read English; {@link labelsOf}
   * is the one place that decides that.
   */
  labels?: WindowLabels;
}

/** The labels of a view, English where it brought none. */
export const labelsOf = (view: WindowView): WindowLabels => view.labels ?? t().window;

/** The words for the path, and the RTT behind them only where there is a path to time. */
const describePath = (peer: ProfileStatus["peers"][number]): string => {
  const { kind, text } = pathWords(peer, locale());
  // The key exchange (D17), only where it is post-quantum -- the same rule as
  // `wave status`: a classical tunnel gets no word.
  const pq = peer.handshake === "hybrid" ? ` · ${tunnelWords(locale()).postQuantum}` : "";
  if (kind === "loose" || kind === "idle" || kind === "none") return `${text}${pq}`;
  return peer.rttMs === null ? `${text}${pq}` : `${text} · ${Math.round(peer.rttMs)} ms${pq}`;
};

export function wireguardMeasurementsStale(profile: ProfileStatus, now = Date.now()): boolean {
  return (
    profile.wireguardUpdatedAt === null ||
    (profile.wireguardUpdatedAt !== undefined && now - profile.wireguardUpdatedAt > 10_000)
  );
}

function detailFor(profile: ProfileStatus): string {
  const words = t();
  if (profile.state === "up") {
    const stale = wireguardMeasurementsStale(profile);
    return stale ? words.staleWireguard : (profile.self?.ipv4 ?? words.connected);
  }
  if (profile.state === "waiting-for-approval") return tunnelWords(locale()).waitingInBrowser;
  // A raw error from deeper down, shown as it came.
  if (profile.state === "failed") return readNotice(profile, locale()) ?? words.failed;
  if (profile.state === "starting") return tunnelWords(locale()).connecting;
  return words.notConnected;
}

/** Kept as a name the window's own tests and callers use; one implementation. */
export const hostOf = waveLabel;

export interface WindowState {
  feedback?: string | null;
  unreachable?: Unreachable;
  pending?: ReadonlyMap<string, unknown>;
  errors?: ReadonlyMap<string, { message: string; notice?: import("@wave/ipc").Notice | null }>;
}

export function windowView(status: Status | null, deviceName: string, ui: WindowState = {}): WindowView {
  const profiles = status?.profiles ?? [];
  const up = profiles.filter((profile) => profile.state === "up");

  const connections: ConnectionRow[] = profiles.map((profile) => ({
    // The key is what the switch sends; the name is the wave's own, so two
    // waves at one server do not show as the same row twice.
    controlUrl: profileKeyOf(profile),
    label: profileName(profile),
    server: profile.controlUrl,
    connected: profile.state === "up",
    busy:
      !!ui.unreachable ||
      !!ui.pending?.has(profileKeyOf(profile)) ||
      profile.state === "starting" ||
      profile.state === "waiting-for-approval",
    detail: ui.errors?.has(profileKeyOf(profile))
      ? (readNotice(ui.errors.get(profileKeyOf(profile)) as { message: string }, locale()) ?? t().failed)
      : ui.pending?.has(profileKeyOf(profile))
        ? t().working
        : detailFor(profile),
  }));

  // Peers of every connected wave in one list, the way the design asks for.
  // The wave is named on the row only once there are two, where the same short
  // hostname could otherwise mean two different machines.
  const machines: MachineRow[] = profiles.flatMap((profile) =>
    profile.peers.map((peer) => ({
      key: `${profileKeyOf(profile)}/${peer.dnsName}`,
      hostname: peer.hostname,
      address: peer.ipv4,
      dnsName: peer.dnsName,
      path: describePath(peer),
      online: pathKind(peer) !== "none",
      waveLabel: profileName(profile),
      services: peer.services.map((service) => ({
        key: `${profileKeyOf(profile)}/${service.dnsName}`,
        label: service.dnsName,
        url: service.url,
        address: service.ipv4,
      })),
    })),
  );

  const words = t();
  const state = !status
    ? words.waitingForDaemon
    : profiles.length === 0
      ? words.noWaveYet
      : profiles.length === 1
        ? detailFor(profiles[0] as ProfileStatus)
        : words.wavesConnected(up.length, profiles.length);
  // On the subtitle, which every platform's card already draws: an update is
  // about the device, not about a wave or a machine, and this is the line that
  // speaks for the device. Installing is in the menu.
  const notice = updateNotice(status);
  const connection =
    ui.unreachable === "denied"
      ? words.denied
      : ui.unreachable === "no-daemon"
        ? words.noDaemon
        : words.unreachable;
  const error = ui.errors?.get("device");
  const subtitle = ui.unreachable
    ? `${connection}${status ? ` · ${words.stale}` : ""}`
    : error
      ? (readNotice(error, locale()) ?? words.failed)
      : ui.feedback
        ? ui.feedback
        : notice
          ? `${state} · ${notice.text}`
          : state;

  return {
    title: deviceName,
    subtitle,
    connections,
    machines,
    labelMachines: profiles.length > 1,
    emptyMachines:
      profiles.length === 0 ? words.emptyNoWave : up.length === 0 ? words.emptyOffline : words.emptyAlone,
    labels: words.window,
  };
}
