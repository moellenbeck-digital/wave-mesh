import type { Locale } from "@wave/i18n";

/**
 * What the tray says to the person at this machine, in their language: the
 * menu, the tooltip, the card behind the icon and the update dialog.
 *
 * Log lines stay English, as in the CLI -- they end up in the journal, which
 * is searched and pasted into issues. How a peer is reached comes from
 * `pathWords()` in @wave/ipc instead, because the CLI says the same words.
 *
 * The labels a window backend draws on its own -- section headings, the count
 * of services, tooltips -- are under `window` and travel inside the
 * `WindowView`, so GTK, Cocoa and the Windows card render what they are given
 * rather than each keeping an English copy.
 */

export interface WindowLabels {
  connections: string;
  machines: string;
  /** "2 services", on the row of a machine that has some. */
  services: (count: number) => string;
  showServices: string;
  hideServices: string;
  open: (url: string) => string;
  copy: (text: string) => string;
  /**
   * The copy button's title where there is no symbol to draw -- macOS before
   * 11, which Bun does not run on, so in practice never; the button is 38
   * points wide and a longer word would be clipped.
   */
  copyButton: string;
}

const enWindow: WindowLabels = {
  connections: "CONNECTIONS",
  machines: "MACHINES",
  services: (count: number) => `${count} ${count === 1 ? "service" : "services"}`,
  showServices: "Show services",
  hideServices: "Hide services",
  open: (url: string) => `Open ${url}`,
  copy: (text: string) => `Copy ${text}`,
  copyButton: "Copy",
};

const en = {
  updateConnectionClosed: "Connection closed during the update. Waiting to verify the version after restart.",
  staleWireguard: "WireGuard measurements are out of date",
  copied: (text: string) => `Copied: ${text}`,
  manage: "Manage wave…",
  // ---- view.ts ----
  connected: "connected",
  peersReachable: (reachable: number, total: number) => `${reachable}/${total} peer(s) reachable`,
  wavesConnected: (up: number, total: number) => `${up}/${total} waves connected`,
  denied: "not allowed to use the daemon — log out and back in",
  noDaemon: "the wave service is not running",
  unreachable: "the wave service is not answering",
  waitingForDaemon: "waiting for the daemon",
  noWaveYet: "No wave joined yet",
  deniedGroup: "Your account is in the 'wave' group,",
  deniedSession: "but this session started before that.",
  quit: "Quit the tray icon",
  connect: "Connect",
  disconnect: "Disconnect",
  connectWave: (wave: string) => `Connect ${wave}`,
  disconnectWave: (wave: string) => `Disconnect ${wave}`,
  openWave: (wave: string) => `Open ${wave}`,
  notInAnyWave: "Not in any wave yet",
  joinWith: "Join one with: wave login <control-server-url>",
  installing: (version: string) => `Installing wave ${version}…`,
  available: (version: string) => `wave ${version} is available`,
  updateAt: (version: string, at: string) => `Update to ${version} at ${at}`,
  updateAvailable: (version: string) => `Update to ${version} available`,
  installNow: "Install update now",

  // ---- window-view.ts ----
  failed: "failed",
  working: "Working…",
  stale: "showing the last known state",
  notConnected: "not connected",
  emptyNoWave: "Join a wave to see its machines.",
  emptyOffline: "Connect to see the machines in this wave.",
  emptyAlone: "No other machines in this wave yet.",
  window: enWindow,

  // ---- prompt.ts ----
  promptTitle: "wave update",
  promptBody: (available: string, current: string, when: string | null) =>
    `wave ${available} is available (this device runs ${current}).` +
    (when ? ` It installs by itself at ${when}.` : "") +
    "\n\nInstall it now? The tunnels drop for a few seconds while the service restarts.",
  promptInstall: "Install now",
  promptLater: "Later",

  // ---- filedrop.ts (#230) ----
  sendFile: "Send file…",
  receiveBlocked: "Files cannot be received…",
  receiveBlockedWhy: (tool: string) =>
    `The firewall of this device (${tool}) blocks files that others send to it. This command, run in a terminal, lets them in, only from your waves:`,
  filedrop: {
    cancel: "Cancel",
    pickFileTitle: "Choose the file to send",
    pickTargetTitle: "Send file",
    pickTargetBody: (what: string) => `Which device should get ${what}?`,
    offlineMark: "offline",
    noTargets: "No other device is reachable in your waves, so there is nobody to send to.",
    noDaemon: "wave is not running, so there is no wave to send through.",
    noDialog:
      "No file dialog is available here. Install zenity (or kdialog) so wave can ask what to send and to whom.",
    incomingTitle: (from: string) => `File from ${from}`,
    incomingBody: (name: string, size: string, from: string) =>
      `${from} wants to send you ${name} (${size}). It would be saved in your Downloads folder.`,
    accept: "Accept",
    decline: "Decline",
    sending: (what: string, to: string) => `Sending ${what} to ${to}…`,
    sent: (what: string, to: string) => `${what} was sent to ${to}.`,
    received: (name: string, from: string) => `${name} from ${from} is in your Downloads folder.`,
    receiveFailed: (name: string, from: string) => `Receiving ${name} from ${from} failed.`,
    receiveNoSpace: (name: string) => `There is not enough space in Downloads for ${name}.`,
    titleOk: "wave: file sent",
    titleReceived: "wave: file received",
    titleFailed: "wave: file not sent",
    files: (count: number) => `${count} files`,
    failure: {
      declined: (what: string, to: string) => `${to} declined ${what}.`,
      timeout: (what: string, to: string) => `${to} did not answer in time, so ${what} counts as declined.`,
      offline: (_what: string, to: string) => `${to} is offline.`,
      unreachable: (_what: string, to: string) =>
        `${to} cannot be reached: it is offline, a firewall there blocks files, or the access rules of the wave do not let you reach it.`,
      noReceiver: (_what: string, to: string) =>
        `${to} is online, but the wave tray is not running there, so nothing can receive the file.`,
      unknownPeer: (_what: string, to: string) => `${to} does not know this device in its wave.`,
      busy: (_what: string, to: string) => `${to} is receiving other files right now. Try again in a moment.`,
      noSpace: (what: string, to: string) => `${to} has no room for ${what}.`,
      notAFile: (what: string) => `${what} is not a file that can be sent.`,
      changed: (what: string) => `${what} changed while it was being sent.`,
      failed: (what: string, to: string, detail: string) =>
        `Sending ${what} to ${to} failed${detail ? ` (${detail})` : ""}.`,
    },
  },

  // ---- backend.ts, window.ts, index.ts ----
  noTrayBackend: (platform: string) =>
    `wave has no tray backend for ${platform} yet. ` +
    "The tunnel itself is unaffected: use `wave status` or `wave up`.",
  noWindowBackend: (platform: string) =>
    `wave has no tray window for ${platform} yet. ` +
    "The icon and its menu still work, and so does `wave status`.",
  menuStillThere: "Everything is still in the icon's menu: open it with the right button.",
};

