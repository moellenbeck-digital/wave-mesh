import type { Locale } from "@wave/i18n";
import {
  type ConnectFailure,
  type ProfileStatus,
  pathKind,
  pathWords,
  profileKeyOf,
  profileName,
  readNotice,
  type Status,
  tunnelWords,
} from "@wave/ipc";
import palette from "../../../design/product-colors.json";
import { wordmarkDarkPng, wordmarkLightPng } from "../../tray/src/wordmark-data.ts";
import { workspaceScript } from "./dsm-ui-script.ts";
import { workspaceStyle } from "./dsm-ui-style.ts";

/**
 * What the page in DSM shows: the page itself, and the part of it that is
 * the daemon's status, drawn here on the NAS and swapped in by the page.
 *
 * Drawn on the server rather than in the browser because the words are
 * already here -- the catalogue below, `pathWords()`, the notices -- and a
 * second copy of them in JavaScript would be the place a language goes
 * missing. The page's own script does three things: fetch DSM's token, ask
 * for this fragment, and send the three actions. Nothing it shows is
 * assembled in the browser.
 */

const en = {
  subtitle: "This DiskStation",
  serviceTitle: "Services",
  shares: "DiskStation shares",
  identity: "Connection & identity",
  certificates: "Certificates",
  diagnosis: "Diagnostics",
  settings: "Settings",
  refresh: "Refresh",
  search: "Find services or devices",
  open: "Open",
  connected: "Connected",
  private: "Private in the wave",
  public: "Public via pier",
  name: "Name",
  target: "Local address",
  add: "Share service",
  publish: "Review publication",
  stop: "Stop sharing",
  probe: "Test local target",
  copy: "Copy address",
  copied: "Address copied",
  privateHint: "Share a service running on this DiskStation. Access follows the wave’s permissions.",
  publicHint:
    "A pier makes this service reachable from the internet. Its own authentication remains your responsibility.",
  browserHint:
    "Opening a service uses this browser’s device. It needs its own wave connection and permission.",
  pathHint: "Path and latency describe the connection to the device, not the application’s availability.",
  noServices: "No services in this wave yet.",
  emptySearch: "No matching services or devices.",
  noShares: "No local services shared yet.",
  noCertificates: "No certificates for this wave yet.",
  certName: "Certificate name (optional)",
  certAction: "Request / renew certificate",
  certHint:
    "Leave the name empty for this device. Keys stay on the DiskStation; renewal runs automatically. Assign certificates to DSM services in DSM.",
  renew: "Renewal",
  expires: "Expires",
  events: "Connection overview",
  directLabel: "Direct",
  relayLabel: "Relay",
  idleLabel: "Idle / no measured path",
  noEvents: "No events yet.",
  details: "Technical log",
  disconnectHint:
    "Disconnect keeps your keys. Removing the wave deletes the local enrolment and requires approval to join again.",
  manage: "Manage wave in browser",
  autoUpdate: "Automatic updates",
  install: "Install offered update",
  save: "Save",
  on: "On",
  off: "Off",
  updateHint: "Updates apply to this DiskStation. Only releases verified by the daemon can be installed.",
  saved: "Saved",
  invalid: "Check the entered values.",
  busy: "Working…",
  confirmStop: "Stop sharing this service?",
  confirmPublish:
    "Publish {name} via the pier? Target: {target}. The service will be reachable from the internet.",
  confirmInstall: "Install the offered update now? Wave connections will briefly restart.",
  pierUnavailable: "The pier is not configured or this device has no publishing permission.",
  pendingDns: "Certificate issuance is waiting for these DNS records:",
  fresh: "Status updated",
  waiting: "Waiting for a connection",
  thisWave: "This wave",
  thisDevice: "This DiskStation",
  stateLabels: {
    listening: "Listening",
    "not-advertised": "Not advertised",
    failed: "Failed",
    "tunnel-down": "Tunnel disconnected",
    "no-certificate": "Certificate missing",
    "certificate-expired": "Certificate expired",
    "no-address": "Address missing",
    removed: "Removed",
    unmapped: "No local target",
    "not-claimed": "Not published",
    reachable: "Reachable",
    unreachable: "Unreachable",
  },
  waves: "Waves",
  devices: "Devices",
  join: "Join a wave",
  controlUrl: "Control server",
  joinHint:
    "The address of the wave's control server. Approving this DiskStation happens in your browser, signed in to that server.",
  signIn: "Sign in",
  signingIn: "Signing in…",
  connect: "Connect",
  disconnect: "Disconnect",
  remove: "Remove from this device",
  confirmRemove:
    "Remove {name} from this DiskStation? This deletes its local keys and disconnects this device from the wave.",
  approve: "Approve in the browser",
  approveHint: "Open the link, sign in and approve this DiskStation. This page notices by itself.",
  loading: "Asking the wave service…",
  noWave: "This DiskStation is not in a wave yet. Join one below.",
  noDevicesYet: "The devices show once a wave is connected.",
  alone: "No other device in this wave yet.",
  notConnected: "not connected",
  failed: "could not connect",
  services: (count: number) => (count === 1 ? "1 service" : `${count} services`),
  noDaemon:
    "The wave service is not set up on this DiskStation yet. It needs root once: over SSH with sudo /var/packages/wave/scripts/setup, or as a task in the Task Scheduler that runs the same script as root.",
  denied:
    "This page may not talk to the wave service. Run the setup once more (sudo /var/packages/wave/scripts/setup) -- only a setup from this version on lets the page in.",
  unreachable: "The wave service does not answer. Is it running? (systemctl status wave)",
  notSignedIn: "Your DSM session could not be confirmed. Open wave again from DSM's main menu.",
  notAdmin: "Only administrators of this DiskStation can manage wave.",
  notAControlUrl: (typed: string) => `“${typed}” is not the address of a control server.`,
  stale: "Lost touch with the wave service -- this is how things stood before.",
  loginNoProgress: "The wave service has not started signing in. Please try again.",
  certificateFailure: (url: string) =>
    `The TLS certificate at ${url} could not be verified. Check the control server address and its certificate.`,
  version: (version: string) => `wavemesh ${version}`,
};

