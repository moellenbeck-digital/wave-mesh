/* Local UX prototype. No fetch, daemon, persistence or external navigation. */
const $ = (s) => document.querySelector(s);
const state = {
  lang: "de",
  theme: "dark",
  layout: "sidebar",
  page: "services",
  view: "services",
  scope: "private",
  wave: "studio",
  query: {},
  expanded: new Set(),
  drafts: {},
  shares: [],
  stale: false,
  autoUpdate: true,
  channel: "stable",
  join: null,
};
const waves = [
  { id: "studio", name: "studio.example", server: "https://control.studio.example", connected: true },
  { id: "labor", name: "labor.example", server: "https://control.studio.example", connected: false },
];
const hosts = [
  { id: "platform", name: "platform-connector", ip: "10.64.0.4", online: true, path: "direct" },
  { id: "content", name: "content-connector", ip: "10.64.0.5", online: true, path: "relay" },
  { id: "nas", name: "studio-nas", ip: "10.64.0.6", online: true, path: "direct" },
  { id: "dev", name: "entwicklung-mac-mini", ip: "10.64.0.7", online: true, path: "direct" },
  { id: "archive", name: "archiv-server", ip: "10.64.0.8", online: false, path: "none" },
];
const services = [
  ["argocd", "ArgoCD", "platform", "argocd"],
  ["grafana", "Grafana", "platform", "grafana"],
  ["prometheus", "Prometheus", "platform", "prometheus"],
  ["content", "Content Studio", "content", "content"],
  ["preview", "Website Preview", "content", "preview"],
  ["wiki", "Team Wiki", "nas", "wiki"],
  ["files", "Dateien", "nas", "files"],
  ["storybook", "Storybook", "dev", "storybook"],
  ["api", "Projekt API", "dev", "api"],
  ["archive", "Projektarchiv", "archive", "archiv"],
].map(([id, name, host, label]) => ({ id, name, host, url: `https://${label}.studio.example` }));
state.shares.push({
  id: "initial",
  wave: "studio",
  scope: "private",
  name: "design-system",
  target: "http://localhost:6006",
  probe: null,
});
const tr = (de, en) => (state.lang === "de" ? de : en);
const esc = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
const wave = () => waves.find((w) => w.id === state.wave) || waves[0];
const paths = {
  grid: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  share: "M8 12h8 M13 8l4 4-4 4 M8 5H4v14h4 M17 5h3v14h-3",
  pulse: "M2 12h5l3-8 4 16 3-8h5",
  settings:
    "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M12 2v3 M12 19v3 M2 12h3 M19 12h3 M5 5l2 2 M17 17l2 2 M5 19l2-2 M17 7l2-2",
  search: "M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14 M15 15l6 6",
  copy: "M8 8h12v13H8z M16 8V3H3v13h5",
  arrow: "M9 5l7 7-7 7",
  link: "M9 15l6-6 M8 16l-1 1a4 4 0 0 1-6-6l5-5a4 4 0 0 1 6 0 M16 8l1-1a4 4 0 0 1 6 6l-5 5a4 4 0 0 1-6 0",
  server: "M3 3h18v7H3z M3 14h18v7H3z M7 6h1 M7 17h1",
  check: "M4 12l5 5L20 6",
  close: "M6 6l12 12 M6 18L18 6",
  plus: "M12 4v16 M4 12h16",
};
const icon = (name) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[name] || paths.grid}"/></svg>`;
const status = (connected = wave()?.connected) =>
  `<span class="status ${state.stale ? "warn" : connected ? "" : "off"}"><i class="dot"></i>${state.stale ? tr("Daten veraltet", "Stale data") : connected ? tr("Verbunden", "Connected") : tr("Getrennt", "Disconnected")}</span>`;
