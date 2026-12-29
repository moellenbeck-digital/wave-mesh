import { intlTag } from "@wave/i18n";
import {
  type ProfileStatus,
  pathWords,
  profileKeyOf,
  profileName,
  readNotice,
  receiveBlock,
  type Status,
  tunnelWords,
  waveLabel,
} from "@wave/ipc";
import type { IconState } from "./icon.ts";
import type { MenuEntry } from "./menu.ts";
import { locale, t } from "./messages.ts";

/** What the tray shows, derived from the daemon's status. Pure, so testable. */

export const Ids = {
  header: 1,
  /** Only for the case where no wave is enrolled and there is nothing to ask. */
  /** The two lines shown when this device has joined nothing. */
  empty: 12,
  quit: 13,
  /** "Send file…" (#230); there only while a wave is up. */
  sendFile: 14,
  /** Files sent here are dropped by this machine's firewall. */
  receiveBlocked: 15,
  /** What self-updating has to say (D13): a line, and the button under it. */
  updateInfo: 20,
  update: 21,
  /** Why this copy cannot install it, when it cannot. */
  updateWhy: 22,
  /**
   * A device can be in several waves, so each gets a block of ids. A block is
   * wider than any wave will ever be, which is what lets {@link actionForId}
   * read a profile back out of an id.
   */
  profileBase: 1000,
  profileStride: 1000,
} as const;

/** Fixed positions inside a profile's block. */
const Offset = { toggle: 0, heading: 1, open: 2, peersFrom: 10 } as const;

export const toggleId = (index: number): number => Ids.profileBase + index * Ids.profileStride;
const idFor = (index: number, offset: number): number => toggleId(index) + offset;

export type Action =
  | { kind: "quit" }
  /** Install the offered update now; which one is the daemon's decision. */
  | { kind: "update" }
  /** Pick a file and a device and send it (#230). */
  | { kind: "send-file" }
  /** Show why no files arrive here, and the command against it. */
  | { kind: "receive-blocked" }
  /** The address is carried along: the daemon knows it, the tray should not guess. */
  | { kind: "open"; url: string }
  | { kind: "connect"; controlUrl: string }
  | { kind: "disconnect"; controlUrl: string };

/** Sending needs a wave that is up: that is where the devices to send to are. */
export const canSendFiles = (status: Status | null): boolean =>
  !!status?.profiles.some((profile) => profile.state === "up");

/** Sending, and right under it that receiving does not work, where it does not. */
const fileEntries = (status: Status | null): MenuEntry[] =>
  canSendFiles(status)
    ? [
        { id: Ids.sendFile, label: t().sendFile },
        ...(receiveBlock(status) ? [{ id: Ids.receiveBlocked, label: t().receiveBlocked }] : []),
      ]
    : [];

/** Turns a clicked menu id back into something to ask the daemon for. */
export function actionForId(status: Status | null, id: number): Action | null {
  if (id === Ids.quit) return { kind: "quit" };
  if (id === Ids.update) return status?.daemon?.update?.available ? { kind: "update" } : null;
  if (id === Ids.sendFile) return canSendFiles(status) ? { kind: "send-file" } : null;
  if (id === Ids.receiveBlocked) return receiveBlock(status) ? { kind: "receive-blocked" } : null;
  if (id < Ids.profileBase) return null;

  const index = Math.floor((id - Ids.profileBase) / Ids.profileStride);
  const offset = (id - Ids.profileBase) % Ids.profileStride;
  const profile = status?.profiles[index];
  if (!profile) return null;

  if (offset === Offset.open) {
    // Whichever server this wave actually enrolled with -- not whatever the
    // environment happened to be set to when the tray was started.
    return profile.controlUrl ? { kind: "open", url: profile.controlUrl } : null;
  }
  if (offset !== Offset.toggle) return null;
  // By its key, not its server: with several waves at one server, the
  // address would switch the first of them, whichever row was clicked.
  return profile.state === "up"
    ? { kind: "disconnect", controlUrl: profileKeyOf(profile) }
    : { kind: "connect", controlUrl: profileKeyOf(profile) };
}

/** The icon says the best of what is going on: any wave up counts as up. */
export const iconFor = (status: Status | null): IconState => {
  if (!status || status.profiles.length === 0) return "off";
  if (status.profiles.some((profile) => profile.state === "up")) return "connected";
  const busy = status.profiles.some(
    (profile) => profile.state === "starting" || profile.state === "waiting-for-approval",
  );
  return busy ? "connecting" : "off";
};

/** Why the daemon is out of reach, when it is. */
export type Unreachable = "no-daemon" | "denied" | "unreachable" | null;

const describeProfile = (profile: ProfileStatus): string => {
  if (profile.state === "up") {
    const reachable = profile.peers.filter((peer) => peer.via !== null).length;
    return `${profile.self?.ipv4 ?? t().connected} — ${t().peersReachable(reachable, profile.peers.length)}`;
  }
  if (profile.state === "waiting-for-approval") return tunnelWords(locale()).waitingInBrowser;
  // A raw error from deeper down, said as it came; translating it would mean guessing.
  return profile.message ?? profile.state;
};

/**
 * What there is to say about an update, if anything (D13). Shared by the
 * tooltip, the menu and the window, so the three cannot word it differently.
 */