const de: typeof en = {
  subtitle: "Diese DiskStation",
  serviceTitle: "Dienste",
  shares: "Freigaben dieser DiskStation",
  identity: "Verbindung & Identität",
  certificates: "Zertifikate",
  diagnosis: "Diagnose",
  settings: "Einstellungen",
  refresh: "Aktualisieren",
  search: "Dienste oder Geräte suchen",
  open: "Öffnen",
  connected: "Verbunden",
  private: "Privat im Wave",
  public: "Öffentlich über Pier",
  name: "Name",
  target: "Lokale Adresse",
  add: "Dienst freigeben",
  publish: "Veröffentlichung prüfen",
  stop: "Freigabe beenden",
  probe: "Lokales Ziel prüfen",
  copy: "Adresse kopieren",
  copied: "Adresse kopiert",
  privateHint:
    "Gib einen Dienst auf dieser DiskStation frei. Der Zugriff folgt den Berechtigungen des Waves.",
  publicHint:
    "Ein Pier macht diesen Dienst aus dem Internet erreichbar. Eine Anmeldung muss der Dienst selbst verlangen.",
  browserHint:
    "Öffnen verwendet das Gerät dieses Browsers. Es braucht eine eigene Wave-Verbindung und Berechtigung.",
  pathHint:
    "Verbindungsweg und Latenz beschreiben die Verbindung zum Gerät, nicht die Erreichbarkeit der Anwendung.",
  noServices: "In diesem Wave gibt es noch keine Dienste.",
  emptySearch: "Keine passenden Dienste oder Geräte.",
  noShares: "Noch keine lokalen Dienste freigegeben.",
  noCertificates: "Noch keine Zertifikate für diesen Wave.",
  certName: "Zertifikatsname (optional)",
  certAction: "Zertifikat anfordern / erneuern",
  certHint:
    "Lass den Namen für dieses Gerät leer. Schlüssel bleiben auf der DiskStation; Erneuerungen laufen automatisch. Die Zuordnung zu DSM-Diensten erfolgt in DSM.",
  renew: "Erneuerung",
  expires: "Gültig bis",
  events: "Verbindungsübersicht",
  directLabel: "Direkt",
  relayLabel: "Relay",
  idleLabel: "Ruhend / kein gemessener Pfad",
  noEvents: "Noch keine Ereignisse.",
  details: "Technisches Protokoll",
  disconnectHint:
    "Trennen behält deine Schlüssel. Entfernen löscht die lokale Anmeldung; zum erneuten Beitreten brauchst du wieder eine Freigabe.",
  manage: "Wave im Browser verwalten",
  autoUpdate: "Automatische Updates",
  install: "Angebotenes Update installieren",
  save: "Speichern",
  on: "Ein",
  off: "Aus",
  updateHint: "Updates gelten für diese DiskStation. Installiert werden nur vom Daemon geprüfte Releases.",
  saved: "Gespeichert",
  invalid: "Prüfe die eingegebenen Werte.",
  busy: "Wird ausgeführt…",
  confirmStop: "Diese Freigabe beenden?",
  confirmPublish:
    "{name} über den Pier veröffentlichen? Ziel: {target}. Der Dienst wird aus dem Internet erreichbar.",
  confirmInstall:
    "Das angebotene Update jetzt installieren? Die Wave-Verbindungen werden kurz neu gestartet.",
  pierUnavailable: "Der Pier ist nicht eingerichtet oder dieses Gerät darf nicht veröffentlichen.",
  pendingDns: "Die Zertifikatsausstellung wartet auf diese DNS-Einträge:",
  fresh: "Status aktualisiert",
  waiting: "Wartet auf eine Verbindung",
  thisWave: "Dieser Wave",
  thisDevice: "Diese DiskStation",
  stateLabels: {
    listening: "Lauscht",
    "not-advertised": "Nicht angekündigt",
    failed: "Fehlgeschlagen",
    "tunnel-down": "Tunnel getrennt",
    "no-certificate": "Zertifikat fehlt",
    "certificate-expired": "Zertifikat abgelaufen",
    "no-address": "Adresse fehlt",
    removed: "Entfernt",
    unmapped: "Kein lokales Ziel",
    "not-claimed": "Nicht veröffentlicht",
    reachable: "Erreichbar",
    unreachable: "Nicht erreichbar",
  },
  waves: "Waves",
  devices: "Geräte",
  join: "Einem Wave beitreten",
  controlUrl: "Control-Server",
  joinHint:
    "Die Adresse des Control-Servers des Waves. Freigegeben wird die DiskStation danach in deinem Browser, angemeldet an diesem Server.",
  signIn: "Anmelden",
  signingIn: "Melde an…",
  connect: "Verbinden",
  disconnect: "Trennen",
  remove: "Von diesem Gerät entfernen",
  confirmRemove:
    "{name} von dieser DiskStation entfernen? Die lokalen Schlüssel werden gelöscht und dieses Gerät verlässt den Wave.",
  approve: "Im Browser freigeben",
  approveHint: "Öffne den Link, melde dich an und gib die DiskStation frei. Diese Seite merkt es von selbst.",
  loading: "Frage den wave-Dienst…",
  noWave: "Diese DiskStation ist noch in keinem Wave. Tritt unten einem bei.",
  noDevicesYet: "Die Geräte erscheinen, sobald ein Wave verbunden ist.",
  alone: "Noch kein anderes Gerät in diesem Wave.",
  notConnected: "nicht verbunden",
  failed: "Verbindung gescheitert",
  services: (count) => (count === 1 ? "1 Dienst" : `${count} Dienste`),
  noDaemon:
    "Der wave-Dienst ist auf dieser DiskStation noch nicht eingerichtet. Dafür braucht es einmal root: per SSH mit sudo /var/packages/wave/scripts/setup, oder als Aufgabe im Aufgabenplaner, die dasselbe Skript als root ausführt.",
  denied:
    "Diese Seite darf nicht mit dem wave-Dienst sprechen. Führe das Setup noch einmal aus (sudo /var/packages/wave/scripts/setup) -- erst ein Setup ab dieser Version lässt die Seite herein.",
  unreachable: "Der wave-Dienst antwortet nicht. Läuft er? (systemctl status wave)",
  notSignedIn:
    "Deine DSM-Sitzung ließ sich nicht bestätigen. Öffne wave noch einmal aus dem Hauptmenü von DSM.",
  notAdmin: "Nur Administratoren dieser DiskStation können wave verwalten.",
  notAControlUrl: (typed) => `„${typed}“ ist keine Adresse eines Control-Servers.`,
  stale: "Keine Verbindung zum wave-Dienst -- so stand es zuletzt.",
  loginNoProgress: "Der wave-Dienst hat die Anmeldung noch nicht gestartet. Bitte versuche es erneut.",
  certificateFailure: (url) =>
    `Das TLS-Zertifikat unter ${url} konnte nicht geprüft werden. Prüfe die Adresse und das Zertifikat des Control-Servers.`,
  version: (version) => `wavemesh ${version}`,
};

