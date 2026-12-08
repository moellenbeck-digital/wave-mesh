import type { Locale, Messages } from "@wave/i18n";
import { UPGRADE_PATH } from "../billing/plan.ts";

/**
 * Everything this server says to a person in a browser: its own plain pages,
 * the error pages the web app's forms land on, and the errors of the JSON
 * routes those pages show.
 *
 * A key ending in `Html` returns markup and escapes its own parameters, so a
 * caller hands it raw values and wraps the result in `raw()`. Every other
 * message is plain text, interpolated into a template that escapes it.
 *
 * English is the shape and the fallback; a request that names no language
 * gets exactly what this server always said.
 */
const e = (value: string): string => Bun.escapeHTML(value);

/**
 * An escaped sentence with the upgrade path turned into a link: the limit
 * messages name `/account#plan` as the way to subscribe, and on a page that is
 * something to click. A JSON error keeps it as plain text.
 */
export const linkUpgrade = (escaped: string): string =>
  escaped.replace(UPGRADE_PATH, `<a href="${UPGRADE_PATH}">${UPGRADE_PATH}</a>`);

/** Why a wave could not be created, as a title and a sentence (see billing/free-account.ts). */
function denialEn(
  code: string,
  extra: { limit?: number; used?: number; wait?: number } = {},
): [title: string, body: string] {
  switch (code) {
    case "placeholder":
      return [
        "This account cannot create waves",
        "Nobody has confirmed the address of this account yet. Open the link that was mailed to it first.",
      ];
    case "unverified-email":
      return [
        "Confirm your address first",
        "Waves can only be created with a confirmed email address. Sign in with a provider that confirms addresses, or set a password through the link mailed to you.",
      ];
    case "email-domain":
      return [
        "This address cannot start a free account",
        "Addresses of this domain cannot start a free account. Use another address, or subscribe.",
      ];
    case "wave-limit":
      return [
        "Free limit reached",
        `A free account holds up to ${extra.limit ?? 3} waves across the account, and yours holds ${extra.used ?? extra.limit ?? 3} / ${extra.limit ?? 3}. Next step: delete a wave you no longer use, or subscribe at ${UPGRADE_PATH}.`,
      ];
    case "rate-limited":
      return [
        "Too many new waves",
        `Wait ${Math.max(1, Math.ceil((extra.wait ?? 60) / 60))} minute(s) and try again.`,
      ];
    case "no-capacity":
      return [
        "This server is full",
        "Every address block of this server is taken, so no wave can be created here right now.",
      ];
    default:
      return ["You cannot create a wave here", "Ask the owner of a wave to invite you."];
  }
}

function denialDe(
  code: string,
  extra: { limit?: number; used?: number; wait?: number } = {},
): [title: string, body: string] {
  switch (code) {
    case "placeholder":
      return [
        "Dieses Konto kann keine Waves anlegen",
        "Die Adresse dieses Kontos hat noch niemand bestätigt. Öffne zuerst den Link, der ihr geschickt wurde.",
      ];
    case "unverified-email":
      return [
        "Bestätige zuerst deine Adresse",
        "Waves legst du nur mit einer bestätigten E-Mail-Adresse an. Melde dich bei einem Anbieter an, der Adressen bestätigt, oder lege über den Link, der dir geschickt wurde, ein Passwort fest.",
      ];
    case "email-domain":
      return [
        "Mit dieser Adresse geht kein kostenloses Konto",
        "Adressen dieser Domain können kein kostenloses Konto starten. Nimm eine andere Adresse oder schließe ein Abo ab.",
      ];
    case "wave-limit":
      return [
        "Kostenlose Grenze erreicht",
        `Ein kostenloses Konto fasst höchstens ${extra.limit ?? 3} Waves, und deins hält ${extra.used ?? extra.limit ?? 3} / ${extra.limit ?? 3}. Nächster Schritt: Lösche einen Wave, den du nicht mehr brauchst, oder schließe ein Abo ab unter ${UPGRADE_PATH}.`,
      ];
    case "rate-limited":
      return [
        "Zu viele neue Waves",
        `Warte ${Math.max(1, Math.ceil((extra.wait ?? 60) / 60))} Minute(n) und versuche es erneut.`,
      ];
    case "no-capacity":
      return [
        "Dieser Server ist voll",
        "Alle Adressblöcke dieses Servers sind vergeben, deshalb lässt sich hier gerade kein Wave anlegen.",
      ];
    default:
      return ["Du kannst hier keinen Wave anlegen", "Lass dich vom Eigentümer eines Waves einladen."];
  }
}