// Short on purpose: a tray menu is narrow, and the web pages already address
// the reader with "du" and say "der Wave".
const de: typeof en = {
  updateConnectionClosed:
    "Verbindung beim Update beendet. Die Version muss nach dem Neustart noch bestätigt werden.",
  staleWireguard: "WireGuard-Messwerte sind veraltet",
  copied: (text: string) => `Kopiert: ${text}`,
  manage: "Wave verwalten…",
  connected: "verbunden",
  peersReachable: (reachable, total) => `${reachable}/${total} Geräte erreichbar`,
  wavesConnected: (up, total) => `${up}/${total} Waves verbunden`,
  denied: "kein Zugriff auf den Dienst — einmal ab- und wieder anmelden",
  noDaemon: "der wave-Dienst läuft nicht",
  unreachable: "der wave-Dienst antwortet nicht",
  waitingForDaemon: "warte auf den Dienst",
  noWaveYet: "Noch keinem Wave beigetreten",
  deniedGroup: "Dein Konto ist in der Gruppe 'wave',",
  deniedSession: "aber diese Sitzung ist älter.",
  quit: "Tray-Symbol beenden",
  connect: "Verbinden",
  disconnect: "Trennen",
  connectWave: (wave) => `${wave} verbinden`,
  disconnectWave: (wave) => `${wave} trennen`,
  openWave: (wave) => `${wave} öffnen`,
  notInAnyWave: "Noch in keinem Wave",
  joinWith: "Beitreten mit: wave login <control-server-url>",
  installing: (version) => `Installiere wave ${version}…`,
  available: (version) => `wave ${version} ist verfügbar`,
  updateAt: (version, at) => `Update auf ${version} um ${at}`,
  updateAvailable: (version) => `Update auf ${version} verfügbar`,
  installNow: "Update jetzt installieren",

  failed: "fehlgeschlagen",
  working: "Wird ausgeführt…",
  stale: "zeigt den zuletzt bekannten Stand",
  notConnected: "nicht verbunden",
  // About as long as the English: the Windows card draws this on one line of
  // a fixed width and ellipsises the rest.
  emptyNoWave: "Tritt einem Wave bei, um Maschinen zu sehen.",
  emptyOffline: "Verbinde dich, um seine Maschinen zu sehen.",
  emptyAlone: "Noch keine anderen Maschinen in diesem Wave.",
  window: {
    connections: "VERBINDUNGEN",
    machines: "MASCHINEN",
    services: (count) => `${count} ${count === 1 ? "Dienst" : "Dienste"}`,
    showServices: "Dienste zeigen",
    hideServices: "Dienste ausblenden",
    open: (url) => `${url} öffnen`,
    copy: (text) => `${text} kopieren`,
    copyButton: "Kopieren",
  },

  promptTitle: "wave-Update",
  promptBody: (available, current, when) =>
    `wave ${available} ist verfügbar (dieses Gerät hat ${current}).` +
    (when ? ` Es installiert sich um ${when} von selbst.` : "") +
    "\n\nJetzt installieren? Die Tunnel sind für ein paar Sekunden weg, während der Dienst neu startet.",
  promptInstall: "Jetzt installieren",
  promptLater: "Später",

  sendFile: "Datei senden…",
  receiveBlocked: "Dateiempfang blockiert…",
  receiveBlockedWhy: (tool: string) =>
    `Die Firewall dieses Geräts (${tool}) blockt Dateien, die andere ihm senden. Dieser Befehl lässt sie im Terminal durch, nur aus deinen Waves:`,
  filedrop: {
    cancel: "Abbrechen",
    pickFileTitle: "Datei zum Senden wählen",
    pickTargetTitle: "Datei senden",
    pickTargetBody: (what: string) => `Welches Gerät soll ${what} bekommen?`,
    offlineMark: "offline",
    noTargets: "In deinen Waves ist kein anderes Gerät erreichbar, es gibt also niemanden zum Senden.",
    noDaemon: "wave läuft nicht, es gibt also kein Wave zum Senden.",
    noDialog:
      "Hier gibt es keinen Dateidialog. Installiere zenity (oder kdialog), damit wave nach Datei und Gerät fragen kann.",
    incomingTitle: (from: string) => `Datei von ${from}`,
    incomingBody: (name: string, size: string, from: string) =>
      `${from} möchte dir ${name} (${size}) schicken. Sie würde in deinem Downloads-Ordner gespeichert.`,
    accept: "Annehmen",
    decline: "Ablehnen",
    sending: (what: string, to: string) => `${what} wird an ${to} gesendet…`,
    sent: (what: string, to: string) => `${what} wurde an ${to} gesendet.`,
    received: (name: string, from: string) => `${name} von ${from} liegt in deinem Downloads-Ordner.`,
    receiveFailed: (name: string, from: string) => `${name} von ${from} konnte nicht empfangen werden.`,
    receiveNoSpace: (name: string) => `Im Downloads-Ordner ist nicht genug Platz für ${name}.`,
    titleOk: "wave: Datei gesendet",
    titleReceived: "wave: Datei erhalten",
    titleFailed: "wave: Datei nicht gesendet",
    files: (count: number) => `${count} Dateien`,
    failure: {
      declined: (what: string, to: string) => `${to} hat ${what} abgelehnt.`,
      timeout: (what: string, to: string) =>
        `${to} hat nicht rechtzeitig geantwortet, daher gilt ${what} als abgelehnt.`,
      offline: (_what: string, to: string) => `${to} ist offline.`,
      unreachable: (_what: string, to: string) =>
        `${to} ist nicht erreichbar: offline, eine Firewall dort blockt Dateien, oder die Zugriffsregeln des Waves erlauben dir den Zugriff nicht.`,
      noReceiver: (_what: string, to: string) =>
        `${to} ist online, aber dort läuft das wave-Tray nicht, also kann niemand die Datei annehmen.`,
      unknownPeer: (_what: string, to: string) => `${to} kennt dieses Gerät in seinem Wave nicht.`,
      busy: (_what: string, to: string) =>
        `${to} empfängt gerade andere Dateien. Versuche es gleich noch einmal.`,
      noSpace: (what: string, to: string) => `${to} hat keinen Platz für ${what}.`,
      notAFile: (what: string) => `${what} ist keine Datei, die sich senden lässt.`,
      changed: (what: string) => `${what} hat sich während des Sendens geändert.`,
      failed: (what: string, to: string, detail: string) =>
        `${what} konnte nicht an ${to} gesendet werden${detail ? ` (${detail})` : ""}.`,
    },
  },

  noTrayBackend: (platform) =>
    `wave hat für ${platform} noch kein Tray-Symbol. ` +
    "Der Tunnel selbst ist davon unberührt: `wave status` oder `wave up` gehen weiter.",
  noWindowBackend: (platform) =>
    `wave hat für ${platform} noch kein Tray-Fenster. ` +
    "Das Symbol und sein Menü funktionieren weiter, `wave status` auch.",
  menuStillThere: "Alles steht weiter im Menü des Symbols: mit der rechten Maustaste öffnen.",
};

let current: Locale = "en";

/**
 * Set once, by the tray at start, from the session's language. Everything else
 * reads it through {@link t}; tests never set it and so read English, which is
 * what they assert.
 */
export function setLocale(locale: Locale): void {
  current = locale;
}

export const locale = (): Locale => current;

// Not `satisfies Messages`: the window labels are an object, which the generic
// shape has no room for. `typeof en` on the German catalog keeps the two in step.
const catalogs: Record<Locale, typeof en> = { en, de };

export const t = (): typeof en => catalogs[current];
