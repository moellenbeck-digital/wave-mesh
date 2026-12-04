import { type Locale, type Messages, messagesFor } from "@wave/i18n";
import type { ServiceTokenScope, ServiceTokenState } from "@/lib/control";

/**
 * The texts of the service-token page (ticket #191): the bearer tokens with
 * which another program manages one wave through `/api/v1`. What the control
 * server says about a refused name or scope arrives in the reader's language
 * already.
 */

const en = {
  back: "← Overview",
  title: (wave: string) => `Service tokens for ${wave}`,
  intro:
    "A service token lets another program manage this wave through the API — add and remove members, change ACL groups — without a web session. Every valid token may read; changing needs a scope. The API lives under {path}, the token goes in the header {header}.",
  scopesLabel: "What it may change",
  scopeName: (scope: ServiceTokenScope): string =>
    ({
      "members:write": "Members",
      "acl-groups:write": "ACL groups",
      "auth-keys:write": "Pre-auth keys",
    })[scope],
  scopeHint: (scope: ServiceTokenScope): string =>
    ({
      "members:write": "Invite people and add or remove members. Never owners or admins.",
      "acl-groups:write": "Add or remove single entries in the groups of the policy.",
      "auth-keys:write":
        "Issue single-use pre-auth keys so a member's device can log in without a browser click. Never for owners or admins.",
    })[scope],
  nameLabel: "Name",
  nameHint:
    "Lowercase letters, digits, dot, hyphen and underscore. The audit log calls the token by it: token:<name>.",
  daysLabel: "Valid for (days)",
  daysHint: (fallback: number, max: number) => `${fallback} days if empty, at most ${max}.`,
  create: "Create token",
  creating: "Creating…",
  createdTitle: "Token created",
  createdBody:
    "Copy it now. It is shown only this once and cannot be read back — if it is lost, make a new one.",
  copy: "Copy",
  copied: "Copied",
  done: "I have copied it",
  listTitle: "Tokens",
  none: "No tokens yet.",
  colName: "Name",
  colScopes: "Scopes",
  colCreated: "Created",
  colExpires: "Valid until",
  colLastUsed: "Last used",
  createdBy: (who: string, date: string) => `by ${who}, ${date}`,
  neverUsed: "never",
  stateName: (state: ServiceTokenState): string =>
    ({ usable: "valid", expired: "expired", revoked: "revoked" })[state],
  revoke: "Revoke",
  confirmRevoke: (name: string) =>
    `Revoke ${name}? Every program using it is turned away at once. This cannot be undone.`,
  refused: "The control server refused.",
  noScope: "Choose at least one scope.",
  tagsLabel: "Tags its keys may give",
  tagsHint:
    "Comma-separated, e.g. tag:kiosk. A tag decides what the policy lets a device reach, so only the tags listed here can be put on a device through this token. Empty: none.",
} satisfies Messages;

const de: typeof en = {
  back: "← Übersicht",
  title: (wave) => `Service-Tokens für ${wave}`,
  intro:
    "Mit einem Service-Token verwaltet ein anderes Programm diesen Wave über die API — Mitglieder aufnehmen und entfernen, ACL-Gruppen ändern — ohne Web-Sitzung. Lesen darf jedes gültige Token; Ändern braucht einen Bereich. Die API liegt unter {path}, das Token steht im Header {header}.",
  scopesLabel: "Was es ändern darf",
  scopeName: (scope) =>
    ({
      "members:write": "Mitglieder",
      "acl-groups:write": "ACL-Gruppen",
      "auth-keys:write": "Pre-Auth-Keys",
    })[scope],
  scopeHint: (scope) =>
    ({
      "members:write": "Personen einladen, Mitglieder aufnehmen und entfernen. Nie Eigentümer oder Admins.",
      "acl-groups:write": "Einzelne Einträge in den Gruppen der Policy hinzufügen oder entfernen.",
      "auth-keys:write":
        "Einmal-Pre-Auth-Keys ausstellen, mit denen sich ein Gerät eines Mitglieds ohne Browser-Klick anmeldet. Nie für Eigentümer oder Admins.",
    })[scope],
  nameLabel: "Name",
  nameHint:
    "Kleinbuchstaben, Ziffern, Punkt, Bindestrich und Unterstrich. Das Audit-Log nennt das Token so: token:<Name>.",
  daysLabel: "Gültig für (Tage)",
  daysHint: (fallback, max) => `Leer: ${fallback} Tage, höchstens ${max}.`,
  create: "Token erzeugen",
  creating: "Wird erzeugt…",
  createdTitle: "Token erzeugt",
  createdBody:
    "Kopiere es jetzt. Es wird nur dieses eine Mal angezeigt und lässt sich nicht wieder auslesen — ist es weg, erzeuge ein neues.",
  copy: "Kopieren",
  copied: "Kopiert",
  done: "Ich habe es kopiert",
  listTitle: "Tokens",
  none: "Noch keine Tokens.",
  colName: "Name",
  colScopes: "Bereiche",
  colCreated: "Erzeugt",
  colExpires: "Gültig bis",
  colLastUsed: "Zuletzt benutzt",
  createdBy: (who, date) => `von ${who}, ${date}`,
  neverUsed: "nie",
  stateName: (state) => ({ usable: "gültig", expired: "abgelaufen", revoked: "widerrufen" })[state],
  revoke: "Widerrufen",
  confirmRevoke: (name) =>
    `${name} widerrufen? Jedes Programm, das es benutzt, wird sofort abgewiesen. Das lässt sich nicht rückgängig machen.`,
  refused: "Der Control-Server hat abgelehnt.",
  noScope: "Wähle mindestens einen Bereich.",
  tagsLabel: "Tags, die seine Schlüssel vergeben dürfen",
  tagsHint:
    "Durch Komma getrennt, z. B. tag:kiosk. Ein Tag entscheidet, was ein Gerät laut Policy erreicht; über dieses Token lassen sich deshalb nur die hier genannten vergeben. Leer: keine.",
};

export type TokenMessages = typeof en;

export const tokenMessages = (locale: Locale): TokenMessages => messagesFor({ en, de }, locale);