const en = {
  // --- signing in -----------------------------------------------------------
  signInWithPassword: "Sign in with email and password",
  signInWith: (provider: string) => `Login with ${provider}`,
  // --- sign-up page (ticket #147) --------------------------------------------
  createAccount: "Create account",
  signupTitle: "Start for free",
  signupFreePlan: (l: { waves: number; people: number; devices: number }) =>
    `The free plan includes ${l.waves} waves, ${l.people} people and ${l.devices} devices across your account.`,
  signupHow:
    "Your first sign-in creates the account, and you land on the form for your first wave. Sign up with email and password below, or with one of the providers.",
  signupVerified:
    "Your email address has to be confirmed: by the link in the mail we send you, or by your provider (email_verified). Without a confirmed address you cannot create a wave.",
  signupWith: (provider: string) => `Sign up with ${provider}`,
  signupNothing:
    "Nobody can sign up here yet: this server has neither a mail server nor a sign-in provider configured.",
  signupPasswordHint: (n: number) =>
    `At least ${n} characters. We send a link to confirm the address; the account exists once you use it.`,
  signupSubmit: "Create account",
  signupInvalidEmail: "That does not look like an email address.",
  signupPasswordTooLong: (n: number) => `Use at most ${n} characters.`,
  signupMailFailed: "The confirmation mail could not be sent. Try again later.",
  signupSentTitle: "The mail is on its way",
  signupSentBody:
    "Open the link in it to confirm your address. It can take a few minutes, and it may be in the spam folder. The link works once.",
  signupConfirmTitle: "Confirm your address",
  signupConfirmBody: "One click creates your account.",
  signupConfirmButton: "Confirm and create account",
  signupConfirmedTitle: "Address confirmed",
  signupConfirmedBody: "Your account exists. Sign in to set up your first wave.",
  signupGoneTitle: "This link no longer works",
  signupGoneBody:
    "It was used already or has expired, or the address has an account by now. Sign in, or sign up again for a new link.",
  signupHaveAccount: "Already have an account?",
  // --- forgot password (ticket #159) ------------------------------------------
  forgotLink: "Forgot password",
  forgotTitle: "Forgot password",
  forgotLead:
    "Enter the email address of your account. If it has a password, we send a link to choose a new one.",
  forgotSubmit: "Send link",
  forgotSentTitle: "The mail is on its way",
  forgotSentBody:
    "If there is an account for this address, a mail with a link has been sent. It can take a few minutes, and it may be in the spam folder. The link works once and for 1 hour.",
  resetTitle: "Choose a new password",
  resetBody:
    "Choose a new password for your account. You will be signed out everywhere and sign in again afterwards.",
  resetButton: "Save password",
  resetGoneTitle: "This link no longer works",
  resetGoneBody: "It was used already or has expired, or a newer one replaced it. Ask for a new link.",
  resetAskAgain: "Ask for a new link",
  passwordChanged: "Password changed. Sign in with the new one.",
  signedInAs: (who: string) => `Signed in as ${who}`,
  noWaveYetHtml: 'No wave yet. <a href="/waves/new">Create one</a>.',
  logOut: "Log out",
  devLogin: "Dev login",
  signIn: "Sign in",
  email: "Email",
  password: "Password",
  tooManyAttempts: "Too many attempts. Try again later.",
  wrongCredentials: "Wrong email or password.",
  twoFactorTitle: "Two-factor code",
  twoFactorCode: "Code from your authenticator app, or a recovery code",
  twoFactorConfirm: "Confirm",
  wrongCode: "That code did not work.",
  challengeExpired: "That took too long. Sign in again.",

  // --- approving a device ---------------------------------------------------
  requestExpired: "Device request expired",
  runUpAgainHtml: "Run <code>wave up</code> again.",
  connected: (host: string) => `${host} is connected`,
  joinedAsHtml: (wave: string, ipv4: string) =>
    `It joined <strong>${e(wave)}</strong> as <code>${e(ipv4)}</code>.`,
  closeTab: "You can close this tab — the command line has taken over.",
  willJoinHtml: (wave: string) =>
    `It will get an address in <strong>${e(wave)}</strong> and appear to every device in it.`,
  addToWave: (host: string) => `Add ${host} to your wave?`,
  whichWave: (host: string) => `Which wave should ${host} join?`,
  addDevice: "Add device",

  // --- making a wave --------------------------------------------------------
  createYourWave: "Create your wave",
  invitationWaitingHtml: (wave: string) =>
    `An invitation into <strong>${e(wave)}</strong> is waiting for you. Opening that link
              puts your devices in there — make a wave of your own only if you want a second network.`,
  name: "Name",
  domain: "Domain",
  devicesCalledHtml: (suffix: string) => `Devices will be called <code>&lt;host&gt;.${e(suffix)}</code>.`,
  keepSuggestion: `Keep the suggestion if you have no domain of your own. A public certificate needs one you
            own — you can change this later, which renames every device in the wave.`,
  domainFormat:
    "Format: at least two labels, only a–z, 0–9 and hyphens, no scheme such as https://, no trailing dot. Example: my-company.example.com",
  domainError: (input: string) => `“${input}” is not a valid domain.`,
  nameFormat:
    "Format: starts with a letter, then a–z, 0–9 and hyphens, at most 24 characters. Example: my-company",
  nameError: (input: string) => `“${input}” does not work as a name.`,
  createWave: "Create wave",
  invitationOnlyHtml: (wave: string) =>
    `An invitation into <strong>${e(wave)}</strong> is waiting for you. Open the link it came with.`,
  noWaveCreation: "You cannot create a wave here",
  noWaveCreationBody: "Ask the owner of a wave to invite you, or confirm your address and try again.",
  waveDeniedTitle: (code: string) => denialEn(code)[0],
  waveDeniedBody: (code: string, limit: number, wait: number, used?: number) =>
    denialEn(code, { limit, wait, used })[1],
  invalidInput: (kind: "domain" | "wave-name" | "reserved-domain", input: string) =>
    kind === "domain"
      ? `not a domain name: ${input}`
      : kind === "reserved-domain"
        ? `${input} belongs to this server's shared pier; a wave needs a domain of its own`
        : `not a wave name: ${input}`,
  invalid: "Invalid.",

  // --- error pages ----------------------------------------------------------
  notAWaveName: "That is not a wave name",
  notADomain: "That is not a domain",
  domainTaken: "That domain is taken",
  domainTakenBody: (suffix: string) => `Another wave already answers for ${suffix}.`,
  domainHasPiers: "This wave still has names in the open network",
  domainHasPiersBody: (names: string[]) =>
    `Remove ${names.join(", ")} first (\`wave expose --remove <name>\` on the device), then change the domain.`,
  domainHasPier: "This wave has a pier",
  domainHasPierBody: (hostname: string, zone: string) =>
    `${hostname} answers for *.${zone} in the open network. An operator removes it with \`wave-admin clear-pier\` before the domain can change.`,
  unknownWave: "Unknown wave",
  nothingToChange: "Nothing to change.",
  nothingToRemove: "Nothing to remove.",
  nothingToDelete: "Nothing to delete.",
  notAnEmail: "That is not an email address",
  cannotInvite: (email: string) => `Cannot invite ${email || "an empty address"}.`,
  notAMember: "Not a member",
  ownerStays: "The owner stays",
  ownerStaysBody: "A wave without its owner could not be administered. Hand ownership over first.",
  notAllowed: "Not allowed",
  onlyOwnerRemovesAdmins: "Only the owner can remove another administrator.",
  invalidRole: "That is not a role",
  invalidRoleBody: "A member can be made an administrator or a plain member.",
  ownRoleStays: "Nobody changes their own role.",
  ownerRoleFixed: "The owner's role cannot be changed. Ownership is handed over in a step of its own.",
  onlyOwnerDeletes: "Only the wave's owner can delete it.",
  noSuchDevice: "No such device",
  notInThisWave: "It is not in this wave.",
  notItsName: "That is not its name",
  typeToConfirm: (name: string) => `Type ${name} to confirm. Nothing was deleted.`,
  renameOwnOnly: "Only whoever brought a device in, or a manager of the wave, can rename it.",
  ownerCannotLeave: "The owner cannot leave the wave. Hand ownership over, or delete the wave.",

  // --- billing ----------------------------------------------------------------
  waveSuspended: "This wave is paused",
  waveSuspendedBody: (wave: string) =>
    `${wave} is paused because its subscription is not active. No device can be added until it is again.`,
  deviceLimit: "Device limit reached",
  deviceLimitBody: (wave: string, limit: number, used: number) =>
    `${wave} belongs to a free account that already holds ${used} / ${limit} devices, counted across all its waves. Next step: remove a device you no longer use, or subscribe at ${UPGRADE_PATH}. This device was not added.`,
  keyInUse: "This device's keys are already in use",
  keyInUseBody:
    "Another device on this server holds the same WireGuard or disco key, so this one was not added. Run `wave logout` and `wave login` on it again to make new keys.",
  invitedChoice: "(invitation)",
  noSeatLeft: "No seat left",
  noSeatLeftBody: (seats: number) =>
    `This wave is booked for ${seats} people, open invitations included. Book more, or withdraw an invitation.`,
  accountNoSeatLeft: "No room for another person",
  accountNoSeatLeftBody: (limit: number, used: number, free: boolean) =>
    free
      ? `A free account holds up to ${limit} people across all its waves, open invitations included, and yours holds ${used} / ${limit}. A person who is in several waves counts once. Next step: withdraw an invitation, or subscribe at ${UPGRADE_PATH}.`
      : `This account is booked for ${limit} people across its waves, open invitations included, and holds ${used} / ${limit}. Next step: withdraw an invitation, or book more at ${UPGRADE_PATH}.`,
  setPasswordTitle: "Set your password",
  setPasswordFor: (email: string) => `For ${email}. From now on you sign in with this address and password.`,
  savePassword: "Save password",
  setupGone: "This link is gone",
  setupGoneBody: "It was used, replaced by a newer one, or has expired.",
  setupHasAccess: "This account already has a way in",
  setupHasAccessBody: "Sign in with your address as usual. The link is no longer needed and no longer works.",
  setupForeignOrigin: "Not from this page",
  setupForeignOriginBody: "Open the link from your email again and set the password there.",
  billedNotDeletable: "This wave is still booked",
  billedNotDeletableBody: (days: number) =>
    `A wave with a running subscription is not deleted here: cancel the subscription, and the wave is deleted ${days} days after it ends.`,

  // --- invitations ----------------------------------------------------------
  invited: (email: string, wave: string) => `${email} is invited to ${wave}`,
  sendLink: (until: string) => `Send them this link. It works once and expires ${until}.`,
  back: "Back",
  invitationGone: "This invitation is gone",
  invitationGoneBody: "It was used, withdrawn or has expired.",
  join: (wave: string) => `Join ${wave}`,
  invitedAsHtml: (email: string) =>
    `You were invited as <code>${e(email)}</code>. Sign in with that address to accept.`,
  passwordTooShort: "Password too short",
  useAtLeast: (n: number) => `Use at least ${n} characters.`,
  accountExists: "There is already an account",
  signInAsAndReopen: (email: string) => `Sign in as ${email} and open the link again.`,
  youAreIn: (wave: string) => `You are in ${wave}`,
  bringDeviceHtml: (url: string) => `Run <code>wave login ${e(url)}</code> to bring a device into it.`,
  otherAddress: "This invitation is for another address",
  otherAddressBody: "Sign out and sign in with the address it was sent to.",
  unverifiedAddress: "Your address is not verified",
  unverifiedAddressBody:
    "The provider you signed in with does not vouch for it, so it cannot claim an invitation.",

  // --- JSON errors the web pages show ----------------------------------------
  apiUnauthenticated: "unauthenticated",
  apiUnknownWave: "unknown wave",
  apiNotAllowed: "not allowed",
  apiExpectedJson: "expected application/json",
  apiNotJson: "not JSON",
  apiNoPolicy: "no policy",
  apiTokenName: "the name is lowercase letters, digits, dot, hyphen or underscore (at most 63 characters)",
  apiTokenNameTaken: "a token of this name is already in use in this wave",
  apiTokenScopes: (scopes: string) => `choose at least one scope of: ${scopes}`,
  apiTokenDays: (max: number) => `the lifetime is between 1 and ${max} days`,
  apiTokenTags: "tags look like tag:kiosk, and a token carries them only with the scope auth-keys:write",
  apiNoSuchToken: "no such token",
  apiExpectedTags: "expected { tags: [...] }",
  apiExpectedAllowed: "expected { allowed: true|false }",
  apiExpectedZoneMode: 'expected { mode: "shared"|"own" }',
  apiNoSuchDevice: "no such device",
  apiUnknownProvider: (kinds: string) => `the DNS provider must be one of ${kinds}`,
  apiPlaceholderSuffix: (suffix: string) =>
    `${suffix} is a placeholder that no certificate can be issued for. Move the wave onto a domain of your own first.`,
  apiNoDnsSecret:
    "This server cannot store provider credentials: WAVE_DNS_SECRET is not set. Ask its operator, or choose manual.",
  apiNoCredential: "The credentials are missing.",
  apiCredentialCannotWrite: (suffix: string, reason: string) =>
    `With these credentials no record could be written in ${suffix}: ${reason}`,
  apiNoProvider: "no DNS provider set",

  // --- joining an account a provider login split off ---------------------------
  linkTitle: "Link your accounts",
  linkActive: (who: string) => `You are signed in as ${who}, a separate account.`,
  linkWhyMissing:
    "The sign-in service did not confirm this address when the account was made, so it was kept apart from any account that already uses the address. The waves of such an account do not show here.",
  linkIntro:
    "If you have one, you can join the two in three steps: confirm the address with your sign-in service now, show that you control the other account, then confirm what moves. Nothing changes before the last step.",
  linkNoProvider:
    "This account has no sign-in through a provider, so there is nothing to confirm the address with.",
  linkStartWith: (provider: string) => `Confirm the address with ${provider}`,
  linkControlTitle: (address: string) => `Show that you control the account of ${address}`,
  linkControlIntro:
    "Sign in to that account once more, with one of its own ways in. This does not sign you in there: you stay in this account until you confirm in the last step.",
  linkProvePassword: "Check password",
  linkProveWith: (provider: string) => `Check with ${provider}`,
  linkNoWay:
    "That account has no way to sign in that this page can offer, so nothing can be joined. Nothing was changed.",
  linkConfirmTitle: (from: string, into: string) => `Join ${from} into ${into}?`,
  linkSumIdentities: (list: string[], into: string) =>
    `Sign-ins that move to ${into}: ${list.join(", ")}. From then on they lead to ${into}.`,
  linkSumOwned: (wave: string, billing: string | null, member: boolean) =>
    `You own the wave ${wave}: it goes to the other account${member ? ", which is a member there already and becomes its owner" : ""}.${billing ? " Billing and subscription stay on the wave." : ""}`,
  linkSumMember: (wave: string, role: string, target: string | null) =>
    target
      ? `Member of ${wave} as ${role}: the other account is in it already as ${target}, keeps that role, and this membership ends.`
      : `Member of ${wave} as ${role}: moves to the other account.`,
  linkSumDevices: (devices: string[]) =>
    devices.length === 0
      ? "No devices."
      : `${devices.length === 1 ? "1 device moves" : `${devices.length} devices move`} over and stays connected, names and addresses unchanged: ${devices.join(", ")}.`,
  linkSumSessions: (n: number, from: string, into: string) =>
    `All ${n} session${n === 1 ? "" : "s"} of ${from} end. You are signed in as ${into} afterwards.`,
  linkSumPassword: (from: string) => `${from} has a password. It ends with this account.`,
  linkConfirm: "Join the accounts",
  linkCancel: "Cancel",
  linkDoneTitle: "The accounts are joined",
  linkDoneBody:
    "You are signed in to the account that held the address, with its waves and the ones that came over.",
  linkError: (code: string) =>
    (
      ({
        expired:
          "This request is over -- it was cancelled or took too long. Nothing was changed. Start again.",
        changed: "Something it was bound to changed meanwhile. Nothing was changed. Start again.",
        unverified: "The sign-in service does not confirm this address. Nothing was changed.",
        "foreign-identity": "That sign-in is not the one of this account. Nothing was changed.",
        stale: "The sign-in service answered from an old session. Sign in again when asked.",
        "no-target": "No other account holds this address as a confirmed one. Nothing was changed.",
        ambiguous: "More than one account holds this address. Ask the operator. Nothing was changed.",
        "wrong-password": "Wrong password.",
        "wrong-code": "That code did not work.",
        throttled: "Too many attempts. Try again later.",
        "password-needed": "That took too long or went wrong too often. Enter the password again.",
        "not-target": "That sign-in is not one of the other account's. Nothing was changed.",
        "no-provider": "That sign-in is not one of this account's.",
        "provider-unavailable": "The sign-in service is not available right now.",
        "no-way": "The other account has not been shown to be yours yet.",
        "free-limits-waves":
          "Both accounts have a free plan, and together their waves would be more than a free account may hold. Nothing was changed. Delete a wave or subscribe, then link again.",
        "free-limits-people":
          "Both accounts have a free plan, and together their people would be more than a free account may hold. Nothing was changed. Remove a person or an invitation, or subscribe, then link again.",
        "free-limits-devices":
          "Both accounts have a free plan, and together their devices would be more than a free account may hold. Nothing was changed. Remove a device or subscribe, then link again.",
      }) as Record<string, string>
    )[code] ?? "That did not work. Nothing was changed.",
} satisfies Messages;

