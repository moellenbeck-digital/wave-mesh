import { type Locale, type Messages, messagesFor } from "@wave/i18n";
import { z } from "zod";

/**
 * What the daemon has to say to a person, as a code and its parameters.
 *
 * The daemon runs as root under systemd, launchd or the Task Scheduler, with
 * no `LANG` of anyone's -- it cannot know which language the person at the
 * other end of the socket reads. So it says *what* happened, and the CLI or
 * the tray, which run as that person, say it in their language. Every reply
 * that carries a notice also carries the English sentence as `message`: an
 * older CLI reads only that, and the journal gets the same words.
 *
 * Parameters are strings, and what goes in them is data -- a URL, a version,
 * an error from somewhere deeper. A reason that comes from the network or the
 * filesystem stays as it came; translating it would mean guessing.
 */
export const Notice = z.object({
  code: z.string(),
  params: z.record(z.string(), z.string()).default({}),
});
export type Notice = z.infer<typeof Notice>;

const en = {
  "service-not-mapped": () => "this service has no saved local target",
  "local-service-failed": (p: Params) => `local service ${p.name}: ${p.reason}`,
  "local-service-url": () =>
    "use http(s)://localhost:port, http(s)://127.0.0.1:port or http(s)://[::1]:port without a path",
  "local-service-name": () => "use one DNS label, e.g. app, up to 63 characters",
  "local-service-busy": () =>
    "another local-service change is running for this wave; try again when it finishes",
  "not-enrolled": () => "not in any wave yet — `wave login <control-server-url>` joins one",
  "no-such-wave": (p: Params) => `not in a wave at ${p.name}; \`wave profiles\` lists the ones there are`,
  "ambiguous-wave": (p: Params) => `${p.name} fits ${p.count} waves (${p.urls}); name the full address`,
  "not-a-control-url": (p: Params) => `${p.name} is not a control server address`,
  "cert-which-wave": (p: Params) => `this device is in ${p.count} waves; name the one the certificate is for`,
  "cert-failed": (p: Params) =>
    `no certificate for ${p.names ?? (p.wildcard ? "the wave's wildcard" : p.controlUrl)}: ${p.reason}`,
  "expose-bad-name": (p: Params) =>
    `${p.name} is not a name under ${p.suffix}; use one name below the pier zone, e.g. app or app.${p.suffix}`,
  "expose-which-wave": (p: Params) => `this device is in ${p.count} waves; name the one the name is for`,
  "expose-bad-url": (p: Params) =>
    `${p.url} is not a local address; use http://host:port or https://host:port, with the port and nothing after it`,
  "expose-bad-port": (p: Params) => `${p.port} is not a port between 1 and 65535`,
  "expose-loop": (p: Params) =>
    `${p.url} is this device's own listener for the pier; name the service behind it`,
  "expose-port-busy": (p: Params) =>
    `something already listens on ${p.address}:${p.port}; the pier would reach it directly -- choose another port with --listen-port`,
  "pier-not-allowed": (p: Params) =>
    `the pier is not allowed for ${p.device}; next step: an owner or admin of the wave allows it on the device list in the browser (or an operator runs \`admin.ts allow-pier <wave> ${p.device}\`)`,
  "pier-refused": (p: Params) => `${p.name} was not put out: ${p.reason}`,
  "pier-failed": (p: Params) => `could not reach ${p.controlUrl}: ${p.reason}`,
  "unexpose-unknown": (p: Params) =>
    `${p.name} is not one of this device's names; \`wave expose --list\` shows them`,
  "unknown-command": () => "unknown command",
  "daemon-silent": () => "the daemon did not answer",
  "updates-from-source": () => "this daemon does not update itself (it runs from source)",
  "update-dev-build": () => "this is a development build, not a release",
  "update-package-managed": (p: Params) => `${p.path} belongs to a package manager, which updates it`,
  "update-not-installed-copy": (p: Params) =>
    `${p.path} is not the installed copy; only ${p.installed}, where \`wave install\` puts it, updates itself`,
  "update-admin-only": () =>
    "installing an update or changing its settings needs root or an Administrator: run it as root (sudo wave update) or from an elevated prompt",
  "cert-hook-removed": () =>
    "--hook was removed: a command run as root on every renewal was too much to hand out. Reload the service yourself when the certificate changes, e.g. with a systemd path unit or launchd WatchPaths on the certificate file",
  "update-busy": () => "an update is already being installed",
  "update-newest": (p: Params) => `${p.version} is the newest release on offer`,
  "update-installing": (p: Params) => `installing ${p.version}`,
  "update-failed": (p: Params) => `the update to ${p.version} failed: ${p.reason}`,
  "waiting-for-control": (p: Params) => `waiting for the control server … (${p.reason})`,
  "waiting-for-clock": () => "system clock is off, waiting for time synchronization …",
  "waiting-for-filter": (p: Params) =>
    `waiting to shut forwarding from the tunnel before bringing it up … (${p.reason})`,
  "device-limit": (p: Params) =>
    `this device was not added: its free account already holds ${p.used ?? p.limit} / ${p.limit} devices, counted across all its waves; next step: remove a device you no longer use (in the web app, or \`wave logout <wave>\` on it), or subscribe at ${p.upgradeUrl ?? "/account#plan"}`,
} satisfies Messages;