export type UiText = typeof en;
export const uiText = (locale: Locale): UiText => (locale === "de" ? de : en);

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/** Everything that came from a server or a person goes through here before it is HTML. */
export const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (char) => ESCAPES[char] ?? char);

/**
 * A link only to http and https. The addresses come from a control server, and
 * a `javascript:` URL in an href would run on DSM's origin with the
 * administrator's session -- the one thing this page must never hand out.
 */
export function safeHref(url: string): string | null {
  try {
    const parsed = new URL(url);
    return !parsed.username &&
      !parsed.password &&
      (parsed.protocol === "https:" || parsed.protocol === "http:")
      ? parsed.href
      : null;
  } catch {
    return null;
  }
}

const link = (url: string, text: string, className: string): string => {
  const href = safeHref(url);
  const label = escapeHtml(text);
  return href
    ? `<a class="${className}" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${label}</a>`
    : `<span class="${className}">${label}</span>`;
};

/** The same words as the tray's window: the path, and the RTT only where there is a path to time. */
function describePath(peer: ProfileStatus["peers"][number], locale: Locale): string {
  const { kind, text } = pathWords(peer, locale);
  if (kind === "loose" || kind === "idle" || kind === "none") return text;
  return peer.rttMs === null ? text : `${text} · ${Math.round(peer.rttMs)} ms`;
}