const navs = () => [
  ["services", tr("Geräte & Dienste", "Devices & services"), "grid"],
  ["shares", tr("Freigaben dieses Macs", "Sharing from this Mac"), "share"],
  ["diagnosis", tr("Diagnose", "Diagnostics"), "pulse"],
  ["settings", tr("Einstellungen", "Settings"), "settings"],
];
let toastTimer, opener;
let renderedContext = "";
function toast(text) {
  $("#live").textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("#live").textContent = ""), 5000);
}
function render() {
  const context = `${state.page}:${state.page === "settings" ? "device" : state.wave}`;
  const focus = document.activeElement,
    focusId = focus?.id,
    sel = focus?.selectionStart,
    scroll = window.scrollY,
    mainScroll = renderedContext === context ? $("#main")?.scrollTop || 0 : 0;
  renderedContext = context;
  document.title = tr("Wave Mesh – Mac-Entwurf", "Wave Mesh – Mac prototype");
  document.documentElement.lang = state.lang;
  document.documentElement.dataset.theme = state.theme;
  document.body.className = state.layout === "compact" ? "compact" : "";
  $("#app").innerHTML =
    `<header class="demo-bar"><div class="demo-note"><i class="demo-dot"></i>${tr("Interaktiver Mac-Entwurf · Alle Daten und Aktionen simuliert", "Interactive Mac prototype · All data and actions simulated")}</div><div class="controls"><label for="layout">${tr("Navigation", "Navigation")}</label><select id="layout"><option value="sidebar" ${state.layout === "sidebar" ? "selected" : ""}>${tr("Seitenleiste", "Sidebar")}</option><option value="compact" ${state.layout === "compact" ? "selected" : ""}>${tr("Kompakt", "Compact")}</option></select><button data-action="language" aria-label="${tr("Switch to English", "Auf Deutsch wechseln")}">${state.lang === "de" ? "EN" : "DE"}</button><button data-action="theme" aria-label="${tr("Darstellung wechseln", "Change appearance")}">${state.theme === "dark" ? tr("Hell", "Light") : tr("Dunkel", "Dark")}</button><button data-action="quick" class="status-menu-label">${icon("pulse")}${tr("Statusmenü", "Status menu")}</button></div></header><div class="shell"><aside class="sidebar"><div><div class="brand"><img src="icon.svg" alt="">Wave Mesh</div><p class="local">${tr("Dieser Mac", "This Mac")} · Nora</p></div><nav class="nav" aria-label="${tr("Hauptnavigation", "Main navigation")}">${navs()
      .map(
        ([id, label, glyph], i) =>
          `${i === 3 ? '<div class="global-divider"></div>' : ""}<button data-page="${id}" ${state.page === id ? 'aria-current="page"' : ""}>${icon(glyph)}${label}</button>`,
      )
      .join(
        "",
      )}</nav><div class="sidebar-foot">${tr("Ein Fenster für deine Waves.", "One window for your waves.")}<br><span>${tr("Lokaler Entwurf · 29.11.2026", "Local prototype · 29 Nov 2026")}</span></div></aside><div class="workspace">${wavebar()}<main id="main">${content()}</main></div></div>`;
  const counts = {};
  document.querySelectorAll("#app button").forEach((b) => {
    const key =
      b.dataset.page ||
      b.dataset.action ||
      b.dataset.view ||
      b.dataset.scope ||
      b.dataset.open ||
      b.dataset.probe ||
      b.dataset.remove ||
      b.dataset.cert ||
      b.dataset.shareOpen;
    if (key) {
      counts[key] = (counts[key] || 0) + 1;
      b.id = "control-" + key + "-" + counts[key];
    }
  });
  if (focusId) {
    const f = document.getElementById(focusId);
    if (f) {
      f.focus({ preventScroll: true });
      if (typeof sel === "number" && f.setSelectionRange && f.type === "search")
        f.setSelectionRange(sel, sel);
    }
  }
  $("#main").scrollTop = mainScroll;
  window.scrollTo(0, scroll);
}
function wavebar() {
  if (state.page === "settings")
    return `<header class="wavebar"><div><strong>${tr("Dieser Mac", "This Mac")}</strong><div class="muted">${tr("Einstellungen gelten für alle Waves auf diesem Gerät.", "Settings apply to every wave on this device.")}</div></div><span class="status">${icon("server")}macOS</span></header>`;
  return `<header class="wavebar"><div class="wave-choice"><div><label for="wave-select">Wave</label><select id="wave-select">${waves.map((w) => `<option value="${esc(w.id)}" ${w.id === state.wave ? "selected" : ""}>${esc(w.name)}</option>`).join("")}</select></div><button class="icon quiet" data-action="join" aria-label="${tr("Wave hinzufügen", "Add wave")}" title="${tr("Wave hinzufügen", "Add wave")}">${icon("plus")}</button><button class="icon quiet" data-action="connection-details" aria-label="${tr("Verbindungsdetails", "Connection details")}" title="${tr("Verbindungsdetails", "Connection details")}">•••</button></div><div class="connection">${status()}<button data-action="toggle" ${state.stale ? "disabled" : ""}>${wave().connected ? tr("Trennen", "Disconnect") : tr("Verbinden", "Connect")}</button></div></header>`;
}
function banner() {
  return state.stale
    ? `<div class="banner warning"><div><strong>${tr("Verbindung zum lokalen Wave-Dienst unterbrochen", "Connection to the local Wave service interrupted")}</strong><p>${tr("Du siehst den letzten Stand. Änderungen sind vorübergehend gesperrt.", "Showing the last known state. Changes are temporarily unavailable.")}</p></div><button data-action="recover">${tr("Erneut verbinden", "Reconnect")}</button></div>`
    : !wave().connected
      ? `<div class="banner"><div><strong>${tr("Dieser Wave ist getrennt", "This wave is disconnected")}</strong><p>${tr("Verbinde dich, um Dienste zu erreichen und Freigaben zu bearbeiten.", "Connect to reach services and edit sharing.")}</p></div></div>`
      : "";
}
function content() {
  return state.page === "services"
    ? servicesPage()
    : state.page === "shares"
      ? sharesPage()
      : state.page === "diagnosis"
        ? diagnosisPage()
        : settingsPage();
}
function servicesPage() {
  return `${banner()}<div class="page-heading"><div><h1>${tr("Geräte & Dienste", "Devices & services")}</h1><p>${tr("Finde einen Dienst direkt – auch ohne seinen Connector zu kennen.", "Find a service directly, even without knowing its connector.")}</p></div></div><div class="toolbar"><div class="segmented" aria-label="${tr("Darstellung", "View")}"><button data-view="services" aria-pressed="${state.view === "services"}">${tr("Dienste", "Services")}</button><button data-view="devices" aria-pressed="${state.view === "devices"}">${tr("Geräte", "Devices")}</button></div><div class="search">${icon("search")}<input type="search" id="search" aria-label="${tr("Geräte und Dienste suchen", "Search devices and services")}" placeholder="${tr("Name, Gerät oder Adresse suchen", "Search name, device or address")}" value="${esc(state.query[state.wave] || "")}"><kbd>⌘ F</kbd></div></div><div id="results">${results()}</div><p class="note">${tr("„Gerät erreichbar“ beschreibt den Verbindungsweg. Ob die Anwendung antwortet, wird damit nicht geprüft.", "“Device reachable” describes the connection path. It does not verify that the application responds.")}</p>`;
}
function matches(s) {
  const h = hosts.find((h) => h.id === s.host);
  return [s.name, s.url, h.name, h.ip, `${h.name}.studio.example`]
    .join(" ")
    .toLowerCase()
    .includes((state.query[state.wave] || "").toLowerCase().trim());
}
function results() {
  const visible = state.wave === "studio" ? services.filter(matches) : [];
  const devices = hosts.filter((h) => visible.some((s) => s.host === h.id));
  const count = state.view === "services" ? visible.length : devices.length;
  const heading = `<p class="count" role="status">${count} ${state.view === "services" ? tr("Dienste", "services") : tr("Geräte", "devices")} ${tr("in", "in")} ${esc(wave().name)}</p>`;
  if (!count)
    return (
      heading +
      `<div class="empty"><h2>${tr("Keine passenden Einträge", "No matching entries")}</h2><p>${state.query[state.wave] ? tr("Versuche einen anderen Namen oder entferne den Suchbegriff.", "Try another name or clear the search.") : tr("In diesem Demo-Wave sind noch keine Geräte oder Dienste vorhanden.", "This demo wave has no devices or services yet.")}</p>${state.query[state.wave] ? `<button data-action="clear-search">${tr("Suche löschen", "Clear search")}</button>` : ""}</div>`
    );
  if (state.view === "devices")
    return (
      heading +
      devices
        .map(
          (h) =>
            `<details class="device" data-host="${h.id}" ${state.expanded.has(h.id) || state.query[state.wave] ? "open" : ""}><summary><span class="chevron">${icon("arrow")}</span><span class="device-name"><strong>${esc(h.name)}</strong><small>${h.ip} · ${visible.filter((s) => s.host === h.id).length} ${tr("Dienste", "services")}</small></span>${deviceStatus(h)}</summary><div class="device-services">${visible
              .filter((s) => s.host === h.id)
              .map(serviceRow)
              .join("")}</div></details>`,
        )
        .join("")
    );
  return (
    heading +
    `<div class="list-header" aria-hidden="true"><span>${tr("Dienst", "Service")}</span><span>${tr("Bereitgestellt von", "Provided by")}</span><span class="status-label">${tr("Verbindung", "Connection")}</span><span></span></div><div class="service-list" role="list">${visible.map(serviceRow).join("")}</div>`
  );
}
function deviceStatus(h) {
  const connected = h.online && wave().connected;
  return `<span class="status ${state.stale ? "warn" : connected ? "" : "off"}"><i class="dot"></i>${state.stale ? tr("Stand veraltet", "Stale state") : connected ? tr("Gerät erreichbar", "Device reachable") : !wave().connected ? tr("Wave getrennt", "Wave disconnected") : tr("Gerät offline", "Device offline")}</span>`;
}
function serviceRow(s) {
  const h = hosts.find((h) => h.id === s.host);
  return `<div class="service-row" role="listitem"><div class="service-title"><span class="service-symbol">${icon(s.id === "grafana" || s.id === "prometheus" ? "pulse" : "grid")}</span><div><strong>${esc(s.name)}</strong><small>${esc(s.url.replace("https://", ""))}</small></div></div><div class="host">${esc(h.name)}<small>${h.ip} · ${h.path === "relay" ? "Relay" : h.path === "direct" ? tr("Direkt", "Direct") : tr("Offline", "Offline")}</small></div>${deviceStatus(h)}<div class="actions"><button data-open="${s.id}" aria-label="${esc(s.name)} ${tr("öffnen", "open")}">${tr("Öffnen", "Open")}</button><button class="icon quiet" data-copy="${esc(s.url)}" aria-label="${tr("Adresse kopieren", "Copy address")}: ${esc(s.name)}" title="${tr("Adresse kopieren", "Copy address")}">${icon("copy")}</button></div></div>`;
}
function sharesPage() {
  const own = state.shares.filter((s) => s.wave === state.wave && s.scope === state.scope);
  return `${banner()}<div class="page-heading"><div><h1>${tr("Freigaben dieses Macs", "Sharing from this Mac")}</h1><p>${tr("Lokale Anwendungen gezielt erreichbar machen.", "Choose who can reach your local applications.")}</p></div><button class="primary" data-action="new-share" ${state.stale || !wave().connected ? "disabled" : ""}>${state.scope === "private" ? tr("Dienst freigeben…", "Share service…") : tr("Veröffentlichung vorbereiten…", "Prepare publication…")}</button></div><div class="toolbar"><div class="segmented" aria-label="${tr("Reichweite", "Audience")}"><button data-scope="private" aria-pressed="${state.scope === "private"}">${tr("Privat im Wave", "Private in wave")}</button><button data-scope="public" aria-pressed="${state.scope === "public"}">${tr("Öffentlich über Pier", "Public via Pier")}</button></div><button class="quiet" data-action="certificates">${tr("Zertifikate", "Certificates")}</button></div><div class="banner"><div><strong>${state.scope === "private" ? tr("Nur für berechtigte Geräte in diesem Wave", "Only for permitted devices in this wave") : tr("Reichweite: öffentliches Internet", "Audience: public internet")}</strong><p>${state.scope === "private" ? tr("Die Zugriffsregeln des Waves gelten. Dein lokales Ziel bleibt unverändert.", "The wave’s access policy applies. Your local target stays unchanged.") : tr("Besucher benötigen keinen Wave-Client. Die Anwendung braucht eigene Zugriffsregeln.", "Visitors do not need a Wave client. The application needs its own access controls.")}</p></div></div>${own.length ? `<div class="share-list">${own.map(shareRow).join("")}</div>` : `<div class="empty"><h2>${state.scope === "public" ? tr("Noch keine öffentlichen Dienste", "No public services yet") : tr("Noch keine privaten Freigaben", "No private shares yet")}</h2><p>${state.scope === "public" ? tr("Wähle zuerst ein lokales Ziel. Vor der Veröffentlichung siehst du Adresse und Reichweite.", "Choose a local target first. Review its address and audience before publishing.") : tr("Zum Beispiel eine Entwicklungsseite auf http://localhost:3000.", "For example, a development site at http://localhost:3000.")}</p><button data-action="new-share" ${state.stale || !wave().connected ? "disabled" : ""}>${tr("Lokalen Dienst hinzufügen", "Add local service")}</button></div>`}<p class="note">${tr("Die Abläufe und Zertifikate sind hier simuliert. Es wird kein Dienst veröffentlicht.", "Workflows and certificates are simulated here. No service is published.")}</p>`;
}
const shareUrl = (s) =>
  `${s.scope === "public" ? "https" : "http"}://${s.name}.${s.scope === "public" ? "pier." : ""}${waves.find((w) => w.id === s.wave)?.name || "studio.example"}`;