const de: typeof en = {
  "service-not-mapped": () => "Für diesen Dienst ist kein lokales Ziel gespeichert",
  "local-service-failed": (p: Params) => `Lokaler Dienst ${p.name}: ${p.reason}`,
  "local-service-url": () =>
    "Verwende http(s)://localhost:port, http(s)://127.0.0.1:port oder http(s)://[::1]:port ohne Pfad",
  "local-service-name": () => "Verwende ein DNS-Label, z. B. app, mit höchstens 63 Zeichen",
  "local-service-busy": () =>
    "Ein lokaler Dienst dieses Waves wird gerade geändert; versuche es danach erneut",
  "not-enrolled": () => "noch in keinem Wave — `wave login <control-server-url>` tritt einem bei",
  "no-such-wave": (p) => `kein Wave unter ${p.name}; \`wave profiles\` zeigt, welche es gibt`,
  "ambiguous-wave": (p) => `${p.name} passt auf ${p.count} Waves (${p.urls}); nenne die ganze Adresse`,
  "not-a-control-url": (p) => `${p.name} ist keine Adresse eines Control-Servers`,
  "cert-which-wave": (p) => `dieses Gerät ist in ${p.count} Waves; nenne den, für den das Zertifikat ist`,
  "cert-failed": (p) =>
    `kein Zertifikat für ${p.names ?? (p.wildcard ? "den Wildcard des Waves" : p.controlUrl)}: ${p.reason}`,
  "expose-bad-name": (p) =>
    `${p.name} ist kein Name unter ${p.suffix}; nimm genau einen Namen unterhalb der Pier-Zone, z. B. app oder app.${p.suffix}`,
  "expose-which-wave": (p) => `dieses Gerät ist in ${p.count} Waves; nenne den, für den der Name ist`,
  "expose-bad-url": (p) =>
    `${p.url} ist keine lokale Adresse; nimm http://host:port oder https://host:port, mit Port und ohne alles danach`,
  "expose-bad-port": (p) => `${p.port} ist kein Port zwischen 1 und 65535`,
  "expose-loop": (p) =>
    `${p.url} ist der eigene Listener dieses Geräts für den Pier; nenne den Dienst dahinter`,
  "expose-port-busy": (p) =>
    `auf ${p.address}:${p.port} lauscht schon etwas; der Pier erreichte es direkt -- nimm mit --listen-port einen anderen Port`,
  "pier-not-allowed": (p) =>
    `der Pier ist für ${p.device} nicht erlaubt; nächster Schritt: ein Owner oder Admin des Waves erlaubt ihn in der Geräteliste im Browser (oder ein Betreiber führt \`admin.ts allow-pier <wave> ${p.device}\` aus)`,
  "pier-refused": (p) => `${p.name} wurde nicht freigegeben: ${p.reason}`,
  "pier-failed": (p) => `${p.controlUrl} ist nicht erreichbar: ${p.reason}`,
  "unexpose-unknown": (p) =>
    `${p.name} gehört nicht zu den Namen dieses Geräts; \`wave expose --list\` zeigt sie`,
  "unknown-command": () => "unbekannter Befehl",
  "daemon-silent": () => "der Dienst hat nicht geantwortet",
  "updates-from-source": () => "dieser Dienst aktualisiert sich nicht selbst (er läuft aus dem Quelltext)",
  "update-dev-build": () => "das ist ein Entwicklungsbuild, kein Release",
  "update-package-managed": (p) => `${p.path} gehört einem Paketmanager, der es aktualisiert`,
  "update-not-installed-copy": (p) =>
    `${p.path} ist nicht die installierte Kopie; nur ${p.installed}, wohin \`wave install\` es legt, aktualisiert sich selbst`,
  "update-admin-only": () =>
    "ein Update zu installieren oder seine Einstellungen zu ändern ist root oder einem Administrator vorbehalten: als root ausführen (sudo wave update) oder in einer Eingabeaufforderung mit Administratorrechten",
  "cert-hook-removed": () =>
    "--hook gibt es nicht mehr: ein Befehl, der bei jeder Erneuerung als root läuft, war zu viel Vollmacht. Lade den Dienst selbst neu, wenn sich das Zertifikat ändert, z. B. mit einer systemd-Path-Unit oder launchd-WatchPaths auf die Zertifikatsdatei",
  "update-busy": () => "ein Update wird schon installiert",
  "update-newest": (p) => `${p.version} ist das neueste angebotene Release`,
  "update-installing": (p) => `installiere ${p.version}`,
  "update-failed": (p) => `das Update auf ${p.version} ist gescheitert: ${p.reason}`,
  "waiting-for-control": (p) => `wartet auf den Control-Server … (${p.reason})`,
  "waiting-for-clock": () => "Systemuhr weicht ab, warte auf Zeitsynchronisation …",
  "waiting-for-filter": (p) =>
    `die Weiterleitung aus dem Tunnel lässt sich noch nicht sperren, er kommt erst danach hoch … (${p.reason})`,
  "device-limit": (p) =>
    `dieses Gerät wurde nicht hinzugefügt: sein kostenloses Konto hält schon ${p.used ?? p.limit} / ${p.limit} Geräte, gezählt über alle seine Waves; nächster Schritt: Entferne ein Gerät, das du nicht mehr brauchst (in der Web-Oberfläche oder mit \`wave logout <Wave>\` an ihm), oder schließe ein Abo ab unter ${p.upgradeUrl ?? "/account#plan"}`,
};

type Params = Record<string, string | undefined>;
export type NoticeCode = keyof typeof en;

const catalogs = { en, de };

/** A notice to send: its code is checked here, so a typo cannot reach the wire. */
export const notice = (code: NoticeCode, params: Record<string, string> = {}): Notice => ({ code, params });

/**
 * The notice in a person's language. Null for a code this build does not know
 * -- a newer daemon -- so the caller falls back to the English `message` that
 * came with it rather than printing a code.
 */
export function noticeText(value: Notice, locale: Locale = "en"): string | null {
  const messages = messagesFor(catalogs, locale);
  if (!Object.hasOwn(messages, value.code)) return null;
  return messages[value.code as NoticeCode](value.params);
}

/** The English sentence for the wire's `message` field and for the log. */
export const englishText = (value: Notice): string => noticeText(value, "en") ?? value.code;

/** What a reply means to a person: the notice when known, the English text otherwise. */
export function readNotice(
  reply: { message?: string | null; notice?: Notice | null },
  locale: Locale,
): string | null {
  return (reply.notice ? noticeText(reply.notice, locale) : null) ?? reply.message ?? null;
}