export function profileProblem(profile: ProfileStatus, locale: Locale): string | null {
  if (profile.state === "starting" && profile.notice) return readNotice(profile, locale);
  if (profile.state !== "failed") return null;
  // A refusal with its own words (the free device limit) comes in the reader's language.
  if (profile.notice) return readNotice(profile, locale);
  const message = profile.message;
  if (message && /certificate|x509|SSL|TLS|ALTNAME/i.test(message)) {
    return uiText(locale).certificateFailure(profile.controlUrl);
  }
  return message ?? uiText(locale).failed;
}

function waveDetail(profile: ProfileStatus, locale: Locale): string {
  const text = uiText(locale);
  if (profile.state === "up") {
    return profile.self ? `${profile.self.ipv4} · ${profile.self.dnsName}` : (profile.dnsSuffix ?? "");
  }
  if (profile.state === "waiting-for-approval") return tunnelWords(locale).waitingInBrowser;
  if (profile.state === "starting") return profileProblem(profile, locale) ?? tunnelWords(locale).connecting;
  // A raw reason from deeper down, shown as it came.
  if (profile.state === "failed") return profileProblem(profile, locale) ?? text.failed;
  return text.notConnected;
}

const e = escapeHtml;
const button = (action: string, id: string, label: string, name = "") =>
  `<button class="btn secondary" type="button" data-action="${action}" data-id="${e(id)}" data-name="${e(name)}">${e(label)}</button>`;
