import type { Locale, Messages } from "@wave/i18n";
import type { Counts, ProblemReason } from "./billing/migrate-accounts.ts";
import { UPGRADE_PATH } from "./billing/plan.ts";
import type { ServerCapacity } from "./net/capacity.ts";

/**
 * What `wave-admin` says, in the language of the machine it runs on.
 *
 * Command names, flags, selectors and the JSON shapes stay as they are in both
 * languages: they are what gets typed back. Dates stay ISO for the same
 * reason -- an operator pastes them into a query or a ticket.
 */
const en = {
  usageTitle: "usage:",
  usageNotes: `<wave> is a wave name, a wave id or the address of its owner.
set-acl reads a policy from a file, or from a pipe with -; without one every device reaches
every other. acl prints the policy and who reaches whom under it.
set-dns-provider reads the credential from the terminal or from a pipe. cloudflare, hetzner and
ionos take one token; inwx takes an account and asks for its parts, or reads
{"user":"…","password":"…","totpSecret":"…"} from a pipe.
set-pier makes one device the pier of the wave (D12), says the public address the world reaches
it at and points *.pier.<domain> there (--label names another zone than "pier"); allow-pier lets
a device put names through it, deny-pier takes its names back. set-shared-pier makes a device the
shared pier of the server, used by every wave without a pier of its own; pier-zone chooses
whether such a wave's names go under the shared pier domain (shared) or its own (own).`,

  // --- credentials ----------------------------------------------------------
  ionosPrompt: (suffix: string) => `IONOS API key, <public prefix>.<secret> (${suffix}): `,
  tokenPrompt: (kind: string, suffix: string) => `API token for ${kind} (${suffix}): `,
  inwxIntro: (suffix: string) => `INWX signs in with an account rather than a token (${suffix}).`,
  inwxScope: [
    "Worth knowing: it has nothing that can be scoped to one zone, so this credential can",
    "do everything the account can. A sub-account for this domain alone is the way to narrow it.",
  ].join("\n"),
  inwxUser: "  INWX username: ",
  inwxPassword: "  INWX password (not echoed): ",
  inwxTotp: "  TOTP shared secret, empty if the account has no 2FA: ",

  // --- finding things -------------------------------------------------------
  noWaveMatches: (selector: string) => `no wave matches ${selector}`,
  severalWaves: (selector: string, list: string) =>
    `${selector} matches several waves -- name one of them:\n${list}`,
  ambiguousEntry: (name: string, id: string, owner: string | null) =>
    `  ${name} (${id}), owner ${owner ?? "unknown"}`,
  noDevice: (host: string, wave: string) => `no device called ${host} in ${wave}`,
  noAccount: (email: string) => `no account for ${email}`,

  // --- DNS and certificates -------------------------------------------------
  providerMustBe: (kinds: string) => `provider must be one of ${kinds}`,
  placeholderSuffix: (wave: string, suffix: string) =>
    `${wave} still uses the placeholder ${suffix}; set-domain first`,
  manualMode: (wave: string) => `${wave} answers dns-01 by hand; no credential is stored.`,
  manualRecord: "`wave cert` on a device prints the record to create and waits for it.",
  manualRenewals: "Renewals then need a person too -- a provider is the only way around that.",
  noDnsSecret: "WAVE_DNS_SECRET is not set; without it a token would have to be stored in the clear",
  noCredential: "no credential given",
  credentialCannotWrite: (suffix: string, reason: string) =>
    `the credential could not write ${suffix}: ${reason}`,
  writesThrough: (wave: string, suffix: string, kind: string) => `${wave} writes ${suffix} through ${kind}.`,
  devicesCanAskCerts: "Devices can now ask for certificates with `wave cert`.",
  providerSet: (wave: string, suffix: string, provider: string, at: string) =>
    `${wave} (${suffix}): ${provider}, set ${at}`,
  noProvider: (wave: string, suffix: string) => `${wave} (${suffix}): no DNS credential, so no certificates`,
  providerRemoved: (wave: string) =>
    `${wave} has no DNS credential any more; issued certificates keep working until they expire.`,
  hadNoProvider: (wave: string) => `${wave} had no DNS credential`,
  certUntil: (at: string) => `until ${at}`,
  noCertificates: "  no certificates",
  wildcardDenied: (host: string, suffix: string) => `${host} may no longer ask for *.${suffix}.`,
  wildcardAllowed: (host: string, suffix: string) => `${host} may now ask for *.${suffix} and ${suffix}.`,
  wildcardWarning: [
    "Whoever holds that certificate's key can serve every name in the wave,",
    "so it belongs on a machine you would trust with all of them.",
  ].join("\n"),

  // --- the pier (D12) -------------------------------------------------------
  pierAllowed: (host: string) => `${host} may now put names into the open network through the pier.`,
  pierDenied: (host: string, count: number) =>
    count === 0
      ? `${host} may no longer put names into the open network.`
      : `${host} may no longer put names into the open network; ${count} name${count === 1 ? " was" : "s were"} taken back.`,
  pierWarning: [
    "A name through the pier is reachable by anyone on the internet, and what answers",
    "behind it is the device's own service. Allow it only for a device whose services",
    "you would put on a public address.",
  ].join("\n"),
  pierSet: (host: string, addresses: string, zone: string) =>
    `${host} is now the pier of this wave, reached by the world at ${addresses}; names go under ${zone}.`,
  pierSetWarning: [
    "A pier is a member of the wave with a public address -- treat it like a bastion host:",
    "its own machine and nothing else on it. Until policies hold it back, whoever takes it",
    "over is inside the wave.",
  ].join("\n"),
  pierCleared: (host: string) =>
    `${host} is no longer the pier of this wave; its names stay, and wait for the next one.`,
  noPierHost: (wave: string) => `${wave} has no pier`,
  sharedPierSet: (host: string, addresses: string, domain: string | null) =>
    `${host} is now the shared pier of this server, reached by the world at ${addresses}; ` +
    (domain
      ? `every wave without a pier of its own puts names out through it, under <random>.${domain}.`
      : "WAVE_SHARED_PIER_DOMAIN is not set, so waves can use it only under their own domain (pier-zone own)."),
  sharedPierWarning: [
    "The shared pier is a peer of every device that puts a name out through it, in every wave.",
    "Those devices let it reach only their claimed ports, but give it a machine of its own and",
    "nothing else, and keep its hosting wave for it alone.",
  ].join("\n"),
  sharedPierCleared: (host: string) =>
    `${host} is no longer the shared pier; the names put out through it stay, and wait for the next one.`,
  noSharedPier: "this server has no shared pier",
  useClearSharedPier: "that is the shared pier of this server; use clear-shared-pier",
  pierZoneIs: (wave: string, mode: string, zone: string) => `${wave}: pier zone ${zone} (${mode})`,
  pierNeedsAddress: "a pier needs a public address: --ipv4 and/or --ipv6",
  pierRecordPublished: (name: string) => `  ${name}: public records written`,
  pierRecordRemoved: (name: string) => `  ${name}: public records removed`,
  pierRecordCreate: (type: string, name: string, value: string) =>
    `  create by hand: ${name}  ${type}  ${value}`,
  pierRecordDelete: (type: string, name: string, value: string) =>
    `  delete by hand: ${name}  ${type}  ${value}`,
  pierDnsUnconfigured: (wave: string) =>
    `${wave} has no DNS credential, so no record is written -- set one with set-dns-provider, or manual.`,
  pierDnsFailed: (name: string, why: string) => `  ${name}: the DNS provider refused: ${why}`,

  // --- services and keys ----------------------------------------------------
  via: (host: string) => `via ${host}`,
  noServices: "  no services",
  serviceRemoved: (name: string, wave: string) =>
    `${name} is gone from ${wave}; a running operator would declare it again.`,
  noService: (name: string, wave: string) => `no service called ${name} in ${wave}`,
  noOwnerToEnrolFor: (wave: string) => `${wave} has no owner account to enrol devices for`,
  keyEnrols: (wave: string, until: string) => `This key enrols devices into ${wave} until ${until}.`,
  keyShownOnce: "It is shown once; it cannot be read back, only replaced.",
  keyState: (state: "revoked" | "expired" | "used" | "usable"): string =>
    ({ revoked: "revoked", expired: "expired", used: "used", usable: "usable" })[state],
  keyKind: (reusable: boolean): string => (reusable ? "reusable" : "single use"),
  keyDevices: (n: number) => `${n} device(s)`,
  noKeys: "  no pre-auth keys",
  keyRevoked: (id: string) => `${id} cannot enrol anything any more; devices that used it keep their place.`,
  noUsableKey: (id: string, wave: string) => `no usable key ${id} in ${wave}`,
  tokenManages: (wave: string, until: string) =>
    `This token manages ${wave} through the API (/api/v1) until ${until}.`,
  tokenScopes: (scopes: string) => `Scopes: ${scopes}`,
  tokenTags: (tags: string) => `Tags its keys may give: ${tags}`,
  tokenExample: (url: string) => `Try it: curl -H "Authorization: Bearer <token>" ${url}`,
  noTokens: "  no service tokens",
  tokenLastUsed: (when: string | null) => (when ? `last used ${when}` : "never used"),
  tokenRevoked: (name: string) => `${name} is revoked and cannot call the API any more.`,
  noUsableToken: (id: string, wave: string) => `no usable service token ${id} in ${wave}`,
  badTokenScopes: (valid: string) => `give at least one scope with --scopes a,b; valid: ${valid}`,
  badTokenName: "the name is lowercase letters, digits, dot, hyphen or underscore (at most 63 characters)",
  tokenNameTaken: (name: string, wave: string) => `${wave} already has a live token called ${name}`,
  badTokenDays: (max: number) => `--days must be between 1 and ${max}`,
  badTokenTags: "--tags takes tag:<name>,…, and only together with the scope auth-keys:write",
  serverTokenManages: (until: string) =>
    `This token calls the operator API (/api/v1/server) until ${until}; it is bound to no wave.`,
  serverTokenNeedsCidrs:
    "Note: SERVER_API_ALLOWED_CIDRS is empty on this machine, so the operator API refuses every request until it is set.",
  serverTokenExample: (url: string) => `Try it: curl -H "Authorization: Bearer <token>" ${url}`,
  noServerTokens: "  no server tokens",
  serverTokenRevoked: (name: string) => `${name} is revoked and cannot call the operator API any more.`,
  noUsableServerToken: (id: string) => `no usable server token ${id}`,
  badServerTokenScopes: (valid: string) => `give at least one scope with --scopes a,b; valid: ${valid}`,
  serverTokenNameTaken: (name: string) => `a live server token called ${name} exists already`,
  serverTokenTags: (tags: string) => `Tags its device keys may give: ${tags}`,
  badServerTokenTags: "--tags takes tag:<name>,…, and only together with the scope device-keys:write",

  // --- audit and policy -----------------------------------------------------
  newestFirst: (wave: string, suffix: string) => `${wave} (${suffix}), newest first`,
  nothingRecorded: "  nothing recorded yet",
  noPolicy: (wave: string) => `${wave} has no policy: every device reaches every other.`,
  policyVersion: (version: number, at: string) => `\nversion ${version}, set ${at}. Under it:`,
  everyDeviceEnforces: "\nEvery device enforces its ports.",
  netmapOnly: "\nThese devices are limited by the netmap only, not in their ports:",
  notJson: (reason: string) => `not JSON: ${reason}`,
  note: (warning: string) => `  note: ${warning}`,
  refused: (errors: string) => `refused:\n${errors}`,
  policySet: (wave: string, version: number) => `${wave}: policy version ${version}. Under it:`,
  withinThirtySeconds: "Connected devices get the new netmap within thirty seconds.",
  policyRemoved: (wave: string) => `${wave} has no policy any more: every device reaches every other.`,
  hadNoPolicy: (wave: string) => `${wave} had no policy`,
  badTags: (bad: string) => `not a tag: ${bad} (tags look like tag:nas)`,
  untagged: (host: string) => `${host} has no tags: it counts as its owner's again.`,
  judgedByTags: "The policy now judges it by these tags alone, no longer as its owner's device.",

  // --- the wave itself ------------------------------------------------------
  suffixTaken: (domain: string) => `another wave already answers for ${domain}`,
  domainHasPiers: (wave: string, names: string[]) =>
    `${wave} still has names in the open network (${names.join(", ")}); ` +
    "remove them first (`wave expose --remove <name>` on the device, or `deny-pier`), then set the domain",
  domainHasPier: (wave: string, hostname: string, zone: string) =>
    `${wave} has a pier (${hostname}) with a record for *.${zone}; ` +
    "`clear-pier` first, then set the domain, then `set-pier` again",
  namesNow: (wave: string, domain: string) => `${wave}: names are now <host>.${domain}`,
  nextNetmap: "Connected nodes pick this up with their next netmap.",
  deleteSummary: (wave: string, suffix: string, devices: number, members: number) =>
    `${wave} (${suffix}) has ${devices} device(s) and ${members} member(s).`,
  deleteWarning: "Deleting it cannot be undone: every device loses its enrolment.",
  typeToConfirm: (wave: string) => `Type ${wave} to confirm: `,
  notDeleted: "Not deleted.",
  deleted: (wave: string, devices: number) =>
    `${wave} is gone, with ${devices} device(s). Connected ones drop on their next request.`,

  // --- people and devices ---------------------------------------------------
  deviceCount: (n: number) => `${n} ${n === 1 ? "device" : "devices"}`,
  invitedLine: (email: string, role: string, until: string) =>
    `  invited ${email} as ${role}, until ${until}`,
  neverSeen: "never seen",
  versionUnknown: "  version unknown",
  noDevices: "  no devices",
  deviceRemoved: (host: string, wave: string) =>
    `${host} is out of ${wave}; it has to be let in again with wave login.`,
  peerGone: "Nodes still running lose the peer with their next netmap.",
  peersGone: "Nodes still running lose the peers with their next netmap.",
  noAccountHint: (email: string) =>
    `no account for ${email}. Create one with set-password, or use invite to let them in themselves.`,
  memberAdded: (email: string, role: string, wave: string) => `${email} is now ${role} of ${wave}.`,
  memberExisted: (email: string, wave: string, role: string) =>
    `${email} was already in ${wave}; role is ${role}.`,
  notInWave: (email: string, wave: string) => `${email} is not in ${wave}`,
  ownsWave: (email: string, wave: string) =>
    `${email} owns ${wave}; hand ownership over before removing them.`,
  notAllowed: "not allowed",
  memberRemoved: (email: string, wave: string, devices: number) =>
    `${email} is out of ${wave}; ${devices} device(s) removed with them.`,
  notAnEmail: (email: string) => `not an email address: ${email}`,
  noOwnerToInviteFor: (wave: string) => `${wave} has no owner account to invite on behalf of`,
  sendLink: (email: string, until: string) => `Send ${email} this link. It works once, until ${until}:`,
  inviteRevoked: (email: string) => `The invitation for ${email} no longer works.`,
  noSeatLeft: (wave: string, seats: number) =>
    `${wave} is booked for ${seats} people, open invitations included. More seats come with the subscription.`,
  accountNoSeatLeft: (wave: string, limit: number, used: number, free: boolean) =>
    free
      ? `${wave} belongs to a free account, which holds up to ${limit} people across all its waves, open invitations included; it holds ${used} / ${limit}. A person in several waves counts once. Next step: withdraw an invitation (\`revoke-invite\`), or the owner subscribes at ${UPGRADE_PATH}.`
      : `${wave} belongs to an account booked for ${limit} people across its waves, open invitations included; it holds ${used} / ${limit}. Next step: withdraw an invitation, or the owner books more seats at ${UPGRADE_PATH}.`,
  noInvite: (email: string, wave: string) => `no open invitation for ${email} in ${wave}`,
  billedNotDeletable: (wave: string, state: string) =>
    `${wave} is a booked wave (subscription ${state}). Cancel the subscription; the wave is deleted after the retention.`,

  // --- migrate-accounts (customer accounts, not users, not identities) -------
  migrateNothing: (counts: Counts) =>
    `nothing to do: every booked wave already belongs to a customer account (${counts.customerAccounts} accounts).`,
  migrateCounts: (title: string, c: Counts) =>
    [
      `${title}:`,
      `  waves                         ${c.waves}`,
      `  wave_members                  ${c.waveMembers}`,
      `  nodes (devices)               ${c.nodes}`,
      `  auth keys                     ${c.authKeys}`,
      `  wave_billing                  ${c.waveBilling}`,
      `  customer accounts             ${c.customerAccounts}`,
      `  waves without account         ${c.wavesWithoutAccount} (booked ones: ${c.billedWavesWithoutAccount})`,
    ].join("\n"),
  capacity: (c: ServerCapacity) =>
    [
      `address container ${c.container}: ${(c.usedShare * 100).toFixed(2)}% taken (${c.usedAddresses} of ${c.totalAddresses} addresses)`,
      "blocks held:",
      ...(c.used.length === 0 ? ["  none"] : c.used.map((e) => `  /${e.prefixLength}: ${e.blocks}`)),
      "blocks still free (not additive: a free /16 is also 256 free /24s):",
      ...c.free.map((e) => `  /${e.prefixLength}: ${e.blocks} of ${e.total}`),
      `reserve for billed waves: ${c.reserve.blocks} whole /16 -- ${c.reserve.free} free now`,
      ...(c.outside > 0 ? [`${c.outside} wave(s) lie outside the container and are not counted`] : []),
      c.reserve.below
        ? "BELOW RESERVE: free sign-ups are refused until blocks are freed or WAVE_IPV4_CONTAINER is enlarged"
        : "reserve holds",
    ].join("\n"),
  migrateBefore: "before",
  migrateAfter: "after",
  migrateAfterDry: "after (projected, nothing written)",
  migrateAssign: (wave: string, account: string | null, owner: string, created: boolean) =>
    `  wave ${wave} -> ${account ?? "(new account)"}${created ? " (new)" : ""}, owner user ${owner}`,
  migrateDone: (dryRun: boolean, accounts: number, waves: number) =>
    dryRun
      ? `dry run: ${accounts} customer accounts would be made, ${waves} waves assigned. Nothing was written.`
      : `${accounts} customer accounts made, ${waves} waves assigned; devices, keys and subscriptions untouched.`,
  migrateBlocked: (cases: number) =>
    `stopped, nothing written: ${cases} case(s) need a decision from the operator. Nothing is merged or guessed by address.`,
  migrateProblem: (wave: string, user: string, reason: ProblemReason, detail: string) =>
    `  wave ${wave}, user ${user}: ${
      {
        "owner-mismatch": "the owner is not the one wave member with the role owner",
        "duplicate-address": "the owner shares an address with another user (duplicate identity)",
        "no-address": "the owner has no address",
        "split-owners": "booked waves are owned by different users of the same address",
      }[reason]
    } [${detail}]`,
  migrateHint:
    "Sort the cases out (for instance with the account linking in the web interface), then run the command again.",
  migrateInvariant: (counter: string, before: number, after: number) =>
    `rolled back, nothing written: the count ${counter} changed during the run (${before} -> ${after}).`,

  // --- set-password ---------------------------------------------------------
  passwordFor: (email: string) => `Password for ${email}: `,
  repeat: "Repeat: ",
  passwordTooShort: "Password must be at least 12 characters.",
  passwordsDiffer: "Passwords do not match.",
  twoFactorOff: (email: string) =>
    `Two-factor sign-in is off for ${email}; the password alone signs in again, and the recovery codes are void.`,
  twoFactorWasOff: (email: string) => `${email} had no two-factor sign-in.`,
  waveDeferred: "no wave: an invitation is waiting for this address",
  waveBooked: "no wave: on this server waves come from a subscription (create-wave makes one by hand)",
  waveCreated: (name: string, id: string, suffix: string, email: string) =>
    `Created ${name} (${id}) under ${suffix}, owned by ${email}. It has no subscription: no seat limit, no pause.`,
  waveNote: (id: string, created: boolean) => `wave ${id}${created ? " created" : ""}`,
  accountSaved: (created: boolean, email: string, userId: string, note: string) =>
    `${created ? "Created" : "Updated"} ${email} (${userId}); ${note}.`,
} satisfies Messages;