function shareRow(s) {
  return `<article class="share"><div class="share-head"><div><h2>${esc(s.name)}</h2><p class="address">${esc(shareUrl(s))}</p></div><button class="icon quiet" data-copy="${esc(shareUrl(s))}" aria-label="${tr("Freigabeadresse kopieren", "Copy share address")}: ${esc(s.name)}">${icon("copy")}</button></div><dl class="kv"><dt>${tr("Lokales Ziel", "Local target")}</dt><dd>${esc(s.target)}</dd><dt>${tr("Zustand", "State")}</dt><dd>${state.stale ? tr("Letzter bekannter Stand: Listener bereit", "Last known state: listener ready") : wave().connected ? tr("Listener bereit (Demo)", "Listener ready (demo)") : tr("Wave getrennt", "Wave disconnected")}</dd>${s.scope === "public" ? `<dt>TLS</dt><dd>${tr("Zertifikat vorhanden (Demo)", "Certificate available (demo)")}</dd><dt>${tr("Öffentlicher Weg", "Public path")}</dt><dd>${tr("Nicht von außerhalb geprüft", "Not checked from outside")}</dd>` : ""}</dl><div class="share-actions"><button data-probe="${s.id}" ${state.stale || !wave().connected ? "disabled" : ""}>${tr("Lokales Ziel prüfen", "Check local target")}</button><button data-share-open="${s.id}">${tr("Öffnen", "Open")}</button>${s.scope === "public" ? `<button data-cert="${s.id}">${tr("TLS & Zertifikat", "TLS & certificate")}</button>` : ""}<button class="quiet danger" data-remove="${s.id}" ${state.stale ? "disabled" : ""}>${s.scope === "public" ? tr("Veröffentlichung beenden…", "End publication…") : tr("Freigabe beenden…", "Stop sharing…")}</button></div>${s.probe ? `<p class="test-result" role="status">${tr("Lokales Ziel erreichbar (Simulation). Der Zugriff eines anderen Geräts und der öffentliche Weg wurden damit nicht geprüft.", "Local target reachable (simulation). Access from another device and the public path have not been verified.")}</p>` : ""}</article>`;
}
function diagnosisPage() {
  return `${banner()}<div class="page-heading"><div><h1>${tr("Verbindung verstehen", "Understand the connection")}</h1><p>${tr("Prüfe den Weg Schritt für Schritt. Diese Zustände sind Beispieldaten.", "Check each step of the path. These states are sample data.")}</p></div><button data-action="simulate" ${state.stale ? "disabled" : ""}>${tr("Unterbrechung simulieren", "Simulate interruption")}</button></div><ul class="checks">${[
    [
      tr("Lokaler Wave-Dienst", "Local Wave service"),
      state.stale
        ? tr(
            "Nicht erreichbar. Letzter Stand bleibt sichtbar.",
            "Unavailable. The last state remains visible.",
          )
        : tr("Antwortet auf diesem Mac", "Responding on this Mac"),
    ],
    [
      tr("Wave-Verbindung", "Wave connection"),
      wave().connected
        ? `${wave().name} · 10.64.0.2`
        : tr(
            "Getrennt – gespeicherte Verbindung bleibt erhalten",
            "Disconnected – saved connection is retained",
          ),
    ],
    [
      tr("Geräte im Wave", "Devices in wave"),
      tr(
        "Verbindungszustand je Gerät unter „Geräte & Dienste“",
        "Per-device connection states appear in “Devices & services”",
      ),
    ],
    [
      tr("Lokales Ziel und öffentlicher Weg", "Local target and public path"),
      tr(
        "Ziel am Dienst prüfen; öffentliche Adresse zusätzlich aus einem anderen Netz testen.",
        "Check the service target; test the public address from another network separately.",
      ),
    ],
  ]
    .map(
      ([title, detail], i) =>
        `<li><span class="check-icon">${icon(i === 0 && state.stale ? "pulse" : "arrow")}</span><div class="steptext"><strong>${title}</strong><small>${esc(detail)}</small></div></li>`,
    )
    .join(
      "",
    )}</ul><button data-action="web">${tr("Webverwaltung für diesen Wave…", "Web administration for this wave…")}</button><p class="note">${tr("Die Demo verbindet weder echte Geräte noch den lokalen Daemon.", "The demo connects neither real devices nor the local daemon.")}</p>`;
}
function settingsPage() {
  return `<div class="page-heading"><div><h1>${tr("Einstellungen", "Settings")}</h1><p>${tr("Für diesen Mac. Unabhängig vom ausgewählten Wave.", "For this Mac. Independent of the selected wave.")}</p></div></div><div class="settings"><section class="settings-section"><h2>${tr("Darstellung", "Appearance")}</h2><div class="setting-row"><div><strong>${tr("Farbschema", "Color scheme")}</strong><p>${tr("Helle und dunkle Darstellung im Entwurf vergleichen.", "Compare light and dark appearance in the prototype.")}</p></div><select id="theme" aria-label="${tr("Farbschema", "Color scheme")}"><option value="dark" ${state.theme === "dark" ? "selected" : ""}>${tr("Dunkel", "Dark")}</option><option value="light" ${state.theme === "light" ? "selected" : ""}>${tr("Hell", "Light")}</option></select></div></section><section class="settings-section"><h2>Updates</h2><div class="setting-row"><div><strong>${tr("Installierte Version", "Installed version")}</strong><p>${tr("Beispielstand. Hier wird kein Update installiert.", "Sample version. No update is installed here.")}</p></div><span>0.18.1 · Demo</span></div><div class="setting-row"><div><label for="channel"><strong>${tr("Gewünschter Kanal", "Preferred channel")}</strong></label><p>${tr("Jeder Server entscheidet, welche Kanäle er anbietet.", "Each server decides which channels it offers.")}</p></div><select id="channel">${["stable", "insiders", "develop"].map((c) => `<option ${state.channel === c ? "selected" : ""}>${c}</option>`).join("")}</select></div><div class="setting-row"><div><label for="auto-update"><strong>${tr("Updates automatisch installieren", "Install updates automatically")}</strong></label><p>${tr("Beim Installieren starten die Tunnel kurz neu.", "Tunnels briefly restart during installation.")}</p></div><input id="auto-update" type="checkbox" ${state.autoUpdate ? "checked" : ""}></div><div class="setting-row"><span class="muted">${tr("Änderungen gelten nur in dieser Vorschau.", "Changes apply only in this preview.")}</span><button data-action="save-settings">${tr("Einstellungen speichern", "Save settings")}</button></div></section></div>`;
}
function dialog(title, body, actions = "") {
  opener = document.activeElement;
  $("#modal").innerHTML =
    `<div class="dialog-head"><h2 id="modal-title">${title}</h2><button class="icon quiet" data-action="close" aria-label="${tr("Schließen", "Close")}">${icon("close")}</button></div>${body}${actions ? `<div class="dialog-actions">${actions}</div>` : ""}`;
  if (!$("#modal").open) $("#modal").showModal();
}
function close() {
  const was = opener;
  $("#modal").close();
  if (was?.isConnected) was.focus();
}
function showQuick() {
  const q = $("#quick");
  if (q.matches(":popover-open")) {
    q.hidePopover();
    return;
  }
  q.innerHTML = `<h2>${tr("Wave-Verbindungen", "Wave connections")}</h2>${waves.map((w) => `<div class="quick-row"><div><strong>${esc(w.name)}</strong>${status(w.connected)}</div><button data-quick-toggle="${w.id}" ${state.stale ? "disabled" : ""}>${w.connected ? tr("Trennen", "Disconnect") : tr("Verbinden", "Connect")}</button></div>`).join("")}<button data-action="main">${tr("Wave Mesh öffnen…", "Open Wave Mesh…")}</button><button data-action="quick-settings">${tr("Einstellungen…", "Settings…")}</button>`;
  q.showPopover();
}
function showService(s) {
  const h = hosts.find((h) => h.id === s.host);
  dialog(
    esc(s.name),
    `<p class="dialog-copy">${tr("Dienstvorschau im Entwurf", "Service preview in the prototype")}</p><dl class="kv"><dt>${tr("Adresse", "Address")}</dt><dd>${esc(s.url)}</dd><dt>${tr("Gerät", "Device")}</dt><dd>${esc(h.name)}</dd><dt>${tr("Verbindung", "Connection")}</dt><dd>${deviceStatus(h)}</dd></dl><div class="dialog-note">${!h.online || !wave().connected || state.stale ? tr("Dieser Dienst ist im aktuellen Demo-Zustand nicht erreichbar. In der Diagnose findest du den nächsten Schritt.", "This service is unavailable in the current demo state. Diagnostics explains the next step.") : tr("In der fertigen App öffnet sich hier dein Browser. Die Beispieldomain wird in diesem Entwurf nicht aufgerufen.", "In the finished app, this opens your browser. This prototype does not navigate to the example domain.")}</div>`,
    `<button data-action="close">${tr("Schließen", "Close")}</button><button data-action="to-diagnosis">${tr("Diagnose", "Diagnostics")}</button>`,
  );
}
function draftKey() {
  return `${state.wave}:${state.scope}`;
}
function newShare() {
  if (state.stale || !wave().connected) return;
  const d = state.drafts[draftKey()] || { name: "", target: "http://localhost:3000" };
  dialog(
    state.scope === "private"
      ? tr("Dienst im Wave freigeben", "Share a service in the wave")
      : tr("Veröffentlichung vorbereiten", "Prepare publication"),
    `<p class="dialog-copy">${esc(wave().name)} · ${state.scope === "private" ? tr("Nur im Wave", "Wave only") : tr("Öffentlich über Pier", "Public via Pier")}</p><form id="share-form"><label class="field" for="share-name">${tr("Dienstname", "Service name")}<input id="share-name" aria-label="${tr("Dienstname", "Service name")}" name="name" required pattern="[a-z0-9]+(-[a-z0-9]+)*" maxlength="63" placeholder="projekt" value="${esc(d.name)}" autocomplete="off"><small>${tr("Kleinbuchstaben, Zahlen und Bindestriche.", "Lowercase letters, digits and hyphens.")}</small></label><label class="field" for="share-target">${tr("Lokales Ziel", "Local target")}<input id="share-target" aria-label="${tr("Lokales Ziel", "Local target")}" name="target" type="url" required value="${esc(d.target)}"><small>${tr("HTTP(S)-Adresse mit Port, zum Beispiel http://localhost:3000.", "HTTP(S) address with a port, for example http://localhost:3000.")}</small></label><div id="form-error" class="error" role="alert"></div><div class="dialog-note">${state.scope === "private" ? tr("Die Freigabe gilt für berechtigte Geräte dieses Waves. HTTP im Tunnel ist kein HTTPS-Sicherheitskontext im Browser.", "Sharing applies to permitted devices in this wave. HTTP in the tunnel is not an HTTPS secure context in a browser.") : tr("Im nächsten Schritt prüfst du die öffentliche Adresse und bestätigst die Veröffentlichung.", "Next, review the public address and confirm publication.")}</div><div class="dialog-actions"><button type="button" data-action="close">${tr("Später fortsetzen", "Continue later")}</button><button class="primary" type="submit">${state.scope === "private" ? tr("Im Wave freigeben", "Share in wave") : tr("Veröffentlichung prüfen", "Review publication")}</button></div></form>`,
  );
  $("#share-name").focus();
}
let publication = null;
function submitShare() {
  const name = $("#share-name").value.trim(),
    target = $("#share-target").value.trim();
  let u;
  try {
    u = new URL(target);
    if (
      !["http:", "https:"].includes(u.protocol) ||
      u.username ||
      u.password ||
      !/^https?:\/\/(?:\[[^\]]+\]|[^/:?#]+):\d+(?:[/?#]|$)/i.test(target)
    )
      throw Error();
  } catch {
    $("#form-error").textContent = tr(
      "Bitte eine HTTP(S)-Adresse mit Port und ohne Zugangsdaten eingeben.",
      "Enter an HTTP(S) address with a port and no credentials.",
    );
    return;
  }
  if (state.shares.some((s) => s.wave === state.wave && s.scope === state.scope && s.name === name)) {
    $("#form-error").textContent = tr(
      "Dieser Dienstname ist hier bereits vergeben.",
      "This service name is already in use here.",
    );
    return;
  }
  const s = { id: crypto.randomUUID(), wave: state.wave, scope: state.scope, name, target, probe: null };
  if (state.scope === "private") {
    state.shares.push(s);
    delete state.drafts[draftKey()];
    close();
    render();
    toast(tr("Private Freigabe angelegt (Demo).", "Private share created (demo)."));
    return;
  }
  publication = s;
  dialog(
    tr("Öffentliche Freigabe prüfen", "Review public sharing"),
    `<p class="dialog-copy">${tr("Jeder im Internet kann diese Adresse aufrufen. Die Anmeldung in deiner Anwendung bleibt deine Verantwortung.", "Anyone on the internet can visit this address. Your application still needs its own authentication.")}</p><dl class="kv"><dt>Wave</dt><dd>${esc(wave().name)}</dd><dt>${tr("Öffentliche Adresse", "Public address")}</dt><dd>${esc(shareUrl(s))}</dd><dt>${tr("Lokales Ziel", "Local target")}</dt><dd>${esc(s.target)}</dd><dt>TLS</dt><dd>${tr("Zertifikat auf diesem Mac anfordern", "Request certificate on this Mac")}</dd></dl><div class="dialog-note">${tr("Simulation: Es werden weder DNS noch Zertifikate oder echte Freigaben verändert.", "Simulation: no DNS records, certificates or real shares are changed.")}</div>`,
    `<button data-action="back-share">${tr("Zurück", "Back")}</button><button class="primary" data-action="publish">${tr("Öffentlich veröffentlichen", "Publish publicly")}</button>`,
  );
}
function join() {
  dialog(
    tr("Wave hinzufügen", "Add a wave"),
    `<p class="dialog-copy">${tr("Der Beitritt beginnt hier und wird im Browser freigegeben.", "Start here, then approve joining in the browser.")}</p><form id="join-form"><label class="field" for="join-server">${tr("Control-Server", "Control server")}<input type="url" required id="join-server" value="https://control.studio.example"></label><label class="field" for="join-name">${tr("Wave-Name für die Demo", "Wave name for the demo")}<input id="join-name" required pattern="[a-z0-9]+(-[a-z0-9]+)*" value="team"></label><div id="form-error" class="error" role="alert"></div><div class="dialog-actions"><button type="button" data-action="close">${tr("Abbrechen", "Cancel")}</button><button type="submit" class="primary">${tr("Weiter zur Browserfreigabe", "Continue to browser approval")}</button></div></form>`,
  );
}
function certificates(s) {
  const pub = state.shares.filter((x) => x.wave === state.wave && x.scope === "public");
  dialog(
    tr("Zertifikate", "Certificates"),
    `<p class="dialog-copy">${esc(wave().name)} · ${tr("Private Schlüssel bleiben auf dem Gerät.", "Private keys stay on the device.")}</p>${(s ? [s] : pub).length ? (s ? [s] : pub).map((x) => `<div class="setting-row"><div><strong>${esc(shareUrl(x).replace("https://", ""))}</strong><p>${tr("Gültig bis 27.02.2027 · Automatische Erneuerung (Demo)", "Valid until 27 Feb 2027 · Automatic renewal (demo)")}</p></div></div>`).join("") : `<div class="dialog-note">${tr("In diesem Demo-Wave sind noch keine Zertifikate vorhanden.", "This demo wave has no certificates yet.")}</div>`}<p class="note">${tr("Für Geräte- oder Sonderzertifikate bleibt eine eigene Anforderung erreichbar.", "A separate request remains available for device or custom certificates.")}</p>`,
    `<button data-action="certificate-request">${tr("Zertifikat anfordern…", "Request certificate…")}</button><button data-action="close">${tr("Fertig", "Done")}</button>`,
  );
}
function connectionDetails() {
  dialog(
    tr("Verbindungsdetails", "Connection details"),
    `<dl class="kv"><dt>Wave</dt><dd>${esc(wave().name)}</dd><dt>Server</dt><dd>${esc(wave().server)}</dd><dt>${tr("Dieser Mac", "This Mac")}</dt><dd>noras-mac.${esc(wave().name)}</dd><dt>${tr("Zustand", "State")}</dt><dd>${status()}</dd></dl><p class="dialog-copy">${tr("Trennen pausiert die Verbindung. Entfernen löscht die gespeicherte Verbindung dieses Macs und erfordert später einen neuen Beitritt.", "Disconnecting pauses the connection. Removing deletes this Mac’s saved connection and requires joining again later.")}</p>`,
    `<button data-action="web">${tr("Webverwaltung…", "Web administration…")}</button><button class="danger" data-action="leave" ${state.stale ? "disabled" : ""}>${tr("Verbindung entfernen…", "Remove connection…")}</button>`,
  );
}
async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast(tr("Adresse kopiert", "Address copied"));
  } catch {
    dialog(
      tr("Adresse kopieren", "Copy address"),
      `<label class="field" for="copy-value">${tr("Adresse auswählen und kopieren", "Select and copy address")}<input id="copy-value" readonly value="${esc(text)}"></label>`,
      `<button data-action="close">${tr("Fertig", "Done")}</button>`,
    );
    $("#copy-value").select();
  }
}
async function action(a) {
  if (a === "close") {
    close();
    return;
  }
  if (a === "quick") {
    showQuick();
    return;
  }
  if (a === "language") {
    state.lang = state.lang === "de" ? "en" : "de";
    render();
    return;
  }
  if (a === "theme") {
    state.theme = state.theme === "dark" ? "light" : "dark";
    render();
    return;
  }
  if (a === "toggle") {
    wave().connected = !wave().connected;
    render();
    return;
  }
  if (a === "clear-search") {
    state.query[state.wave] = "";
    render();
    $("#search").focus();
    return;
  }
  if (a === "main" || a === "quick-settings") {
    if ($("#quick").matches(":popover-open")) $("#quick").hidePopover();
    state.page = a === "main" ? "services" : "settings";
    render();
    $("#main").scrollIntoView({ block: "start" });
    return;
  }
  if (a === "new-share" || a === "back-share") {
    newShare();
    return;
  }
  if (a === "join") {
    join();
    return;
  }
  if (a === "connection-details") {
    connectionDetails();
    return;
  }
  if (a === "certificates") {
    certificates();
    return;
  }
  if (a === "publish" && publication) {
    state.shares.push(publication);
    delete state.drafts[draftKey()];
    publication = null;
    close();
    render();
    toast(
      tr(
        "Veröffentlichung simuliert. Öffentlicher Weg noch ungeprüft.",
        "Publication simulated. Public path has not been checked.",
      ),
    );
    return;
  }
  if (a === "approve-join" && state.join) {
    const j = state.join;
    waves.push(j);
    state.wave = j.id;
    state.join = null;
    state.page = "services";
    close();
    render();
    toast(tr("Beitritt bestätigt (Demo).", "Joining approved (demo)."));
    return;
  }
  if (a === "simulate") {
    state.stale = true;
    render();
    return;
  }
  if (a === "recover") {
    state.stale = false;
    render();
    toast(
      tr(
        "Verbindung zum Wave-Dienst wiederhergestellt (Demo).",
        "Connection to the Wave service restored (demo).",
      ),
    );
    return;
  }
  if (a === "to-diagnosis") {
    close();
    state.page = "diagnosis";
    render();
    return;
  }
  if (a === "save-settings") {
    toast(tr("Geräteeinstellungen im Entwurf gespeichert.", "Device settings saved in the prototype."));
    return;
  }
  if (a === "web") {
    dialog(
      tr("Webverwaltung öffnen", "Open web administration"),
      `<p class="dialog-copy">${tr("Der ausgewählte Wave wird ausdrücklich übergeben. In der nativen Umsetzung wird dafür seine echte Server-ID verwendet.", "The selected wave is passed explicitly. The native implementation will use its actual server ID.")}</p><dl class="kv"><dt>Wave</dt><dd>${esc(wave().name)}</dd><dt>Server</dt><dd>${esc(wave().server)}</dd><dt>${tr("Zielbereich", "Destination")}</dt><dd>${tr("Berechtigungen dieses Waves", "Permissions for this wave")}</dd></dl><div class="dialog-note">${tr("Kontextvorschau: Im Entwurf wird kein externer Browseraufruf ausgeführt.", "Context preview: the prototype does not open an external URL.")}</div>`,
      `<button data-action="close">${tr("Fertig", "Done")}</button>`,
    );
    return;
  }
  if (a === "certificate-request") {
    dialog(
      tr("Zertifikat anfordern", "Request certificate"),
      `<form id="certificate-form"><label class="field" for="certificate-name">${tr("Zertifikatsname", "Certificate name")}<input id="certificate-name" aria-label="${tr("Zertifikatsname", "Certificate name")}" placeholder="noras-mac.${esc(wave().name)}"><small>${tr("Leer lassen für den eigenen Gerätenamen.", "Leave empty to use this device’s name.")}</small></label><div class="dialog-note">${tr("Diese Anforderung wird nur als Bedienablauf simuliert.", "This request is only a simulated workflow.")}</div><div class="dialog-actions"><button type="button" data-action="close">${tr("Abbrechen", "Cancel")}</button><button type="submit" class="primary">${tr("Anforderung simulieren", "Simulate request")}</button></div></form>`,
    );
    return;
  }
  if (a === "leave") {
    dialog(
      tr("Verbindung von diesem Mac entfernen?", "Remove this connection from this Mac?"),
      `<p class="dialog-copy">${esc(wave().name)}: ${tr("Die gespeicherte Verbindung und die zugehörigen Geräteschlüssel werden entfernt. Der Wave und andere Geräte bleiben bestehen. Ein erneuter Beitritt benötigt eine Freigabe.", "The saved connection and its device keys are removed. The wave and other devices remain. Joining again requires approval.")}</p><div class="dialog-note">${tr("Nur die Demo-Daten werden verändert.", "Only demo data will change.")}</div>`,
      `<button data-action="close">${tr("Abbrechen", "Cancel")}</button><button class="danger" data-action="confirm-leave">${tr("Verbindung entfernen", "Remove connection")}</button>`,
    );
    return;
  }
  if (a === "confirm-leave") {
    const old = state.wave;
    waves.splice(
      waves.findIndex((w) => w.id === old),
      1,
    );
    if (!waves.length)
      waves.push({ id: "empty", name: tr("Kein Wave", "No wave"), server: "—", connected: false });
    state.shares = state.shares.filter((s) => s.wave !== old);
    state.wave = waves[0].id;
    close();
    render();
    toast(tr("Demo-Verbindung entfernt.", "Demo connection removed."));
  }
}
document.addEventListener("click", (e) => {
  const summary = e.target.closest("summary");
  if (summary?.parentElement.matches("details[data-host]")) {
    e.preventDefault();
    const d = summary.parentElement;
    d.open = !d.open;
    if (d.open) state.expanded.add(d.dataset.host);
    else state.expanded.delete(d.dataset.host);
    return;
  }
  const b = e.target.closest("button");
  if (!b) return;
  if (b.dataset.page) {
    state.page = b.dataset.page;
    render();
    return;
  }
  if (b.dataset.view) {
    state.view = b.dataset.view;
    render();
    return;
  }
  if (b.dataset.scope) {
    state.scope = b.dataset.scope;
    render();
    return;
  }
  if (b.dataset.action) {
    void action(b.dataset.action);
    return;
  }
  if (b.dataset.copy) {
    void copy(b.dataset.copy);
    return;
  }
  if (b.dataset.open) {
    showService(services.find((s) => s.id === b.dataset.open));
    return;
  }
  if (b.dataset.quickToggle) {
    waves.find((w) => w.id === b.dataset.quickToggle).connected = !waves.find(
      (w) => w.id === b.dataset.quickToggle,
    ).connected;
    render();
    $("#quick").hidePopover();
    showQuick();
    return;
  }
  if (b.dataset.probe) {
    const s = state.shares.find((s) => s.id === b.dataset.probe);
    s.probe = true;
    render();
    return;
  }
  if (b.dataset.cert) {
    certificates(state.shares.find((s) => s.id === b.dataset.cert));
    return;
  }
  if (b.dataset.shareOpen) {
    const s = state.shares.find((s) => s.id === b.dataset.shareOpen);
    dialog(
      tr("Freigabe öffnen", "Open share"),
      `<p class="dialog-copy">${esc(shareUrl(s))}</p><div class="dialog-note">${tr("Demo-Vorschau. In der fertigen App öffnet sich diese Adresse im Browser. Eine erfolgreiche Verbindung wird hier nicht behauptet.", "Demo preview. The finished app opens this address in your browser. No successful connection is claimed here.")}</div>`,
      `<button data-action="close">${tr("Fertig", "Done")}</button>`,
    );
    return;
  }
  if (b.dataset.remove) {
    const s = state.shares.find((s) => s.id === b.dataset.remove);
    dialog(
      s.scope === "public"
        ? tr("Veröffentlichung beenden?", "End publication?")
        : tr("Freigabe beenden?", "Stop sharing?"),
      `<p class="dialog-copy">${esc(shareUrl(s))}</p><div class="dialog-note">${tr("Der lokale Dienst läuft weiter. Nur diese Freigabe wird entfernt.", "The local service keeps running. Only this share is removed.")}</div>`,
      `<button data-action="close">${tr("Abbrechen", "Cancel")}</button><button class="danger" data-confirm-remove="${s.id}">${tr("Freigabe beenden", "Stop sharing")}</button>`,
    );
    return;
  }
  if (b.dataset.confirmRemove) {
    state.shares = state.shares.filter((s) => s.id !== b.dataset.confirmRemove);
    close();
    render();
    toast(tr("Freigabe beendet (Demo).", "Sharing stopped (demo)."));
  }
});
document.addEventListener("input", (e) => {
  if (e.target.id === "search") {
    state.query[state.wave] = e.target.value;
    $("#results").innerHTML = results();
  }
  if (["share-name", "share-target"].includes(e.target.id))
    state.drafts[draftKey()] = { name: $("#share-name").value, target: $("#share-target").value };
});
document.addEventListener("change", (e) => {
  if (e.target.id === "wave-select") {
    state.wave = e.target.value;
    render();
  }
  if (e.target.id === "layout") {
    state.layout = e.target.value;
    render();
  }
  if (e.target.id === "theme") {
    state.theme = e.target.value;
    render();
  }
  if (e.target.id === "channel") state.channel = e.target.value;
  if (e.target.id === "auto-update") state.autoUpdate = e.target.checked;
});