const pane = (name: string, body: string) => `<section data-pane="${name}" hidden>${body}</section>`;

/** Complete snapshots, scoped by profile. The browser retains selection and search. */
export function statusFragment(status: Status, locale: Locale): string {
  const t = uiText(locale);
  const profiles = status.profiles;
  const select = profiles.length
    ? `<label class="wave-picker">${e(t.thisWave)}<select id="wave-select">${profiles.map((p) => `<option value="${e(profileKeyOf(p))}">${e(profileName(p))}</option>`).join("")}</select></label>`
    : "";
  const content = profiles
    .map((p) => {
      const id = profileKeyOf(p);
      const peers = p.state === "up" ? p.peers : [];
      const services = peers.flatMap((peer) => peer.services.map((service) => ({ peer, service })));
      const rows = services
        .map(
          ({ peer, service }) =>
            `<li class="service-row" data-search="${e(`${service.name} ${service.dnsName} ${peer.hostname}`.toLowerCase())}"><span class="service-icon" aria-hidden="true">↗</span><div class="grow"><strong>${e(service.name)}</strong><div class="meta">${e(service.dnsName)}</div><div class="meta">${e(peer.hostname)}</div></div><span class="path ${pathKind(peer)}">${e(describePath(peer, locale))}</span>${link(service.url, t.open, "btn open")}</li>`,
        )
        .join("");
      const devices = peers
        .map(
          (peer) =>
            `<li class="service-row" data-search="${e(`${peer.hostname} ${peer.dnsName} ${peer.ipv4}`.toLowerCase())}"><span class="service-icon" aria-hidden="true">▣</span><div class="grow"><strong>${e(peer.hostname)}</strong><div class="meta">${e(peer.dnsName)}</div><div class="meta">${e(peer.ipv4)} · ${e(t.services(peer.services.length))}</div></div><span class="path ${pathKind(peer)}">${e(describePath(peer, locale))}</span><button class="btn secondary" data-copy="${e(peer.ipv4)}">${e(t.copy)}</button></li>`,
        )
        .join("");
      const local = p.localServices ?? [];
      const shares = local
        .map(
          (service) =>
            `<li class="service-row"><div class="grow"><strong>${e(service.name)}</strong><div class="meta">${e(service.localUrl)}</div>${service.url ? link(service.url, service.url, "service") : ""}<div class="meta">${e(t.stateLabels[service.state])}${service.detail ? `: ${e(service.detail)}` : ""}</div></div>${button("unserve", id, t.stop, service.name)}${button("probe-private", id, t.probe, service.name)}</li>`,
        )
        .join("");
      const facts = [
        [t.thisWave, profileName(p)],
        [t.controlUrl, p.controlUrl],
        [t.devices, p.self?.hostname ?? "—"],
        ["DNS", p.self?.dnsName ?? "—"],
        ["IPv4", p.self?.ipv4 ?? "—"],
        ["IPv6", p.self?.ipv6 ?? "—"],
      ];
      const info = `<dl class="facts">${facts.map(([k, v]) => `<div><dt>${e(k ?? "")}</dt><dd>${e(v ?? "")}</dd></div>`).join("")}</dl>`;
      return `<article data-wave="${e(id)}" hidden><div class="connection"><span class="dot ${p.state === "up" ? "on" : "off"}"></span><div class="grow"><strong>${e(p.state === "up" ? t.connected : waveDetail(p, locale))}</strong><div class="meta">${e(waveDetail(p, locale))}</div></div>${button(p.state === "up" || p.state === "starting" || p.state === "waiting-for-approval" ? "down" : "up", id, p.state === "up" || p.state === "starting" || p.state === "waiting-for-approval" ? t.disconnect : t.connect)}</div>
    ${p.authUrl && p.state === "waiting-for-approval" ? `<div class="notice">${link(p.authUrl, t.approve, "btn primary")}<p>${e(t.approveHint)}</p></div>` : ""}
    ${pane("services", `<p class="hint">${e(t.pathHint)}</p><ul class="list">${rows || `<li class="empty">${e(t.noServices)}</li>`}</ul><p class="search-empty" hidden>${e(t.emptySearch)}</p><p class="hint">${e(t.browserHint)}</p>`)}
    ${pane("devices", `<ul class="list">${devices || `<li class="empty">${e(p.state === "up" ? t.alone : t.noDevicesYet)}</li>`}</ul><p class="search-empty" hidden>${e(t.emptySearch)}</p>`)}
    ${pane("shares", `<ul class="list">${shares || `<li class="empty">${e(t.noShares)}</li>`}</ul>`)}
    ${pane("identity", `${info}<p class="hint">${e(t.disconnectHint)}</p>${link(p.controlUrl, t.manage, "btn secondary")}<details class="danger-zone"><summary>${e(t.remove)}</summary><p>${e(t.disconnectHint)}</p>${button("logout", id, t.remove, profileName(p))}</details>`)}
    ${pane(
      "diagnosis",
      `<h2>${e(t.events)}</h2><dl class="facts">${[
        [t.devices, peers.length],
        [t.directLabel, peers.filter((peer) => pathKind(peer) === "direct").length],
        [t.relayLabel, peers.filter((peer) => pathKind(peer) === "relay").length],
        [t.idleLabel, peers.filter((peer) => !["direct", "relay"].includes(pathKind(peer))).length],
      ]
        .map(([label, count]) => `<div><dt>${e(String(label))}</dt><dd>${count}</dd></div>`)
        .join(
          "",
        )}</dl><details><summary>${e(t.details)}</summary><pre>${e([...p.events, ...status.events].join("\n") || t.noEvents)}</pre></details>${info}`,
    )}
    </article>`;
    })
    .join("");
  const u = status.daemon?.update;
  return `${u ? `<span hidden data-auto-update="${u.autoUpdate}"></span>` : ""}${select}${content || `<p class="empty">${e(t.noWave)}</p>`}${pane("settings", `<dl class="facts"><div><dt>Version</dt><dd>${e(status.daemon?.version ?? "—")}</dd></div><div><dt>${e(t.autoUpdate)}</dt><dd>${e(u ? (u.autoUpdate ? t.on : t.off) : "—")}</dd></div>${u?.available ? `<div><dt>Update</dt><dd>${e(u.available)}</dd></div>` : ""}</dl>${u ? `<p>${e(readNotice(u, locale) ?? u.message ?? "")}</p>${u.available ? button("install", "", t.install) : ""}` : ""}`)}`;
}