const de: typeof en = {
  usageTitle: "Aufruf:",
  usageNotes: `<wave> ist ein Wave-Name, eine Wave-Id oder die Adresse seines Eigentümers.
set-acl liest eine Policy aus einer Datei oder mit - aus einer Pipe; ohne Policy erreicht jedes
Gerät jedes andere. acl druckt die Policy und wer danach wen erreicht.
set-dns-provider liest die Zugangsdaten vom Terminal oder aus einer Pipe. cloudflare, hetzner und
ionos nehmen einen Token; inwx nimmt ein Konto und fragt nach seinen Teilen, oder liest
{"user":"…","password":"…","totpSecret":"…"} aus einer Pipe.
set-pier macht ein Gerät zum Pier des Waves (D12), nennt die öffentliche Adresse, unter der es
erreichbar ist, und stellt *.pier.<domain> darauf (--label nennt eine andere Zone als „pier“);
allow-pier erlaubt einem Gerät, Namen darüber freizugeben, deny-pier nimmt sie zurück.
set-shared-pier macht ein Gerät zum geteilten Pier des Servers, den jeder Wave ohne eigenen Pier
nutzt; pier-zone wählt, ob dessen Namen unter der Domain des geteilten Piers liegen (shared) oder
unter der eigenen (own).`,

  ionosPrompt: (suffix) => `IONOS-API-Schlüssel, <öffentliches Präfix>.<Geheimnis> (${suffix}): `,
  tokenPrompt: (kind, suffix) => `API-Token für ${kind} (${suffix}): `,
  inwxIntro: (suffix) => `INWX meldet sich mit einem Konto an, nicht mit einem Token (${suffix}).`,
  inwxScope: [
    "Gut zu wissen: Dort lässt sich nichts auf eine Zone beschränken, diese Zugangsdaten können",
    "also alles, was das Konto kann. Ein Sub-Account nur für diese Domain grenzt das ein.",
  ].join("\n"),
  inwxUser: "  INWX-Benutzername: ",
  inwxPassword: "  INWX-Passwort (wird nicht angezeigt): ",
  inwxTotp: "  TOTP-Geheimnis, leer, wenn das Konto keine 2FA hat: ",

  noWaveMatches: (selector) => `kein Wave passt zu ${selector}`,
  severalWaves: (selector, list) => `${selector} passt zu mehreren Waves -- nenne einen davon:\n${list}`,
  ambiguousEntry: (name, id, owner) => `  ${name} (${id}), Eigentümer ${owner ?? "unbekannt"}`,
  noDevice: (host, wave) => `kein Gerät namens ${host} in ${wave}`,
  noAccount: (email) => `kein Konto für ${email}`,

  providerMustBe: (kinds) => `der Provider muss einer von ${kinds} sein`,
  placeholderSuffix: (wave, suffix) => `${wave} nutzt noch den Platzhalter ${suffix}; zuerst set-domain`,
  manualMode: (wave) => `${wave} beantwortet dns-01 von Hand; es werden keine Zugangsdaten gespeichert.`,
  manualRecord: "`wave cert` auf einem Gerät nennt den anzulegenden Record und wartet darauf.",
  manualRenewals: "Erneuerungen brauchen dann ebenfalls einen Menschen -- nur ein Provider erspart das.",
  noDnsSecret: "WAVE_DNS_SECRET ist nicht gesetzt; ohne es müsste ein Token im Klartext gespeichert werden",
  noCredential: "keine Zugangsdaten angegeben",
  credentialCannotWrite: (suffix, reason) =>
    `mit diesen Zugangsdaten lässt sich ${suffix} nicht schreiben: ${reason}`,
  writesThrough: (wave, suffix, kind) => `${wave} schreibt ${suffix} über ${kind}.`,
  devicesCanAskCerts: "Geräte können jetzt mit `wave cert` Zertifikate anfordern.",
  providerSet: (wave, suffix, provider, at) => `${wave} (${suffix}): ${provider}, gesetzt ${at}`,
  noProvider: (wave, suffix) => `${wave} (${suffix}): keine DNS-Zugangsdaten, also keine Zertifikate`,
  providerRemoved: (wave) =>
    `${wave} hat keine DNS-Zugangsdaten mehr; ausgestellte Zertifikate gelten weiter, bis sie ablaufen.`,
  hadNoProvider: (wave) => `${wave} hatte keine DNS-Zugangsdaten`,
  certUntil: (at) => `bis ${at}`,
  noCertificates: "  keine Zertifikate",
  wildcardDenied: (host, suffix) => `${host} darf *.${suffix} nicht mehr anfordern.`,
  wildcardAllowed: (host, suffix) => `${host} darf jetzt *.${suffix} und ${suffix} anfordern.`,
  wildcardWarning: [
    "Wer den Schlüssel dieses Zertifikats hat, kann jeder Name im Wave sein,",
    "es gehört also auf eine Maschine, der du alle davon anvertrauen würdest.",
  ].join("\n"),

  // --- der Pier (D12) -------------------------------------------------------
  pierAllowed: (host) => `${host} darf jetzt Namen über den Pier ins offene Netz stellen.`,
  pierDenied: (host, count) =>
    count === 0
      ? `${host} darf keine Namen mehr ins offene Netz stellen.`
      : `${host} darf keine Namen mehr ins offene Netz stellen; ${count} ${count === 1 ? "Name wurde" : "Namen wurden"} zurückgenommen.`,
  pierWarning: [
    "Ein Name über den Pier ist für jeden im Internet erreichbar, und dahinter antwortet der",
    "eigene Dienst des Geräts. Erlaube es nur für ein Gerät, dessen Dienste du an eine",
    "öffentliche Adresse stellen würdest.",
  ].join("\n"),
  pierSet: (host, addresses, zone) =>
    `${host} ist jetzt der Pier dieses Waves, aus dem Netz erreichbar unter ${addresses}; Namen liegen unter ${zone}.`,
  pierSetWarning: [
    "Ein Pier ist Mitglied des Waves mit einer öffentlichen Adresse -- behandle ihn wie einen",
    "Bastion-Host: eigene Maschine, sonst nichts darauf. Solange Policies ihn nicht zurückhalten,",
    "ist drin im Wave, wer ihn übernimmt.",
  ].join("\n"),
  pierCleared: (host) =>
    `${host} ist nicht mehr der Pier dieses Waves; seine Namen bleiben und warten auf den nächsten.`,
  noPierHost: (wave) => `${wave} hat keinen Pier`,
  sharedPierSet: (host, addresses, domain) =>
    `${host} ist jetzt der geteilte Pier dieses Servers, aus dem Netz erreichbar unter ${addresses}; ` +
    (domain
      ? `jeder Wave ohne eigenen Pier stellt Namen darüber ins Netz, unter <zufall>.${domain}.`
      : "WAVE_SHARED_PIER_DOMAIN ist nicht gesetzt, Waves können ihn also nur unter ihrer eigenen Domain nutzen (pier-zone own)."),
  sharedPierWarning: [
    "Der geteilte Pier ist Peer jedes Geräts, das über ihn einen Namen ins Netz stellt, in jedem Wave.",
    "Diese Geräte lassen ihn nur an ihre beanspruchten Ports, aber gib ihm eine eigene Maschine,",
    "sonst nichts darauf, und lass seinen Hosting-Wave ihm allein.",
  ].join("\n"),
  sharedPierCleared: (host) =>
    `${host} ist nicht mehr der geteilte Pier; die darüber vergebenen Namen bleiben und warten auf den nächsten.`,
  noSharedPier: "dieser Server hat keinen geteilten Pier",
  useClearSharedPier: "das ist der geteilte Pier dieses Servers; nimm clear-shared-pier",
  pierZoneIs: (wave, mode, zone) => `${wave}: Pier-Zone ${zone} (${mode})`,
  pierNeedsAddress: "ein Pier braucht eine öffentliche Adresse: --ipv4 und/oder --ipv6",
  pierRecordPublished: (name) => `  ${name}: öffentliche Records geschrieben`,
  pierRecordRemoved: (name) => `  ${name}: öffentliche Records entfernt`,
  pierRecordCreate: (type, name, value) => `  von Hand anlegen: ${name}  ${type}  ${value}`,
  pierRecordDelete: (type, name, value) => `  von Hand löschen: ${name}  ${type}  ${value}`,
  pierDnsUnconfigured: (wave) =>
    `${wave} hat keine DNS-Zugangsdaten, also wird kein Record geschrieben -- set-dns-provider oder manual einrichten.`,
  pierDnsFailed: (name, why) => `  ${name}: der DNS-Provider hat abgelehnt: ${why}`,

  via: (host) => `über ${host}`,
  noServices: "  keine Dienste",
  serviceRemoved: (name, wave) =>
    `${name} ist aus ${wave} entfernt; ein laufender Operator würde ihn wieder melden.`,
  noService: (name, wave) => `kein Dienst namens ${name} in ${wave}`,
  noOwnerToEnrolFor: (wave) => `${wave} hat kein Eigentümerkonto, für das Geräte angemeldet werden könnten`,
  keyEnrols: (wave, until) => `Dieser Schlüssel meldet bis ${until} Geräte in ${wave} an.`,
  keyShownOnce: "Er wird einmal angezeigt; er lässt sich nicht wieder auslesen, nur ersetzen.",
  keyState: (state) =>
    ({ revoked: "widerrufen", expired: "abgelaufen", used: "verbraucht", usable: "gültig" })[state],
  keyKind: (reusable) => (reusable ? "mehrfach" : "einmalig"),
  keyDevices: (n) => `${n} Gerät(e)`,
  noKeys: "  keine Pre-Auth-Keys",
  keyRevoked: (id) => `${id} meldet nichts mehr an; Geräte, die ihn benutzt haben, behalten ihren Platz.`,
  noUsableKey: (id, wave) => `kein gültiger Schlüssel ${id} in ${wave}`,
  tokenManages: (wave, until) => `Dieses Token verwaltet ${wave} über die API (/api/v1) bis ${until}.`,
  tokenScopes: (scopes) => `Bereiche: ${scopes}`,
  tokenTags: (tags) => `Tags, die seine Schlüssel vergeben dürfen: ${tags}`,
  tokenExample: (url) => `Zum Ausprobieren: curl -H "Authorization: Bearer <Token>" ${url}`,
  noTokens: "  keine Service-Tokens",
  tokenLastUsed: (when) => (when ? `zuletzt benutzt ${when}` : "nie benutzt"),
  tokenRevoked: (name) => `${name} ist widerrufen und kann die API nicht mehr aufrufen.`,
  noUsableToken: (id, wave) => `kein gültiges Service-Token ${id} in ${wave}`,
  badTokenScopes: (valid) => `Gib mindestens einen Bereich mit --scopes a,b an; gültig: ${valid}`,
  badTokenName:
    "Der Name besteht aus Kleinbuchstaben, Ziffern, Punkt, Bindestrich oder Unterstrich (höchstens 63 Zeichen)",
  tokenNameTaken: (name, wave) => `${wave} hat schon ein gültiges Token namens ${name}`,
  badTokenDays: (max) => `--days muss zwischen 1 und ${max} liegen`,
  badTokenTags: "--tags nimmt tag:<name>,…, und nur zusammen mit dem Bereich auth-keys:write",
  serverTokenManages: (until) =>
    `Dieses Token ruft die Betreiber-API (/api/v1/server) bis ${until} auf; es gehört zu keinem Wave.`,
  serverTokenNeedsCidrs:
    "Hinweis: SERVER_API_ALLOWED_CIDRS ist auf dieser Maschine leer, die Betreiber-API weist deshalb jede Anfrage ab, bis es gesetzt ist.",
  serverTokenExample: (url) => `Zum Ausprobieren: curl -H "Authorization: Bearer <Token>" ${url}`,
  noServerTokens: "  keine Server-Tokens",
  serverTokenRevoked: (name) => `${name} ist widerrufen und kann die Betreiber-API nicht mehr aufrufen.`,
  noUsableServerToken: (id) => `kein gültiges Server-Token ${id}`,
  badServerTokenScopes: (valid) => `Gib mindestens einen Bereich mit --scopes a,b an; gültig: ${valid}`,
  serverTokenNameTaken: (name) => `ein gültiges Server-Token namens ${name} gibt es schon`,
  serverTokenTags: (tags) => `Tags, die seine Geräteschlüssel vergeben dürfen: ${tags}`,
  badServerTokenTags: "--tags nimmt tag:<name>,…, und nur zusammen mit dem Bereich device-keys:write",

  newestFirst: (wave, suffix) => `${wave} (${suffix}), neueste zuerst`,
  nothingRecorded: "  noch nichts aufgezeichnet",
  noPolicy: (wave) => `${wave} hat keine Policy: jedes Gerät erreicht jedes andere.`,
  policyVersion: (version, at) => `\nVersion ${version}, gesetzt ${at}. Danach:`,
  everyDeviceEnforces: "\nJedes Gerät setzt seine Ports durch.",
  netmapOnly: "\nDiese Geräte begrenzt nur die Netzkarte, nicht ihre Ports:",
  notJson: (reason) => `kein JSON: ${reason}`,
  note: (warning) => `  Hinweis: ${warning}`,
  refused: (errors) => `abgelehnt:\n${errors}`,
  policySet: (wave, version) => `${wave}: Policy-Version ${version}. Danach:`,
  withinThirtySeconds: "Verbundene Geräte bekommen die neue Netzkarte innerhalb von dreißig Sekunden.",
  policyRemoved: (wave) => `${wave} hat keine Policy mehr: jedes Gerät erreicht jedes andere.`,
  hadNoPolicy: (wave) => `${wave} hatte keine Policy`,
  badTags: (bad) => `kein Tag: ${bad} (Tags sehen aus wie tag:nas)`,
  untagged: (host) => `${host} hat keine Tags: es zählt wieder als Gerät seines Besitzers.`,
  judgedByTags: "Die Policy beurteilt es jetzt nur nach diesen Tags, nicht mehr als Gerät seines Besitzers.",

  suffixTaken: (domain) => `ein anderer Wave antwortet schon für ${domain}`,
  domainHasPiers: (wave, names) =>
    `${wave} hat noch Namen im offenen Netz (${names.join(", ")}); ` +
    "nimm sie zuerst heraus (`wave expose --remove <name>` auf dem Gerät oder `deny-pier`), dann setze die Domain",
  domainHasPier: (wave, hostname, zone) =>
    `${wave} hat einen Pier (${hostname}) mit einem Record für *.${zone}; ` +
    "zuerst `clear-pier`, dann die Domain setzen, danach wieder `set-pier`",
  namesNow: (wave, domain) => `${wave}: die Namen lauten jetzt <host>.${domain}`,
  nextNetmap: "Verbundene Knoten übernehmen das mit ihrer nächsten Netzkarte.",
  deleteSummary: (wave, suffix, devices, members) =>
    `${wave} (${suffix}) hat ${devices} Gerät(e) und ${members} Mitglied(er).`,
  deleteWarning: "Das Löschen lässt sich nicht rückgängig machen: jedes Gerät verliert seine Anmeldung.",
  typeToConfirm: (wave) => `Tippe ${wave} zur Bestätigung: `,
  notDeleted: "Nicht gelöscht.",
  deleted: (wave, devices) =>
    `${wave} ist gelöscht, mit ${devices} Gerät(en). Verbundene fallen bei ihrer nächsten Anfrage heraus.`,

  deviceCount: (n) => `${n} ${n === 1 ? "Gerät" : "Geräte"}`,
  invitedLine: (email, role, until) => `  eingeladen: ${email} als ${role}, bis ${until}`,
  neverSeen: "nie gesehen",
  versionUnknown: "  Version unbekannt",
  noDevices: "  keine Geräte",
  deviceRemoved: (host, wave) =>
    `${host} ist aus ${wave} entfernt; es muss mit wave login neu hereingelassen werden.`,
  peerGone: "Laufende Knoten verlieren den Peer mit ihrer nächsten Netzkarte.",
  peersGone: "Laufende Knoten verlieren die Peers mit ihrer nächsten Netzkarte.",
  noAccountHint: (email) =>
    `kein Konto für ${email}. Leg eines mit set-password an, oder lass die Person mit invite selbst herein.`,
  memberAdded: (email, role, wave) => `${email} ist jetzt ${role} in ${wave}.`,
  memberExisted: (email, wave, role) => `${email} war schon in ${wave}; Rolle ist ${role}.`,
  notInWave: (email, wave) => `${email} ist nicht in ${wave}`,
  ownsWave: (email, wave) =>
    `${email} ist Eigentümer von ${wave}; übergib die Eigentümerschaft vor dem Entfernen.`,
  notAllowed: "nicht erlaubt",
  memberRemoved: (email, wave, devices) =>
    `${email} ist aus ${wave} entfernt; ${devices} Gerät(e) gingen mit.`,
  notAnEmail: (email) => `keine E-Mail-Adresse: ${email}`,
  noOwnerToInviteFor: (wave) => `${wave} hat kein Eigentümerkonto, in dessen Namen eingeladen werden könnte`,
  sendLink: (email, until) => `Schick ${email} diesen Link. Er funktioniert einmal, bis ${until}:`,
  inviteRevoked: (email) => `Die Einladung für ${email} funktioniert nicht mehr.`,
  noSeatLeft: (wave, seats) =>
    `${wave} ist für ${seats} Personen gebucht, offene Einladungen mitgezählt. Mehr Plätze gibt es über das Abo.`,
  accountNoSeatLeft: (wave, limit, used, free) =>
    free
      ? `${wave} gehört zu einem kostenlosen Konto, das höchstens ${limit} Personen über alle seine Waves fasst, offene Einladungen mitgezählt; es hält ${used} / ${limit}. Wer in mehreren Waves ist, zählt einmal. Nächster Schritt: Zieh eine Einladung zurück (\`revoke-invite\`) oder der Eigentümer schließt ein Abo ab unter ${UPGRADE_PATH}.`
      : `${wave} gehört zu einem Konto, das für ${limit} Personen über seine Waves gebucht ist, offene Einladungen mitgezählt; es hält ${used} / ${limit}. Nächster Schritt: Zieh eine Einladung zurück oder der Eigentümer bucht mehr Plätze unter ${UPGRADE_PATH}.`,
  noInvite: (email, wave) => `keine offene Einladung für ${email} in ${wave}`,
  billedNotDeletable: (wave, state) =>
    `${wave} ist ein gebuchter Wave (Abo ${state}). Kündige das Abo; der Wave wird nach der Aufbewahrungsfrist gelöscht.`,

  migrateNothing: (counts) =>
    `nichts zu tun: jeder gebuchte Wave gehört schon zu einem Kundenkonto (${counts.customerAccounts} Konten).`,
  migrateCounts: (title, c) =>
    [
      `${title}:`,
      `  Waves                         ${c.waves}`,
      `  wave_members                  ${c.waveMembers}`,
      `  nodes (Geräte)                ${c.nodes}`,
      `  Auth-Keys                     ${c.authKeys}`,
      `  wave_billing                  ${c.waveBilling}`,
      `  Kundenkonten                  ${c.customerAccounts}`,
      `  Waves ohne Konto              ${c.wavesWithoutAccount} (davon gebucht: ${c.billedWavesWithoutAccount})`,
    ].join("\n"),
  capacity: (c) =>
    [
      `Adresscontainer ${c.container}: ${(c.usedShare * 100).toFixed(2)} % belegt (${c.usedAddresses} von ${c.totalAddresses} Adressen)`,
      "Belegte Blöcke:",
      ...(c.used.length === 0 ? ["  keine"] : c.used.map((e) => `  /${e.prefixLength}: ${e.blocks}`)),
      "Noch freie Blöcke (nicht addierbar: ein freies /16 sind auch 256 freie /24):",
      ...c.free.map((e) => `  /${e.prefixLength}: ${e.blocks} von ${e.total}`),
      `Reserve für abgerechnete Waves: ${c.reserve.blocks} ganze /16 -- jetzt frei: ${c.reserve.free}`,
      ...(c.outside > 0
        ? [`${c.outside} Wave(s) liegen außerhalb des Containers und sind nicht mitgezählt`]
        : []),
      c.reserve.below
        ? "UNTER DER RESERVE: Gratis-Anmeldungen werden abgelehnt, bis Blöcke frei werden oder WAVE_IPV4_CONTAINER größer wird"
        : "Reserve ist eingehalten",
    ].join("\n"),
  migrateBefore: "vorher",
  migrateAfter: "nachher",
  migrateAfterDry: "nachher (Vorschau, nichts geschrieben)",
  migrateAssign: (wave, account, owner, created) =>
    `  Wave ${wave} -> ${account ?? "(neues Konto)"}${created ? " (neu)" : ""}, Eigentümer-Benutzer ${owner}`,
  migrateDone: (dryRun, accounts, waves) =>
    dryRun
      ? `Probelauf: ${accounts} Kundenkonten würden angelegt, ${waves} Waves zugeordnet. Es wurde nichts geschrieben.`
      : `${accounts} Kundenkonten angelegt, ${waves} Waves zugeordnet; Geräte, Schlüssel und Abos unberührt.`,
  migrateBlocked: (cases) =>
    `Abbruch, nichts geschrieben: ${cases} Fall/Fälle brauchen eine Entscheidung des Operators. Es wird nichts nach Adresse zusammengeführt oder geraten.`,
  migrateProblem: (wave, user, reason, detail) =>
    `  Wave ${wave}, Benutzer ${user}: ${
      {
        "owner-mismatch": "der Eigentümer ist nicht das einzige Wave-Mitglied mit der Rolle owner",
        "duplicate-address":
          "der Eigentümer hat dieselbe Adresse wie ein anderer Benutzer (doppelte Identität)",
        "no-address": "der Eigentümer hat keine Adresse",
        "split-owners": "gebuchte Waves gehören verschiedenen Benutzern derselben Adresse",
      }[reason]
    } [${detail}]`,
  migrateHint:
    "Fälle klären (z. B. mit der Kontoverknüpfung in der Weboberfläche), dann den Befehl erneut ausführen.",
  migrateInvariant: (counter, before, after) =>
    `Zurückgerollt, nichts geschrieben: der Zähler ${counter} hat sich während des Laufs geändert (${before} -> ${after}).`,

  passwordFor: (email) => `Passwort für ${email}: `,
  repeat: "Wiederholen: ",
  passwordTooShort: "Das Passwort muss mindestens 12 Zeichen haben.",
  passwordsDiffer: "Die Passwörter stimmen nicht überein.",
  twoFactorOff: (email) =>
    `Die Zwei-Faktor-Anmeldung für ${email} ist aus; das Passwort allein meldet wieder an, die Wiederherstellungscodes sind ungültig.`,
  twoFactorWasOff: (email) => `${email} hatte keine Zwei-Faktor-Anmeldung.`,
  waveDeferred: "kein Wave: für diese Adresse wartet eine Einladung",
  waveBooked: "kein Wave: auf diesem Server kommen Waves aus einem Abo (create-wave legt einen von Hand an)",
  waveCreated: (name, id, suffix, email) =>
    `${name} (${id}) unter ${suffix} angelegt, Eigentümer ${email}. Ohne Abo: keine Platzgrenze, keine Pause.`,
  waveNote: (id, created) => `Wave ${id}${created ? " angelegt" : ""}`,
  accountSaved: (created, email, userId, note) =>
    `${email} (${userId}) ${created ? "angelegt" : "aktualisiert"}; ${note}.`,
};

export type AdminMessages = typeof en;

export const adminMessages = (locale: Locale): AdminMessages => (locale === "de" ? de : en);