document.addEventListener("submit", (e) => {
  e.preventDefault();
  if (e.target.id === "share-form") submitShare();
  if (e.target.id === "join-form") {
    let u;
    try {
      u = new URL($("#join-server").value);
      if (!["https:", "http:"].includes(u.protocol) || u.username || u.password || u.search || u.hash)
        throw Error();
    } catch {
      $("#form-error").textContent = tr(
        "Bitte eine Serveradresse ohne Zugangsdaten, Query oder Fragment eingeben.",
        "Enter a server URL without credentials, query or fragment.",
      );
      return;
    }
    const name = $("#join-name").value;
    state.join = {
      id: crypto.randomUUID(),
      name: name + ".example",
      server: u.href.replace(/\/$/, ""),
      connected: true,
    };
    dialog(
      tr("Freigabe im Browser ausstehend", "Waiting for browser approval"),
      `<p class="dialog-copy">${esc(state.join.server)}</p><div class="banner"><div><strong>${tr("Beitritt zu", "Join")} ${esc(state.join.name)}</strong><p>${tr("Im echten Ablauf meldest du dich im Browser an und wählst den Wave. Dieses Fenster bleibt geöffnet.", "In the actual workflow, sign in using your browser and select the wave. This window stays open.")}</p></div></div><p class="note">${tr("Im Entwurf kannst du die erfolgreiche Browserfreigabe simulieren.", "In the prototype, simulate successful browser approval.")}</p>`,
      `<button data-action="close">${tr("Abbrechen", "Cancel")}</button><button class="primary" data-action="approve-join">${tr("Browserfreigabe simulieren", "Simulate browser approval")}</button>`,
    );
  }
  if (e.target.id === "certificate-form") {
    close();
    toast(
      tr(
        "Zertifikatsanforderung simuliert. Kein echtes Zertifikat erstellt.",
        "Certificate request simulated. No real certificate created.",
      ),
    );
  }
});
document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f" && !$("#modal").open) {
    e.preventDefault();
    state.page = "services";
    render();
    $("#search").focus();
    $("#search").select();
  }
  if (e.key === "Enter" && e.target.id === "search") {
    e.preventDefault();
    const first = $("#results button[data-open]");
    if (first) first.click();
  }
});
render();
