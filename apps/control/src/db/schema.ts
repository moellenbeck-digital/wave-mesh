import type { AclPolicy, Candidate, ServiceScheme } from "@wave/proto";
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export const users = pgTable("users", {
  id: text("id").primaryKey(),
  /** Lowercased. Null is legitimate: Instagram never hands out an address. */
  email: text("email"),
  /** Only a verified address may ever be used to link a second identity. */
  emailVerified: boolean("email_verified").notNull().default(false),
  name: text("name"),
  avatarUrl: text("avatar_url"),
  /** Argon2id hash; null for accounts that only sign in through a provider. */
  passwordHash: text("password_hash"),
  /**
   * The second factor of the password login (RFC 6238), as base32. Stored as
   * it is, not sealed: it only matters together with the password, and the
   * password is an Argon2id hash -- see CLAUDE.md for the trade.
   */
  totpSecret: text("totp_secret"),
  /** A secret being set up: shown as a QR code, live only once a code from it is confirmed. */
  totpPendingSecret: text("totp_pending_secret"),
  totpEnabledAt: timestamp("totp_enabled_at", { withTimezone: true }),
  /** The 30-second step of the last code accepted; no code at or before it works again. */
  totpLastStep: integer("totp_last_step"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const identities = pgTable(
  "identities",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    /** The provider's stable subject claim -- never the email. */
    subject: text("subject").notNull(),
    email: text("email"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("identities_provider_subject_idx").on(t.provider, t.subject)],
);

/**
 * A hosted customer account ("Kundenkonto"): the unit that is billed.
 *
 * Not a user (`users`, a person who signs in) and not an OIDC identity
 * (`identities`, one provider login of a user). It owns several waves
 * (`waves.account_id`) and, as a model, one shared quota: the quota is not a
 * column but derived from the subscription rows of its waves (the sum of
 * `wave_billing.seats`, see `billing/accounts.ts`), so there is no second
 * number that could drift from what Stripe says. Enforcement is still per wave
 * (`ensureSeatFor`).
 *
 * `owner_user_id` cascades: a deleted user takes the account row with them,
 * which is why every place that deletes a user after moving their waves
 * (`moveTo`, `mergeAccounts`) first hands the account to the target user. The
 * waves stay either way (`waves.account_id` is `set null`).
 * A self-hosted server (no `wave_billing`) has no customer account.
 */
export const customerAccounts = pgTable(
  "customer_accounts",
  {
    /** `ca_…`, permanent. */
    id: text("id").primaryKey(),
    ownerUserId: text("owner_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("customer_accounts_owner_idx").on(t.ownerUserId)],
);

export const waves = pgTable(
  "waves",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    /** Public domain once configured; a placeholder suffix until then. */
    dnsSuffix: text("dns_suffix").notNull(),
    ownerUserId: text("owner_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    ipv4Prefix: text("ipv4_prefix").notNull(),
    ipv6Prefix: text("ipv6_prefix").notNull(),
    /** Bumped whenever the wave's nodes change; carried in every netmap. */
    netmapVersion: integer("netmap_version").notNull().default(1),
    /**
     * The label of the zone the pier serves under the wave's suffix (D12):
     * `pier` makes `app.pier.wave.example.com`. One wildcard record for the
     * whole zone points at the pier, so a name put out writes nothing to DNS.
     */
    pierLabel: text("pier_label").notNull().default("pier"),
    /**
     * Which zone the wave's names take while it uses the shared pier: `shared`
     * puts them under a random label in `WAVE_SHARED_PIER_DOMAIN`
     * (`app.brave-teal-otter.wavepier.net`), `own` under `pierLabel` and the wave's own
     * suffix, with the wildcard written by the wave's DNS provider. A wave with
     * a pier of its own always serves its own zone.
     */
    pierZoneMode: text("pier_zone_mode").$type<"shared" | "own">().notNull().default("shared"),
    /**
     * The random label of the wave's zone under the shared pier domain. Given
     * once, at the first moment it is needed, and kept: every name put out and
     * every certificate issued for one hangs under it.
     */
    sharedPierName: text("shared_pier_name"),
    /**
     * The customer account a billed wave belongs to; null for every self-hosted
     * wave and for a billed one the migration has not reached yet. Never a
     * cascade: the wave row stays when the account row goes.
     */
    accountId: text("account_id").references(() => customerAccounts.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("waves_account_idx").on(t.accountId),
    uniqueIndex("waves_dns_suffix_idx").on(t.dnsSuffix),
    // Two waves sharing a block would hand the same address to two nodes, and a
    // client in both would have two host routes for it. The allocator picks the
    // lowest free block; this is what makes the pick binding.
    uniqueIndex("waves_ipv4_prefix_idx").on(t.ipv4Prefix),
    uniqueIndex("waves_shared_pier_name_idx").on(t.sharedPierName),
  ],
);

export const waveMembers = pgTable(
  "wave_members",
  {
    waveId: text("wave_id")
      .notNull()
      .references(() => waves.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["owner", "admin", "member"] }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.waveId, t.userId] })],
);

/**
 * A pending invitation of one address into one wave.
 *
 * Bound to an email address on purpose: a link anyone could redeem would be a
 * registration page with extra steps, and this server deliberately has none.
 * The address is also what lets a login know it should wait for the invite
 * instead of provisioning a wave of its own (see `ensureWaveForUser`).
 *
 * The token is 32 random bytes and only its SHA-256 is stored -- no Argon2id,
 * unlike a password: there is nothing to guess at that entropy, and the
 * lookup happens on every click of the link.
 */
export const waveInvites = pgTable(
  "wave_invites",
  {
    id: text("id").primaryKey(),
    waveId: text("wave_id")
      .notNull()
      .references(() => waves.id, { onDelete: "cascade" }),
    /** Lowercased. Only this address may redeem the invitation. */
    email: text("email").notNull(),
    /** Never "owner": a wave has exactly one, and it is not handed out by link. */
    role: text("role", { enum: ["admin", "member"] }).notNull(),
    tokenHash: text("token_hash").notNull(),
    invitedByUserId: text("invited_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    acceptedByUserId: text("accepted_by_user_id").references(() => users.id, { onDelete: "set null" }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("wave_invites_token_idx").on(t.tokenHash),
    index("wave_invites_wave_idx").on(t.waveId),
    // Every login looks for an invitation waiting for its address.
    index("wave_invites_email_idx").on(t.email),
  ],
);

/**
 * One-time codes for the day the phone is gone. Stored as SHA-256 like invite
 * tokens: they are random enough that there is nothing to guess, and checking
 * one must not cost an Argon2 round.
 */
export const totpRecoveryCodes = pgTable(
  "totp_recovery_codes",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    codeHash: text("code_hash").notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("totp_recovery_codes_user_idx").on(t.userId)],
);

/**
 * A password login waiting for its second factor. Not a session: it opens
 * nothing but the one form that asks for the code, and lives minutes.
 */
export const loginChallenges = pgTable(
  "login_challenges",
  {
    /** SHA-256 of the token in the cookie, like a session. */
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    next: text("next"),
    attempts: integer("attempts").notNull().default(0),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("login_challenges_user_idx").on(t.userId)],
);

export const sessions = pgTable(
  "sessions",
  {
    /** SHA-256 of the session token. The token itself is never stored. */
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    userAgent: text("user_agent"),
    ip: text("ip"),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

export const nodes = pgTable(
  "nodes",
  {
    id: text("id").primaryKey(),
    waveId: text("wave_id")
      .notNull()
      .references(() => waves.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /**
     * Long-lived device identity; authenticates every request this node makes.
     * Unique per wave, not globally: the same device may have a node in several
     * waves (docs/DEVICE-IDENTITY.md), and the free-account limit counts the
     * distinct keys.
     */
    machineKey: text("machine_key").notNull(),
    /** WireGuard public key. Replaced on re-registration. */
    nodeKey: text("node_key").notNull(),
    discoKey: text("disco_key").notNull(),
    hostname: text("hostname").notNull(),
    os: text("os", { enum: ["linux", "darwin", "windows", "other"] }).notNull(),
    ipv4: text("ipv4").notNull(),
    ipv6: text("ipv6").notNull(),
    /** Addresses this node believes it is reachable at. Replaced wholesale. */
    candidates: jsonb("candidates").$type<Candidate[]>().notNull().default([]),
    approved: boolean("approved").notNull().default(true),
    /**
     * Whether this device may ask for the wave's wildcard (D7).
     *
     * Off unless an operator turns it on, because a wildcard is not a name that
     * belongs to a device: it stands for every name in the wave, and whoever
     * holds its key can be any of them. That is a decision for whoever runs the
     * wave, not for the device asking.
     */
    wildcardAllowed: boolean("wildcard_allowed").notNull().default(false),
    /**
     * Whether this device may put names into the open network through the
     * pier (D12).
     *
     * The first of two locks, and off unless an operator turns it on, for the
     * same reason as the wildcard: a name in the open network is not the
     * device's to decide. A member may not put a wave on the internet on their
     * own, and a server must never guess that they would like to.
     */
    pierAllowed: boolean("pier_allowed").notNull().default(false),
    /**
     * The public addresses of the pier, on the one node an operator made the
     * pier (`admin.ts set-pier`). Configured, never guessed: the control server
     * cannot see which address the world reaches the pier at -- behind an
     * ingress it is not an address the node itself has. Either or both may be
     * set; a node with neither is not a pier.
     */
    pierIpv4: text("pier_ipv4"),
    pierIpv6: text("pier_ipv6"),
    /**
     * Whether this node is the shared pier of the server: the one pier every
     * wave without one of its own puts its names out through. It is a member
     * of its own hosting wave only; to a customer wave it is a peer of exactly
     * the devices that hold a name, and those let it reach only their claimed
     * ports. At most one per server (partial unique index).
     */
    sharedPier: boolean("shared_pier").notNull().default(false),
    /**
     * What this device is to the wave's policy (M7): `tag:nas`, `tag:connector`.
     *
     * Set by an operator, never by the device -- the same reason as the
     * wildcard: a tag is a grant, and a device that could name its own would
     * pick the one with the most access. A tagged device is its tags and no
     * longer counts as its owner's (see AclPolicy).
     */
    tags: jsonb("tags").$type<string[]>().notNull().default([]),
    /**
     * What the device last said about the ports of its wave's policy: true if
     * it enforces them, false if it cannot (and `filterReason` says why), null
     * if it never said -- a client from before the policy existed.
     */
    filterEnforced: boolean("filter_enforced"),
    filterReason: text("filter_reason"),
    /**
     * Whether the wireguard-go this device actually runs takes the hybrid
     * post-quantum handshake (D17): true if it said so, false if it said it
     * cannot, null if it never said -- a client from before D17. Only a pair
     * of two `true`s gets `hybrid` in its netmaps, because there is no
     * fallback between handshake types.
     */
    hybridHandshake: boolean("hybrid_handshake"),
    /**
     * What the device said about itself in its last `hello` (D13): which
     * build, for which machine, and the update channel it was assigned. Null
     * for a client from before self-updates, which never says -- the same
     * shape as `filterEnforced`, and shown next to it.
     */
    clientVersion: text("client_version"),
    clientPlatform: text("client_platform"),
    updateChannel: text("update_channel"),
    ephemeral: boolean("ephemeral").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    keyExpiresAt: timestamp("key_expires_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("nodes_wave_machine_key_idx").on(t.waveId, t.machineKey),
    index("nodes_machine_key_idx").on(t.machineKey),
    uniqueIndex("nodes_wave_ipv4_idx").on(t.waveId, t.ipv4),
    uniqueIndex("nodes_wave_hostname_idx").on(t.waveId, t.hostname),
    index("nodes_wave_idx").on(t.waveId),
    uniqueIndex("nodes_one_shared_pier_idx").on(t.sharedPier).where(sql`${t.sharedPier}`),
  ],
);

/**
 * A service in the wave: a name and an address of its own, reached through one
 * node (D11).
 *
 * Not a node, because a node is a WireGuard peer and a service has no keys --
 * twenty ingresses would be twenty tunnels in one pod. Instead the connector
 * that fronts them is one ordinary node, and each service is an address out of
 * the wave's own block that is routed to it.
 *
 * Addresses and names come from the *same* pool as the nodes': a name in a wave
 * should mean one thing, so `grafana` cannot be a device here and a service
 * there. No index can say that across two tables, which is why the allocation
 * takes a row lock on the wave -- where `netmap_version` already makes the
 * serialisation point.
 */
export const waveServices = pgTable(
  "wave_services",
  {
    id: text("id").primaryKey(),
    waveId: text("wave_id")
      .notNull()
      .references(() => waves.id, { onDelete: "cascade" }),
    /** One label under the wave's suffix, e.g. `grafana`. */
    name: text("name").notNull(),
    /** The node that answers for it -- the cluster's connector. */
    viaNodeId: text("via_node_id")
      .notNull()
      .references(() => nodes.id, { onDelete: "cascade" }),
    ipv4: text("ipv4").notNull(),
    ipv6: text("ipv6").notNull(),
    /**
     * How the cluster serves it, which only the cluster can know (D11).
     *
     * https by default, and that is not a guess about the world: every service
     * that existed before this column came from an operator that never said,
     * and a name under the wave's own domain is there to carry a certificate
     * (D7). An operator that reports an Ingress without TLS moves it to http.
     */
    scheme: text("scheme").$type<ServiceScheme>().notNull().default("https"),
    /** Independent full-set owners: a local mapping must never erase an operator's set. */
    source: text("source").$type<"connector" | "local">().notNull().default("connector"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("wave_services_name_idx").on(t.waveId, t.name),
    uniqueIndex("wave_services_ipv4_idx").on(t.waveId, t.ipv4),
    index("wave_services_node_idx").on(t.viaNodeId),
  ],
);

/**
 * A name a device has put into the open network through the pier (D12).
 *
 * The row is the *grant*: the name is what the pier's SNI lookup answers, the
 * port is where on the device the connection is spliced to, and the device is
 * the one that terminates TLS there with its own certificate (D7).
 *
 * Like a service, a name lives in one namespace with the devices and the
 * services, so no unique index can span them; the writes run under the same
 * row lock on `waves`.
 */
export const wavePiers = pgTable(
  "wave_piers",
  {
    id: text("id").primaryKey(),
    waveId: text("wave_id")
      .notNull()
      .references(() => waves.id, { onDelete: "cascade" }),
    /** The device that answers for the name -- not the pier node. */
    nodeId: text("node_id")
      .notNull()
      .references(() => nodes.id, { onDelete: "cascade" }),
    /** One label under the wave's suffix, e.g. `app`. */
    name: text("name").notNull(),
    /** The TCP port on the device the pier splices to. */
    port: integer("port").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("wave_piers_name_idx").on(t.waveId, t.name), index("wave_piers_node_idx").on(t.nodeId)],
);

/**
 * Who may reach whom in a wave (M7). No row means the full mesh of D9.
 *
 * One document per wave rather than a table of rules: a policy is read and
 * written whole, validated whole, and an edit that is half applied is a policy
 * nobody wrote.
 */
export const aclPolicies = pgTable("acl_policies", {
  waveId: text("wave_id")
    .primaryKey()
    .references(() => waves.id, { onDelete: "cascade" }),
  document: jsonb("document").$type<AclPolicy>().notNull(),
  /** Counts every change, so a log line can say which one a device is on. */
  version: integer("version").notNull().default(1),
  updatedByUserId: text("updated_by_user_id").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Who changed what in a wave, and when (M7).
 *
 * Written next to the change and never updated. The actor is kept twice: as a
 * reference while the account exists, and as the words it had at the time --
 * an entry that says "a user who has since been deleted" answers nothing.
 * Entries go with their wave: a wave that is deleted takes its history along,
 * the same as its devices and members.
 */
export const auditLog = pgTable(
  "audit_log",
  {
    id: text("id").primaryKey(),
    waveId: text("wave_id")
      .notNull()
      .references(() => waves.id, { onDelete: "cascade" }),
    actorUserId: text("actor_user_id").references(() => users.id, { onDelete: "set null" }),
    /** An address, or `shell:<user>` for wave-admin, or `device:<hostname>`. */
    actor: text("actor").notNull(),
    /** A dotted name: `acl.set`, `member.remove`, `device.approve`. */
    action: text("action").notNull(),
    /** What it was done to, in words: a hostname, an address, a key id. */
    target: text("target"),
    detail: jsonb("detail").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("audit_log_wave_idx").on(t.waveId, t.createdAt)],
);

/**
 * A key that lets a device enrol without a browser (D11's prerequisite).
 *
 * The approval flow needs a human at a link, and some devices have nobody:
 * a connector in a Kubernetes cluster is deployed, not clicked. A pre-auth key
 * is that human's decision made in advance -- it names the wave, it expires,
 * and it can be withdrawn.
 *
 * Only the SHA-256 is stored, like an invitation: 32 random bytes have nothing
 * to guess, and the comparison happens on every registration.
 */
export const waveAuthKeys = pgTable(
  "wave_auth_keys",
  {
    id: text("id").primaryKey(),
    waveId: text("wave_id")
      .notNull()
      .references(() => waves.id, { onDelete: "cascade" }),
    /** Whose devices these become; a key cannot outlive its author's account. */
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    /** What it is for, so a list of keys says something a month later. */
    label: text("label"),
    /**
     * Whether more than one device may use it. A cluster that scales its
     * connector needs that; a single machine should not have it.
     */
    reusable: boolean("reusable").notNull().default(false),
    /** Devices enrolled with it, for the same reason. */
    uses: integer("uses").notNull().default(0),
    /**
     * What the device is called when it enrols with this key, if the issuer said
     * so (ticket #182). Null: the device names itself, as ever.
     */
    hostname: text("hostname"),
    /**
     * The tags the device gets when it enrols (`tag:kiosk`). Set by whoever
     * issued the key, never by the device: the same rule as for any tag.
     */
    tags: jsonb("tags").$type<string[]>().notNull().default([]),
    /**
     * Who issued the key when it was not a person in the web UI or the shell:
     * `token:<name>` for a service token of the management API. Goes into the
     * audit entry of the enrolment, so a device can be traced to the call.
     */
    issuedBy: text("issued_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("wave_auth_keys_token_idx").on(t.tokenHash),
    index("wave_auth_keys_wave_idx").on(t.waveId),
  ],
);

/**
 * A bearer token for the management API of one wave (ticket #191).
 *
 * Where a pre-auth key lets a device in, this lets a *service* manage the
 * wave: an activation service adds members and ACL group entries without a web
 * session and without database access. Same treatment as the key: 32 random
 * bytes, shown once, only the SHA-256 stored, bound to one wave, expiring,
 * revocable.
 *
 * `scopes` is what it may change (`members:write`, `acl-groups:write`,
 * `auth-keys:write`); reading is open to every valid token of the wave. The
 * creator is nullable: a token made on the shell has no account behind it, and
 * a deleted account must not take the token down with it -- that is what
 * revoking is for.
 */
export const waveServiceTokens = pgTable(
  "wave_service_tokens",
  {
    id: text("id").primaryKey(),
    waveId: text("wave_id")
      .notNull()
      .references(() => waves.id, { onDelete: "cascade" }),
    /** What the audit log calls it: `token:<name>`. Unique among the wave's live tokens. */
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull(),
    scopes: jsonb("scopes").$type<string[]>().notNull(),
    /**
     * The tags a pre-auth key issued through this token may give its device.
     * Empty: none. A tag decides what the policy lets a device reach, so the
     * person making the token says which ones its holder may hand out.
     */
    tags: jsonb("tags").$type<string[]>().notNull().default([]),
    createdByUserId: text("created_by_user_id").references(() => users.id, { onDelete: "set null" }),
    /** Who, in words, as the audit log keeps it: an address or `shell:<user>`. */
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("wave_service_tokens_hash_idx").on(t.tokenHash),
    index("wave_service_tokens_wave_idx").on(t.waveId),
    uniqueIndex("wave_service_tokens_name_idx").on(t.waveId, t.name).where(sql`${t.revokedAt} is null`),
  ],
);

/**
 * A token of the operator API (ticket #201): `/api/v1/server/…`, for an
 * external provisioner that makes one wave per subscription.
 *
 * Not bound to a wave -- that is the difference to `wave_service_tokens`, and
 * why the two are separate tables and separate route blocks. Like every token
 * only its SHA-256 is kept. The name is what the audit log calls the actor
 * (`server-token:<name>`), so it is unique among the live tokens.
 */
export const serverTokens = pgTable(
  "server_tokens",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull(),
    scopes: jsonb("scopes").$type<string[]>().notNull(),
    /**
     * The tags a device key issued through this token may give its device
     * (`device-keys:write`, ticket #243). Empty: no tag is allowed.
     */
    tags: jsonb("tags").$type<string[]>().notNull().default([]),
    /** Who made it, in words: `shell:<user>`. */
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("server_tokens_hash_idx").on(t.tokenHash),
    uniqueIndex("server_tokens_name_idx").on(t.name).where(sql`${t.revokedAt} is null`),
  ],
);

/**
 * A wave the operator API made, under the id the provisioner knows it by.
 *
 * `external_id` is the idempotency key. The request is kept as it was sent
 * (name, suffix, owner address as normalised) so a second call can be told
 * from a repeat: the same data answers with the same wave, other data with a
 * conflict. The wave itself may have been renamed since.
 *
 * `state` is read by `isSuspended()`: `suspended` and `deleting` both stop the
 * mesh and keep every row. `deleting` carries `delete_after`; the sweep
 * deletes the wave then, like an ended subscription's.
 */
export const serverWaves = pgTable(
  "server_waves",
  {
    waveId: text("wave_id")
      .primaryKey()
      .references(() => waves.id, { onDelete: "cascade" }),
    externalId: text("external_id").notNull(),
    name: text("name").notNull(),
    dnsSuffix: text("dns_suffix").notNull(),
    ownerEmail: text("owner_email").notNull(),
    /**
     * The block size the operator asked for (#245), as the wave was made with
     * it; it does not change later. The block itself is `waves.ipv4_prefix`.
     */
    prefixLength: integer("prefix_length").notNull().default(16),
    state: text("state", { enum: ["active", "suspended", "deleting"] })
      .notNull()
      .default("active"),
    deleteAfter: timestamp("delete_after", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("server_waves_external_id_idx").on(t.externalId)],
);

/**
 * A device waiting for a human to approve it. Created by an unauthenticated
 * registration and consumed either by the browser flow or a pre-auth key.
 */
export const authRequests = pgTable(
  "auth_requests",
  {
    id: text("id").primaryKey(),
    machineKey: text("machine_key").notNull(),
    nodeKey: text("node_key").notNull(),
    discoKey: text("disco_key").notNull(),
    hostname: text("hostname").notNull(),
    os: text("os", { enum: ["linux", "darwin", "windows", "other"] }).notNull(),
    /** SHA-256 of the secret the client polls with. */
    pollSecretHash: text("poll_secret_hash").notNull(),
    status: text("status", { enum: ["pending", "authorized", "expired"] })
      .notNull()
      .default("pending"),
    nodeId: text("node_id").references(() => nodes.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [uniqueIndex("auth_requests_poll_secret_idx").on(t.pollSecretHash)],
);

/**
 * This server's account at one ACME directory (D7).
 *
 * One account for the whole server, not one per wave: an account is only how
 * the CA recognises us, and the authorisation that matters happens per name
 * through dns-01. The key is stored as it is -- it authenticates nothing but
 * the account, and every certificate it could ever ask for still requires
 * control of the zone. The DNS token below is the dangerous secret, and that
 * one is sealed.
 */
/** One dns-01 challenge as the order remembers it. */
export interface CertChallenge {
  /** The record to create, e.g. _acme-challenge.laptop.wave.example.com. */
  name: string;
  value: string;
  /** Where to tell the CA to look, and where to read the outcome. */
  challengeUrl: string;
  authorizationUrl: string;
}

export const acmeAccounts = pgTable("acme_accounts", {
  /** The directory URL is the identity: staging and production are two accounts. */
  directoryUrl: text("directory_url").primaryKey(),
  /** PKCS#8 PEM, P-256. Created on first use. */
  privateKeyPem: text("private_key_pem").notNull(),
  /** The account URL the CA handed back; null until it has been registered. */
  accountUrl: text("account_url"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * How a wave writes into its own zone, so the control server can answer the
 * dns-01 challenge for it.
 *
 * One credential per wave, because a zone belongs to a wave the same way its
 * suffix does. The token is sealed with WAVE_DNS_SECRET and never stored as it
 * was typed: a database dump must not be a set of keys to other people's
 * domains.
 */
export const dnsCredentials = pgTable("dns_credentials", {
  waveId: text("wave_id")
    .primaryKey()
    .references(() => waves.id, { onDelete: "cascade" }),
  provider: text("provider", { enum: ["cloudflare", "hetzner", "ionos", "inwx", "manual"] }).notNull(),
  /**
   * AES-256-GCM, keyed by WAVE_DNS_SECRET. Never the token itself, and null in
   * the manual mode -- there is no token when a person writes the record.
   */
  tokenSealed: text("token_sealed"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * One certificate a node asked for, from the request to the finished chain.
 *
 * A row rather than a promise in memory, because issuance takes as long as a
 * CA takes: the node posts its CSR, gets an id, and comes back for the chain.
 * A restart in between therefore loses the order and not the node's key -- the
 * key never left the node in the first place.
 */
export const certificateOrders = pgTable(
  "certificate_orders",
  {
    id: text("id").primaryKey(),
    waveId: text("wave_id")
      .notNull()
      .references(() => waves.id, { onDelete: "cascade" }),
    nodeId: text("node_id")
      .notNull()
      .references(() => nodes.id, { onDelete: "cascade" }),
    /** The names as authorised, which is also what the CSR asked for. */
    names: jsonb("names").$type<string[]>().notNull(),
    /**
     * The dns-01 challenges of this order, with the record each one needs.
     *
     * Stored rather than held in memory because in the manual mode the order
     * waits for a person: the record may appear minutes or days later, and a
     * restart in between must not lose an order the CA is still holding open.
     */
    challenges: jsonb("challenges").$type<CertChallenge[]>().notNull().default([]),
    /** The order at the CA, so a resumed run picks up the same one. */
    acmeOrderUrl: text("acme_order_url"),
    /**
     * The request itself, base64. Kept because finalising happens minutes after
     * the node posted it and may well happen after a restart -- and because a
     * CSR is public: it is a name and a public key, signed.
     */
    csr: text("csr").notNull(),
    /**
     * `waiting` is the manual mode: the record has been named and nothing will
     * happen until it exists in the zone.
     */
    status: text("status", { enum: ["pending", "waiting", "valid", "failed"] })
      .notNull()
      .default("pending"),
    /** Leaf first, as the CA served it. Public, like every certificate. */
    chainPem: text("chain_pem"),
    /** Why it failed, in the words the node gets to see. */
    error: text("error"),
    /** ARI's suggestion, or two thirds of the lifetime when the CA has none. */
    renewAt: timestamp("renew_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [
    index("certificate_orders_node_idx").on(t.nodeId),
    index("certificate_orders_wave_idx").on(t.waveId),
  ],
);

/**
 * A wave someone pays for (Stripe, through wave-mesh.org). Only billed waves
 * have a row here; a self-hosted wave never does, and nothing below applies to
 * it.
 *
 * The subscription id is the key the site speaks in: Stripe repeats events and
 * delivers them out of order, so every call names the subscription and states
 * what the wave should be, rather than describing a change. Saying the same
 * thing twice is then the same as saying it once.
 */
export const waveBilling = pgTable(
  "wave_billing",
  {
    waveId: text("wave_id")
      .primaryKey()
      .references(() => waves.id, { onDelete: "cascade" }),
    subscriptionId: text("subscription_id").notNull(),
    /** How many people the wave may hold: members plus open invitations. */
    seats: integer("seats").notNull(),
    /** "suspended" and "ended" keep every row and stop the mesh; see netmap/build.ts. */
    state: text("state", { enum: ["active", "suspended", "ended"] }).notNull(),
    /** Set once a subscription has ended; the sweep deletes the wave after it. */
    deleteAfter: timestamp("delete_after", { withTimezone: true }),
    /**
     * When the site read the state it last sent (ms, from Stripe's clock or the
     * site's). Two events handled at once can land in either order; an update
     * older than this one is a stale read and is not applied.
     */
    stateAsOf: bigint("state_as_of", { mode: "number" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("wave_billing_subscription_idx").on(t.subscriptionId)],
);

/**
 * The subscription of a whole customer account (ticket #117), as opposed to
 * `wave_billing`, which is the subscription of one wave.
 *
 * Additive: nothing existing changes. The account's plan is *derived* and never
 * stored (`billing/plan.ts`): paid when the account has a row here that is not
 * `ended`, or when one of its waves has a `wave_billing` row; free otherwise.
 * A cancellation (`ended`) therefore lets the account fall back to free without
 * touching a wave, key, address or connection. `delete_after` is only the date
 * the site was told; nothing is deleted when it passes.
 *
 * At most one row per account is not `ended` (partial unique index): a second
 * live subscription for the same account is a conflict, not a second quota.
 */
export const accountSubscriptions = pgTable(
  "account_subscriptions",
  {
    id: text("id").primaryKey(),
    subscriptionId: text("subscription_id").notNull(),
    accountId: text("account_id")
      .notNull()
      .references(() => customerAccounts.id, { onDelete: "cascade" }),
    /** How many people the account may hold across all its waves. */
    seats: integer("seats").notNull(),
    state: text("state", { enum: ["active", "suspended", "ended"] }).notNull(),
    /** When the site read the state last applied (ms); an older read is stale. */
    stateAsOf: bigint("state_as_of", { mode: "number" }),
    /** Only in `ended`: the date the site was told the data goes. Nothing deletes by it. */
    deleteAfter: timestamp("delete_after", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("account_subscriptions_subscription_idx").on(t.subscriptionId),
    index("account_subscriptions_account_idx").on(t.accountId),
    uniqueIndex("account_subscriptions_one_live_idx").on(t.accountId).where(sql`${t.state} <> 'ended'`),
  ],
);

/**
 * A link that lets an account set its first password, sent to its address.
 *
 * Stored as SHA-256 like invitation tokens. Following it proves the mailbox,
 * which is why redeeming it is what marks the address verified -- nothing
 * before it did.
 */
export const passwordSetups = pgTable(
  "password_setups",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    /**
     * What asked for the link -- for billing, the Stripe checkout session.
     * The same key gets the same link back while it is unused, so a webhook
     * delivered twice mails one link instead of revoking the first.
     */
    key: text("key"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("password_setups_token_idx").on(t.tokenHash),
    index("password_setups_user_idx").on(t.userId),
  ],
);

/**
 * A registration waiting for its confirmation mail (ticket #150): the address
 * and the Argon2id hash of the password chosen at `/signup`.
 *
 * Deliberately not a row in `users`: an account that exists can sign in, and an
 * unconfirmed address must not. The account is made when the link of the mail
 * is used (auth/signup-password.ts), and not before. Only the SHA-256 of the
 * token is stored, like a setup link; a new registration of the same address
 * revokes the older ones.
 */
export const signupVerifications = pgTable(
  "signup_verifications",
  {
    id: text("id").primaryKey(),
    /** Lowercased, as `users.email`. */
    email: text("email").notNull(),
    passwordHash: text("password_hash").notNull(),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("signup_verifications_token_idx").on(t.tokenHash),
    index("signup_verifications_email_idx").on(t.email),
  ],
);

/**
 * A link to choose a new password after "forgot password" (ticket #159).
 *
 * Its own table, not `password_setups`: that one says "this account has no way
 * in yet" (and answers 410 once it has), the reverse of what a reset is for.
 * Only the SHA-256 of the token is stored. A link is good once and for an hour;
 * a new request revokes the open links of the address, and spending a link
 * revokes the rest of the account's.
 */
export const passwordResets = pgTable(
  "password_resets",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Lowercased, as `users.email`, when the link was issued. */
    email: text("email").notNull(),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("password_resets_token_idx").on(t.tokenHash),
    index("password_resets_email_idx").on(t.email),
    index("password_resets_user_idx").on(t.userId),
  ],
);

/**
 * A guided link of two accounts that one person ended up with: B, the account
 * a provider login made because the provider did not vouch for the address,
 * into A, the verified account that holds the address.
 *
 * Three proofs, in this order, each stamped on the row and re-checked by the
 * server at every step: the provider vouches for the address now (`verified_at`,
 * which also fixes A), the person controls A through one of A's own ways in
 * (`control_at`), and a POST on the summary page. Only the SHA-256 of the
 * token is stored, like a setup link. The row is spent by the merge, which
 * also deletes B -- and with it this row.
 */
export const accountLinks = pgTable(
  "account_links",
  {
    id: text("id").primaryKey(),
    /** B: the account that asked, and the only session that may continue. */
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    /** The provider (its id, e.g. `oidc`) that vouches for the address in step one. */
    authProvider: text("auth_provider").notNull(),
    /** B's identity that the fresh login proved, as `identities` has it. */
    provider: text("provider"),
    subject: text("subject"),
    /** The confirmed address, normalised: what A is found by. */
    email: text("email"),
    /** A: fixed when the address is proven, checked again before anything moves. */
    targetUserId: text("target_user_id").references(() => users.id, { onDelete: "cascade" }),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    /** A's password was right and its second factor is still to come. */
    passwordAt: timestamp("password_at", { withTimezone: true }),
    codeAttempts: integer("code_attempts").notNull().default(0),
    /** A's control is proven; `control_method` says by what (`password`, a provider). */
    controlAt: timestamp("control_at", { withTimezone: true }),
    controlMethod: text("control_method"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("account_links_token_idx").on(t.tokenHash),
    index("account_links_user_idx").on(t.userId),
  ],
);

export const schema = {
  users,
  customerAccounts,
  accountSubscriptions,
  waveAuthKeys,
  waveServiceTokens,
  serverTokens,
  serverWaves,
  waveServices,
  wavePiers,
  identities,
  waves,
  waveMembers,
  waveInvites,
  sessions,
  nodes,
  authRequests,
  acmeAccounts,
  dnsCredentials,
  certificateOrders,
};