export function updateNotice(
  status: Status | null,
): { text: string; installable: boolean; reason?: string } | null {
  const update = status?.daemon?.update;
  if (!update?.available) return null;
  const words = t();
  if (update.state === "installing") return { text: words.installing(update.available), installable: false };
  // Only shown: this copy does not update itself (a development build, or a
  // package manager owns it), so a button would only produce an error. Why
  // not is the daemon's to say -- as a notice, so it reads in this session's
  // language rather than the daemon's, which has none.
  if (update.state === "unavailable") {
    const reason = readNotice(update, locale());
    return { text: words.available(update.available), installable: false, ...(reason ? { reason } : {}) };
  }
  if (update.state === "scheduled" && update.scheduledAt) {
    const at = new Date(update.scheduledAt).toLocaleTimeString(intlTag(locale()), {
      hour: "2-digit",
      minute: "2-digit",
    });
    return { text: words.updateAt(update.available, at), installable: true };
  }
  return { text: words.updateAvailable(update.available), installable: true };
}

export function tooltipFor(status: Status | null, unreachable: Unreachable = null): string {
  const base = tooltipBase(status, unreachable);
  const notice = updateNotice(status);
  return notice ? `${base} · ${notice.text}` : base;
}

function tooltipBase(status: Status | null, unreachable: Unreachable): string {
  if (!status) {
    if (unreachable === "denied") return t().denied;
    if (unreachable === "no-daemon") return t().noDaemon;
    if (unreachable === "unreachable") return t().unreachable;
    return t().waitingForDaemon;
  }
  if (status.profiles.length === 0) return t().noWaveYet;
  const first = status.profiles[0];
  if (status.profiles.length === 1 && first) return describeProfile(first);

  const up = status.profiles.filter((profile) => profile.state === "up").length;
  return t().wavesConnected(up, status.profiles.length);
}

/** The menu shows no RTT: a label that changes every second is one nobody can read. */
const describePath = (peer: ProfileStatus["peers"][number]): string => pathWords(peer, locale()).text;

/**
 * What stands above the waves where there is a management window: opening it,
 * sending a file while a wave is up, and the settings. {@link menuFor} leaves
 * the file entry out of its compact form, so it is there once.
 */
export function managementEntries(status: Status | null, open: MenuEntry, settings: MenuEntry): MenuEntry[] {
  return [open, ...fileEntries(status), settings];
}

export function menuFor(
  status: Status | null,
  options: { unreachable?: Unreachable; compact?: boolean } = {},
): MenuEntry[] {
  const words = t();
  const entries: MenuEntry[] = [
    { id: Ids.header, label: tooltipFor(status, options.unreachable ?? null), enabled: false },
    { id: 2, separator: true },
  ];

  // Nothing here can act on a tunnel while the socket is out of reach, so say
  // what to do about it instead of offering buttons that do nothing.
  if (!status && options.unreachable === "denied") {
    entries.push(
      { id: Ids.profileBase, label: words.deniedGroup, enabled: false },
      { id: Ids.profileBase + 1, label: words.deniedSession, enabled: false },
      { id: 3, separator: true },
      { id: Ids.quit, label: words.quit },
    );
    return entries;
  }

  const profiles = status?.profiles ?? [];
  const named = profiles.length > 1;

  profiles.forEach((profile, index) => {
    // With one wave its name would only repeat the header.
    if (named || options.compact) {
      entries.push({
        id: idFor(index, Offset.heading),
        label: `${profileName(profile)} — ${describeProfile(profile)}`,
        enabled: false,
      });
    }
    if (!options.compact)
      profile.peers.forEach((peer, peerIndex) => {
        entries.push({
          id: idFor(index, Offset.peersFrom + peerIndex),
          label: `${named ? "   " : ""}${peer.hostname}  ${peer.ipv4}  ${describePath(peer)}`,
          enabled: false,
        });
      });
    entries.push({
      id: toggleId(index),
      label:
        profile.state === "up"
          ? named
            ? words.disconnectWave(profileName(profile))
            : words.disconnect
          : named
            ? words.connectWave(profileName(profile))
            : words.connect,
    });
    // Naming the host rather than "the control server": with two waves the
    // labels would otherwise be identical, and it is the one place the address
    // is worth seeing.
    if (profile.controlUrl && !options.compact) {
      entries.push({ id: idFor(index, Offset.open), label: words.openWave(waveLabel(profile.controlUrl)) });
    }
    entries.push({ id: idFor(index, Ids.profileStride - 1), separator: true });
  });

  if (profiles.length === 0) {
    // Two different silences. Having asked the daemon and been told nothing is
    // joined, "Connect" would be a lie -- there is nothing to connect to until
    // `wave login` has run, and joining is not the tray's job. Not having
    // heard from the daemon at all says nothing about what this device joined,
    // so the button stays and the click is what finds out.
    if (status) {
      entries.push(
        { id: Ids.empty, label: words.notInAnyWave, enabled: false },
        { id: Ids.empty + 1, label: words.joinWith, enabled: false },
        { id: 3, separator: true },
      );
    } else {
      entries.push({ id: toggleId(0), label: words.connect }, { id: 3, separator: true });
    }
  }

  // About the device, not one wave: the choice of wave is the choice of target.
  if (canSendFiles(status) && !options.compact) {
    entries.push(...fileEntries(status), { id: Ids.sendFile + 100, separator: true });
  }

  // Last before Quit: it concerns the device, not any one wave.
  const notice = updateNotice(status);
  if (notice) {
    entries.push({ id: Ids.updateInfo, label: notice.text, enabled: false });
    // Where there is no button, the line under it says why -- the menu is the
    // one place with room for that; the tooltip and the card keep it short.
    if (notice.reason) entries.push({ id: Ids.updateWhy, label: notice.reason, enabled: false });
    if (notice.installable) entries.push({ id: Ids.update, label: words.installNow });
    entries.push({ id: Ids.updateInfo + 100, separator: true });
  }

  entries.push({ id: Ids.quit, label: words.quit });
  return entries;
}