const de: typeof en = {
  signInWithPassword: "Mit E-Mail und Passwort anmelden",
  signInWith: (provider) => `Mit ${provider} anmelden`,
  createAccount: "Konto erstellen",
  signupTitle: "Gratis starten",
  signupFreePlan: (l) =>
    `Der Gratis-Tarif umfasst ${l.waves} Waves, ${l.people} Personen und ${l.devices} Geräte im ganzen Konto.`,
  signupHow:
    "Der erste Login legt das Konto an, danach landest du im Formular für deinen ersten Wave. Registriere dich unten mit E-Mail und Passwort oder über einen der Anbieter.",
  signupVerified:
    "Deine E-Mail-Adresse muss bestätigt werden: über den Link in der Mail, die wir dir schicken, oder durch deinen Anbieter (email_verified). Ohne bestätigte Adresse kannst du keinen Wave anlegen.",
  signupWith: (provider) => `Mit ${provider} registrieren`,
  signupNothing:
    "Hier kann sich noch niemand registrieren: Auf diesem Server sind weder ein Mailserver noch ein Anmeldeanbieter eingerichtet.",
  signupPasswordHint: (n) =>
    `Mindestens ${n} Zeichen. Wir schicken einen Link zur Bestätigung der Adresse; das Konto entsteht erst, wenn du ihn benutzt.`,
  signupSubmit: "Konto erstellen",
  signupInvalidEmail: "Das sieht nicht nach einer E-Mail-Adresse aus.",
  signupPasswordTooLong: (n) => `Nimm höchstens ${n} Zeichen.`,
  signupMailFailed: "Die Bestätigungsmail ließ sich nicht senden. Versuch es später noch einmal.",
  signupSentTitle: "Die Mail ist unterwegs",
  signupSentBody:
    "Öffne den Link darin, um deine Adresse zu bestätigen. Das kann ein paar Minuten dauern, und die Mail kann im Spam-Ordner liegen. Der Link gilt einmal.",
  signupConfirmTitle: "Adresse bestätigen",
  signupConfirmBody: "Ein Klick legt dein Konto an.",
  signupConfirmButton: "Bestätigen und Konto anlegen",
  signupConfirmedTitle: "Adresse bestätigt",
  signupConfirmedBody: "Dein Konto besteht. Melde dich an, um deinen ersten Wave einzurichten.",
  signupGoneTitle: "Dieser Link gilt nicht mehr",
  signupGoneBody:
    "Er wurde schon benutzt oder ist abgelaufen, oder die Adresse hat inzwischen ein Konto. Melde dich an, oder registriere dich noch einmal für einen neuen Link.",
  signupHaveAccount: "Du hast schon ein Konto?",
  // --- forgot password (ticket #159) ------------------------------------------
  forgotLink: "Passwort vergessen",
  forgotTitle: "Passwort vergessen",
  forgotLead:
    "Gib die E-Mail-Adresse deines Kontos ein. Hat es ein Passwort, schicken wir dir einen Link, mit dem du ein neues wählst.",
  forgotSubmit: "Link senden",
  forgotSentTitle: "Die Mail ist unterwegs",
  forgotSentBody:
    "Falls es ein Konto zu dieser Adresse gibt, wurde eine Mail mit einem Link gesendet. Das kann ein paar Minuten dauern, und sie kann im Spam-Ordner landen. Der Link gilt einmal und 1 Stunde.",
  resetTitle: "Neues Passwort wählen",
  resetBody:
    "Wähle ein neues Passwort für dein Konto. Du wirst überall abgemeldet und meldest dich danach neu an.",
  resetButton: "Passwort speichern",
  resetGoneTitle: "Dieser Link gilt nicht mehr",
  resetGoneBody:
    "Er wurde schon benutzt, ist abgelaufen oder durch einen neueren ersetzt. Fordere einen neuen Link an.",
  resetAskAgain: "Neuen Link anfordern",
  passwordChanged: "Passwort geändert. Melde dich mit dem neuen an.",
  signedInAs: (who) => `Angemeldet als ${who}`,
  noWaveYetHtml: 'Noch kein Wave. <a href="/waves/new">Leg einen an</a>.',
  logOut: "Abmelden",
  devLogin: "Dev-Anmeldung",
  signIn: "Anmelden",
  email: "E-Mail",
  password: "Passwort",
  tooManyAttempts: "Zu viele Versuche. Versuch es später noch einmal.",
  wrongCredentials: "E-Mail oder Passwort ist falsch.",
  twoFactorTitle: "Bestätigungscode",
  twoFactorCode: "Code aus deiner Authenticator-App oder ein Wiederherstellungscode",
  twoFactorConfirm: "Bestätigen",
  wrongCode: "Dieser Code hat nicht funktioniert.",
  challengeExpired: "Das hat zu lange gedauert. Melde dich noch einmal an.",

  requestExpired: "Geräteanfrage abgelaufen",
  runUpAgainHtml: "Führe <code>wave up</code> noch einmal aus.",
  connected: (host) => `${host} ist verbunden`,
  joinedAsHtml: (wave, ipv4) => `Es ist jetzt in <strong>${e(wave)}</strong>, unter <code>${e(ipv4)}</code>.`,
  closeTab: "Du kannst diesen Tab schließen — die Kommandozeile hat übernommen.",
  willJoinHtml: (wave) =>
    `Es bekommt eine Adresse in <strong>${e(wave)}</strong> und ist für jedes Gerät darin sichtbar.`,
  addToWave: (host) => `${host} zu deinem Wave hinzufügen?`,
  whichWave: (host) => `Welchem Wave soll ${host} beitreten?`,
  addDevice: "Gerät hinzufügen",

  createYourWave: "Leg deinen Wave an",
  invitationWaitingHtml: (wave) =>
    `Eine Einladung in <strong>${e(wave)}</strong> wartet auf dich. Öffnest du den Link, kommen
              deine Geräte dorthin — leg nur dann einen eigenen Wave an, wenn du ein zweites Netz willst.`,
  name: "Name",
  domain: "Domain",
  devicesCalledHtml: (suffix) => `Geräte heißen dann <code>&lt;host&gt;.${e(suffix)}</code>.`,
  keepSuggestion: `Behalte den Vorschlag, wenn du keine eigene Domain hast. Ein öffentliches Zertifikat braucht
            eine, die dir gehört — ändern kannst du das später, dabei wird jedes Gerät im Wave umbenannt.`,
  domainFormat:
    "Format: mindestens zwei Labels, nur a–z, 0–9 und Bindestrich, kein Schema wie https://, kein abschließender Punkt. Beispiel: meine-firma.example.com",
  domainError: (input) => `„${input}“ ist keine gültige Domain.`,
  nameFormat:
    "Format: beginnt mit einem Buchstaben, dann a–z, 0–9 und Bindestrich, höchstens 24 Zeichen. Beispiel: meine-firma",
  nameError: (input) => `„${input}“ geht als Name nicht.`,
  createWave: "Wave anlegen",
  invitationOnlyHtml: (wave) =>
    `Eine Einladung in <strong>${e(wave)}</strong> wartet auf dich. Öffne den Link, mit dem sie kam.`,
  noWaveCreation: "Du kannst hier keinen Wave anlegen",
  noWaveCreationBody:
    "Lass dich vom Eigentümer eines Waves einladen oder bestätige deine Adresse und versuche es dann erneut.",
  waveDeniedTitle: (code) => denialDe(code)[0],
  waveDeniedBody: (code, limit, wait, used) => denialDe(code, { limit, wait, used })[1],
  invalidInput: (kind, input) =>
    kind === "domain"
      ? `kein gültiger Domainname: ${input}`
      : kind === "reserved-domain"
        ? `${input} gehört zum gemeinsamen Pier dieses Servers; ein Wave braucht eine eigene Domain`
        : `kein gültiger Wave-Name: ${input}`,
  invalid: "Ungültig.",

  notAWaveName: "Das ist kein Wave-Name",
  notADomain: "Das ist keine Domain",
  domainTaken: "Diese Domain ist vergeben",
  domainTakenBody: (suffix) => `Ein anderer Wave antwortet schon für ${suffix}.`,
  domainHasPiers: "Dieser Wave hat noch Namen im offenen Netz",
  domainHasPiersBody: (names) =>
    `Nimm zuerst ${names.join(", ")} heraus (\`wave expose --remove <name>\` auf dem Gerät), dann ändere die Domain.`,
  domainHasPier: "Dieser Wave hat einen Pier",
  domainHasPierBody: (hostname, zone) =>
    `${hostname} antwortet im offenen Netz für *.${zone}. Ein Operator nimmt ihn mit \`wave-admin clear-pier\` heraus, bevor sich die Domain ändern kann.`,
  unknownWave: "Unbekannter Wave",
  nothingToChange: "Es gibt nichts zu ändern.",
  nothingToRemove: "Es gibt nichts zu entfernen.",
  nothingToDelete: "Es gibt nichts zu löschen.",
  notAnEmail: "Das ist keine E-Mail-Adresse",
  cannotInvite: (email) =>
    email ? `${email} lässt sich nicht einladen.` : "Eine leere Adresse lässt sich nicht einladen.",
  notAMember: "Kein Mitglied",
  ownerStays: "Der Eigentümer bleibt",
  ownerStaysBody:
    "Ein Wave ohne seinen Eigentümer ließe sich nicht verwalten. Übergib zuerst die Eigentümerschaft.",
  notAllowed: "Nicht erlaubt",
  onlyOwnerRemovesAdmins: "Nur der Eigentümer kann einen anderen Admin entfernen.",
  invalidRole: "Das ist keine Rolle",
  invalidRoleBody: "Ein Mitglied kann Admin oder einfaches Mitglied werden.",
  ownRoleStays: "Niemand ändert seine eigene Rolle.",
  ownerRoleFixed:
    "Die Rolle des Eigentümers lässt sich nicht ändern. Die Eigentümerschaft wird in einem eigenen Schritt übergeben.",
  onlyOwnerDeletes: "Nur der Eigentümer des Waves kann ihn löschen.",
  noSuchDevice: "Gerät nicht gefunden",
  notInThisWave: "Es ist nicht in diesem Wave.",
  notItsName: "Das ist nicht sein Name",
  typeToConfirm: (name) => `Tippe ${name} zur Bestätigung. Es wurde nichts gelöscht.`,
  renameOwnOnly: "Umbenennen kann ein Gerät nur, wer es hinzugefügt hat, oder wer den Wave verwaltet.",
  ownerCannotLeave:
    "Der Eigentümer kann den Wave nicht verlassen. Übergib die Eigentümerschaft oder lösche den Wave.",

  waveSuspended: "Dieser Wave ist pausiert",
  waveSuspendedBody: (wave) =>
    `${wave} ist pausiert, weil sein Abo nicht aktiv ist. Bis es das wieder ist, kommt kein Gerät hinzu.`,
  deviceLimit: "Gerätegrenze erreicht",
  deviceLimitBody: (wave, limit, used) =>
    `${wave} gehört zu einem kostenlosen Konto, das schon ${used} / ${limit} Geräte hält, gezählt über alle seine Waves. Nächster Schritt: Entferne ein Gerät, das du nicht mehr brauchst, oder schließe ein Abo ab unter ${UPGRADE_PATH}. Dieses Gerät wurde nicht hinzugefügt.`,
  keyInUse: "Die Schlüssel dieses Geräts sind schon vergeben",
  keyInUseBody:
    "Ein anderes Gerät auf diesem Server hält denselben WireGuard- oder Disco-Schlüssel, deshalb wurde dieses nicht hinzugefügt. Führe darauf `wave logout` und `wave login` erneut aus, damit neue Schlüssel entstehen.",
  invitedChoice: "(Einladung)",
  noSeatLeft: "Kein Platz mehr frei",
  noSeatLeftBody: (seats) =>
    `Dieser Wave ist für ${seats} Personen gebucht, offene Einladungen mitgezählt. Buch mehr dazu oder zieh eine Einladung zurück.`,
  accountNoSeatLeft: "Kein Platz für eine weitere Person",
  accountNoSeatLeftBody: (limit, used, free) =>
    free
      ? `Ein kostenloses Konto fasst höchstens ${limit} Personen über alle seine Waves, offene Einladungen mitgezählt, und deins hält ${used} / ${limit}. Wer in mehreren Waves ist, zählt einmal. Nächster Schritt: Zieh eine Einladung zurück oder schließe ein Abo ab unter ${UPGRADE_PATH}.`
      : `Dieses Konto ist für ${limit} Personen über seine Waves gebucht, offene Einladungen mitgezählt, und hält ${used} / ${limit}. Nächster Schritt: Zieh eine Einladung zurück oder buch mehr dazu unter ${UPGRADE_PATH}.`,
  setPasswordTitle: "Lege dein Passwort fest",
  setPasswordFor: (email) =>
    `Für ${email}. Ab jetzt meldest du dich mit dieser Adresse und diesem Passwort an.`,
  savePassword: "Passwort speichern",
  setupGone: "Diesen Link gibt es nicht mehr",
  setupGoneBody: "Er wurde schon benutzt, durch einen neueren ersetzt oder ist abgelaufen.",
  setupHasAccess: "Dieses Konto hat schon einen Zugang",
  setupHasAccessBody:
    "Melde dich wie gewohnt mit deiner Adresse an. Den Link brauchst du nicht mehr, er funktioniert auch nicht mehr.",
  setupForeignOrigin: "Nicht von dieser Seite",
  setupForeignOriginBody: "Öffne den Link aus deiner E-Mail noch einmal und leg das Passwort dort fest.",
  billedNotDeletable: "Dieser Wave ist noch gebucht",
  billedNotDeletableBody: (days) =>
    `Einen Wave mit laufendem Abo löschst du nicht hier: Kündige das Abo, dann wird der Wave ${days} Tage nach dem Ende gelöscht.`,

  invited: (email, wave) => `${email} ist in ${wave} eingeladen`,
  sendLink: (until) => `Schick diesen Link weiter. Er funktioniert einmal und gilt bis ${until}.`,
  back: "Zurück",
  invitationGone: "Diese Einladung gibt es nicht mehr",
  invitationGoneBody: "Sie wurde schon benutzt, zurückgezogen oder ist abgelaufen.",
  join: (wave) => `${wave} beitreten`,
  invitedAsHtml: (email) =>
    `Du wurdest als <code>${e(email)}</code> eingeladen. Melde dich mit dieser Adresse an, um anzunehmen.`,
  passwordTooShort: "Passwort zu kurz",
  useAtLeast: (n) => `Nimm mindestens ${n} Zeichen.`,
  accountExists: "Es gibt schon ein Konto",
  signInAsAndReopen: (email) => `Melde dich als ${email} an und öffne den Link noch einmal.`,
  youAreIn: (wave) => `Du bist jetzt in ${wave}`,
  bringDeviceHtml: (url) => `Führe <code>wave login ${e(url)}</code> aus, um ein Gerät hineinzubringen.`,
  otherAddress: "Diese Einladung gilt einer anderen Adresse",
  otherAddressBody: "Melde dich ab und mit der Adresse an, an die sie ging.",
  unverifiedAddress: "Deine Adresse ist nicht bestätigt",
  unverifiedAddressBody:
    "Der Anmeldedienst, mit dem du dich angemeldet hast, bestätigt sie nicht — deshalb kann sie keine Einladung annehmen.",

  apiUnauthenticated: "nicht angemeldet",
  apiUnknownWave: "unbekannter Wave",
  apiNotAllowed: "nicht erlaubt",
  apiExpectedJson: "application/json erwartet",
  apiNotJson: "kein JSON",
  apiNoPolicy: "keine Policy",
  apiTokenName:
    "Der Name besteht aus Kleinbuchstaben, Ziffern, Punkt, Bindestrich oder Unterstrich (höchstens 63 Zeichen)",
  apiTokenNameTaken: "Ein Token mit diesem Namen wird in diesem Wave schon benutzt",
  apiTokenScopes: (scopes) => `Wähle mindestens einen Bereich aus: ${scopes}`,
  apiTokenDays: (max) => `Die Laufzeit liegt zwischen 1 und ${max} Tagen`,
  apiTokenTags: "Tags sehen aus wie tag:kiosk, und ein Token trägt sie nur mit dem Scope auth-keys:write",
  apiNoSuchToken: "Token nicht gefunden",
  apiExpectedTags: "{ tags: [...] } erwartet",
  apiExpectedAllowed: "{ allowed: true|false } erwartet",
  apiExpectedZoneMode: '{ mode: "shared"|"own" } erwartet',
  apiNoSuchDevice: "Gerät nicht gefunden",
  apiUnknownProvider: (kinds) => `der DNS-Provider muss einer von ${kinds} sein`,
  apiPlaceholderSuffix: (suffix) =>
    `${suffix} ist ein Platzhalter, für den es kein Zertifikat geben kann. Zieh den Wave zuerst auf eine eigene Domain um.`,
  apiNoDnsSecret:
    "Dieser Server kann keine Zugangsdaten speichern: WAVE_DNS_SECRET ist nicht gesetzt. Frag den Betreiber oder nimm manuell.",
  apiNoCredential: "Die Zugangsdaten fehlen.",
  apiCredentialCannotWrite: (suffix, reason) =>
    `Mit diesen Zugangsdaten ließ sich in ${suffix} kein Record schreiben: ${reason}`,
  apiNoProvider: "kein DNS-Provider gesetzt",

  linkTitle: "Konten verknüpfen",
  linkActive: (who) => `Du bist als ${who} angemeldet, einem getrennten Konto.`,
  linkWhyMissing:
    "Der Anmeldedienst hat diese Adresse bei der Anlage des Kontos nicht bestätigt, deshalb blieb es getrennt von einem Konto, das die Adresse schon nutzt. Die Waves jenes Kontos siehst du hier nicht.",
  linkIntro:
    "Hast du so ein Konto, verknüpfst du beide in drei Schritten: die Adresse jetzt beim Anmeldedienst bestätigen, nachweisen, dass du das andere Konto kontrollierst, dann bestätigen, was übergeht. Vor dem letzten Schritt ändert sich nichts.",
  linkNoProvider:
    "Dieses Konto hat keine Anmeldung über einen Anbieter, also gibt es nichts, womit sich die Adresse bestätigen ließe.",
  linkStartWith: (provider) => `Adresse bei ${provider} bestätigen`,
  linkControlTitle: (address) => `Nachweisen, dass du das Konto von ${address} kontrollierst`,
  linkControlIntro:
    "Melde dich noch einmal an jenem Konto an, mit einem seiner eigenen Anmeldewege. Das meldet dich dort nicht an: Du bleibst in diesem Konto, bis du im letzten Schritt bestätigst.",
  linkProvePassword: "Passwort prüfen",
  linkProveWith: (provider) => `Mit ${provider} prüfen`,
  linkNoWay:
    "Jenes Konto hat keinen Anmeldeweg, den diese Seite anbieten kann, also lässt sich nichts verknüpfen. Es wurde nichts geändert.",
  linkConfirmTitle: (from, into) => `${from} mit ${into} zusammenführen?`,
  linkSumIdentities: (list, into) =>
    `Anmeldungen, die zu ${into} wechseln: ${list.join(", ")}. Danach führen sie zu ${into}.`,
  linkSumOwned: (wave, billing, member) =>
    `Dir gehört der Wave ${wave}: Er geht an das andere Konto${member ? ", das dort schon Mitglied ist und Eigentümer wird" : ""}.${billing ? " Abrechnung und Abo bleiben am Wave." : ""}`,
  linkSumMember: (wave, role, target) => {
    const names: Record<string, string> = { owner: "Eigentümer", admin: "Admin", member: "Mitglied" };
    const of = (r: string) => names[r] ?? r;
    return target
      ? `Mitglied in ${wave} als ${of(role)}: Das andere Konto ist dort schon ${of(target)}, behält diese Rolle, und diese Mitgliedschaft entfällt.`
      : `Mitglied in ${wave} als ${of(role)}: wechselt zum anderen Konto.`;
  },
  linkSumDevices: (devices) =>
    devices.length === 0
      ? "Keine Geräte."
      : `${devices.length === 1 ? "1 Gerät wechselt" : `${devices.length} Geräte wechseln`} hinüber und bleiben verbunden, Namen und Adressen unverändert: ${devices.join(", ")}.`,
  linkSumSessions: (n, from, into) =>
    `${n === 1 ? "Die 1 Sitzung" : `Alle ${n} Sitzungen`} von ${from} ${n === 1 ? "endet" : "enden"}. Danach bist du als ${into} angemeldet.`,
  linkSumPassword: (from) => `${from} hat ein Passwort. Es endet mit diesem Konto.`,
  linkConfirm: "Konten zusammenführen",
  linkCancel: "Abbrechen",
  linkDoneTitle: "Die Konten sind zusammengeführt",
  linkDoneBody:
    "Du bist an dem Konto angemeldet, das die Adresse hielt, mit seinen Waves und denen, die dazugekommen sind.",
  linkError: (code) =>
    (
      ({
        expired:
          "Diese Anfrage ist vorbei -- abgebrochen oder zu lange her. Es wurde nichts geändert. Fang neu an.",
        changed:
          "Etwas, woran sie gebunden war, hat sich inzwischen geändert. Es wurde nichts geändert. Fang neu an.",
        unverified: "Der Anmeldedienst bestätigt diese Adresse nicht. Es wurde nichts geändert.",
        "foreign-identity": "Diese Anmeldung gehört nicht zu diesem Konto. Es wurde nichts geändert.",
        stale:
          "Der Anmeldedienst hat aus einer alten Sitzung geantwortet. Melde dich neu an, wenn er danach fragt.",
        "no-target": "Kein anderes Konto hält diese Adresse als bestätigte. Es wurde nichts geändert.",
        ambiguous: "Mehr als ein Konto hält diese Adresse. Frag den Betreiber. Es wurde nichts geändert.",
        "wrong-password": "Falsches Passwort.",
        "wrong-code": "Dieser Code hat nicht funktioniert.",
        throttled: "Zu viele Versuche. Versuch es später noch einmal.",
        "password-needed": "Das dauerte zu lang oder ging zu oft schief. Gib das Passwort noch einmal ein.",
        "not-target": "Diese Anmeldung gehört nicht zum anderen Konto. Es wurde nichts geändert.",
        "no-provider": "Diese Anmeldung gehört nicht zu diesem Konto.",
        "provider-unavailable": "Der Anmeldedienst ist gerade nicht erreichbar.",
        "no-way": "Das andere Konto wurde noch nicht als deins nachgewiesen.",
        "free-limits-waves":
          "Beide Konten sind kostenlos, und ihre Waves zusammen wären mehr, als ein kostenloses Konto fassen darf. Es wurde nichts geändert. Lösche einen Wave oder schließe ein Abo ab und verknüpfe dann erneut.",
        "free-limits-people":
          "Beide Konten sind kostenlos, und ihre Personen zusammen wären mehr, als ein kostenloses Konto fassen darf. Es wurde nichts geändert. Entferne eine Person oder eine Einladung oder schließe ein Abo ab und verknüpfe dann erneut.",
        "free-limits-devices":
          "Beide Konten sind kostenlos, und ihre Geräte zusammen wären mehr, als ein kostenloses Konto fassen darf. Es wurde nichts geändert. Entferne ein Gerät oder schließe ein Abo ab und verknüpfe dann erneut.",
      }) as Record<string, string>
    )[code] ?? "Das hat nicht funktioniert. Es wurde nichts geändert.",
};

export type PageMessages = typeof en;

export const pageMessages = (locale: Locale = "en"): PageMessages => (locale === "de" ? de : en);