/** Why there is no status to show, in words that say what to do about it. */
export function unreachableFragment(reason: ConnectFailure, locale: Locale): string {
  const text = uiText(locale);
  const said = reason === "no-daemon" ? text.noDaemon : reason === "denied" ? text.denied : text.unreachable;
  return `<div class="alert">${escapeHtml(said)}</div>`;
}

/** JSON inside a <script>: a `</script>` in a string must not end the element. */
const scriptJson = (value: unknown): string => JSON.stringify(value).replace(/</g, "\\u003c");

/**
 * The page. Self-contained -- no font, script or style from anywhere else: a
 * NAS is often not on the internet, and the page runs on DSM's origin, where
 * nothing foreign belongs. The script carries the nonce the response's CSP
 * names, so nothing that slipped into the markup could run.
 */
export function page(locale: Locale, nonce: string): string {
  const t = uiText(locale);
  const nav = [
    ["services", t.serviceTitle],
    ["devices", t.devices],
    ["shares", t.shares],
    ["identity", t.identity],
    ["certificates", t.certificates],
    ["diagnosis", t.diagnosis],
    ["settings", t.settings],
  ];
  const form = (command: string, contents: string, label: string) =>
    `<form data-command="${command}">${contents}<button class="btn primary" type="submit">${e(label)}</button></form>`;
  const serviceFields = (prefix: string) =>
    `<label for="${prefix}-name">${e(t.name)}</label><input id="${prefix}-name" name="name" required maxlength="253" placeholder="paperless"><label for="${prefix}-url">${e(t.target)}</label><input id="${prefix}-url" name="localUrl" type="url" required placeholder="http://127.0.0.1:8000">`;
  const vars = (mode: "light" | "dark") =>
    `${Object.entries(palette[mode])
      .map(([k, v]) => `--${k}:${v}`)
      .join(";")};--wordmark:${palette.wordmark[mode]}`;
  return `<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>wavemesh · DSM</title><style nonce="${nonce}">:root{${vars("light")};--brand:${palette.brand}}@media(prefers-color-scheme:dark){:root{${vars("dark")}}}${workspaceStyle}</style></head>
  <body><aside><a class="brand" href="#services" aria-label="wavemesh"><picture><source media="(prefers-color-scheme:dark)" srcset="data:image/png;base64,${wordmarkDarkPng}"><img src="data:image/png;base64,${wordmarkLightPng}" alt="wavemesh" width="168" height="42"></picture></a><p class="sidebar-label">${e(t.subtitle)}</p><nav aria-label="wavemesh">${nav.map(([key, label]) => `<a href="#${key}" data-nav="${key}">${e(label ?? "")}</a>`).join("")}</nav><a class="join-link" href="#join" data-nav="join">＋ ${e(t.join)}</a></aside>
  <main><header><h1 id="title">${e(t.serviceTitle)}</h1><button id="refresh" class="btn secondary">${e(t.refresh)}</button></header><div id="error" class="alert" role="alert" hidden></div><p id="feedback" role="status" class="hint"></p><label class="search" id="search-wrap" for="search"><span class="sr-only">${e(t.search)}</span><input id="search" type="search" placeholder="${e(t.search)}"></label>
  <section data-workspace="shares" hidden><div class="tabs"><button type="button" data-scope="private" aria-pressed="true">${e(t.private)}</button><button type="button" data-scope="public" aria-pressed="false">${e(t.public)}</button></div></section><div id="status"><p class="empty">${e(t.loading)}</p></div>
  <section data-workspace="shares" hidden><div data-scope-panel="private"><h2>${e(t.add)}</h2><p class="hint">${e(t.privateHint)}</p>${form("serve", serviceFields("private"), t.add)}</div><div data-scope-panel="public" hidden><p class="hint">${e(t.publicHint)}</p><div id="pier-list"></div>${form("expose", serviceFields("public"), t.publish)}</div></section>
  <section data-workspace="certificates" hidden><p class="hint">${e(t.certHint)}</p><div id="cert-list"></div>${form("cert", `<label for="cert-name">${e(t.certName)}</label><input id="cert-name" name="name" maxlength="253">`, t.certAction)}</section>
  <section data-workspace="settings" hidden><p class="hint">${e(t.updateHint)}</p>${form("update", `<label for="auto-update">${e(t.autoUpdate)}</label><select id="auto-update" name="autoUpdate"><option value="true">${e(t.on)}</option><option value="false">${e(t.off)}</option></select>`, t.save)}</section>
  <section data-workspace="join" hidden><h2>${e(t.join)}</h2><form id="login"><label for="url">${e(t.controlUrl)}</label><input id="url" name="controlUrl" type="url" placeholder="https://wave.example.com" required><p class="hint">${e(t.joinHint)}</p><button class="btn primary">${e(t.signIn)}</button></form></section>
  </main><script nonce="${nonce}">const TEXT=${scriptJson(t)};const TITLES=${scriptJson(Object.fromEntries([...nav, ["join", t.join]]))};${workspaceScript}</script></body></html>`;
}
