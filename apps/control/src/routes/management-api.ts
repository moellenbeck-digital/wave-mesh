import { TAG_PATTERN } from "@wave/proto";
import { and, asc, eq } from "drizzle-orm";
import { type Context, Hono } from "hono";
import { aclSubjects, getPolicy, setPolicy } from "../acl/store.ts";
import { checkPolicy } from "../acl/validate.ts";
import { type Actor, audit } from "../audit.ts";
import { AccountSeatLimitError, SeatLimitError } from "../billing/seats.ts";
import type { Database } from "../db/client.ts";
import { aclPolicies, users, waveMembers, waves } from "../db/schema.ts";
import type { Config } from "../env.ts";
import { createAuthKey } from "../waves/auth-keys.ts";
import { createInvite, listInvites, looksLikeEmail, normaliseEmail, revokeInvite } from "../waves/invites.ts";
import { addMember, listMembers, type Role, removeMember } from "../waves/members.ts";
import { pierLeaving, unpublishLeavingPier } from "../waves/pier-dns.ts";
import {
  type AuthenticatedToken,
  authenticateServiceToken,
  inviterFor,
  type ServiceTokenScope,
  TokenRateLimit,
} from "../waves/service-tokens.ts";
import type { NetmapHub } from "./control-ws.ts";

/**
 * The management API of a wave (ticket #191): `/api/v1/waves/{wave}/…` with a
 * service token as bearer. Documented in `docs/management-api.openapi.yaml`.
 *
 * Three rules shape every handler here:
 *
 * - **Idempotent.** Asking for a state that already holds answers 2xx with
 *   `unchanged` and writes nothing -- no row, no audit entry, no netmap push.
 * - **Serialised per wave.** A change reads the state it changes under a row
 *   lock, in the transaction that writes it. Two calls at once cannot both
 *   read the old document and each store theirs.
 * - **Owner and admins are not reachable.** A token may add and remove plain
 *   members; it can neither remove nor demote the people who run the wave.
 *
 * Errors are JSON `{ code, message }`. The `code` is the contract; the message
 * is English and for people reading a log. The machine protocol is English on
 * purpose (CLAUDE.md, "Sprachen").
 */

export interface ManagementApiDeps {
  db: Database;
  config: Config;
  hub?: NetmapHub;
  /** For the DNS providers, when a removed member took the pier along. */
  dnsFetch?: typeof fetch;
  /** Only the tests replace it; the default is `config.apiRateLimit` calls a minute. */
  rateLimit?: TokenRateLimit;
}

type Vars = { token: AuthenticatedToken };

const GROUP_NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;
/** A DNS label: what a device name has to be to come out of the allocator unchanged. */
const HOSTNAME = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const AUTH_KEY_DEFAULT_MINUTES = 10;
const AUTH_KEY_MAX_MINUTES = 60;

export function managementApiRoutes({ db, config, hub, dnsFetch, rateLimit }: ManagementApiDeps) {
  const app = new Hono<{ Variables: Vars }>();
  const limiter = rateLimit ?? new TokenRateLimit(config.apiRateLimit);

  const fail = (
    c: Context,
    status: 400 | 401 | 403 | 404 | 409 | 415 | 422 | 429,
    code: string,
    message: string,
    extra: Record<string, unknown> = {},
    headers: Record<string, string> = {},
  ) => c.json({ code, message, ...extra }, status, headers);

  const actorOf = (token: AuthenticatedToken): Actor => ({ userId: null, label: `token:${token.name}` });

  // --- authentication, wave binding, rate limit -----------------------------
  app.use("/api/v1/waves/:wave/*", async (c, next) => {
    const header = c.req.header("authorization") ?? "";
    const match = /^Bearer\s+(\S+)$/i.exec(header);
    const unauthorised = (code: string, message: string) =>
      fail(c, 401, code, message, {}, { "www-authenticate": 'Bearer realm="wave"' });
    if (!match?.[1])
      return unauthorised("token_missing", "send the service token as Authorization: Bearer <token>");

    const token = await authenticateServiceToken(db, match[1]);
    if (token === "unknown") return unauthorised("token_invalid", "this token is not known");
    if (token === "revoked") return unauthorised("token_revoked", "this token has been revoked");
    if (token === "expired") return unauthorised("token_expired", "this token has expired");
    if (token === "creator-gone") {
      return unauthorised(
        "token_creator_gone",
        "whoever created this token no longer manages the wave; it has to be issued again",
      );
    }

    // Right token, wrong wave: a token is for exactly one.
    if (token.waveId !== c.req.param("wave")) {
      return fail(c, 403, "wrong_wave", "this token belongs to another wave");
    }

    const wait = limiter.hit(token.id);
    if (wait !== null) {
      return fail(
        c,
        429,
        "rate_limited",
        `too many requests for this token; retry in ${wait} s`,
        { retryAfter: wait },
        { "retry-after": String(wait) },
      );
    }
    c.set("token", token);
    await next();
  });

  const lacksScope = (c: Context<{ Variables: Vars }>, scope: ServiceTokenScope): Response | null =>
    c.get("token").scopes.includes(scope)
      ? null
      : fail(c, 403, "missing_scope", `this token lacks the scope ${scope}`, { scope });

  /** The `{email}` of a path, normalised and checked, or the refusal. */
  const emailParam = (c: Context<{ Variables: Vars }>, value: string): string | Response => {
    const email = normaliseEmail(value);
    return looksLikeEmail(email) ? email : fail(c, 400, "invalid_email", "not an email address");
  };

  /** An optional JSON object body: `{}` when there is none, the refusal when it is not one. */
  const optionalBody = async (c: Context): Promise<Record<string, unknown> | Response> => {
    const text = await c.req.text();
    if (text.trim() === "") return {};
    try {
      const parsed: unknown = JSON.parse(text);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // falls through to the refusal
    }
    return fail(c, 400, "invalid_json", "the body must be a JSON object");
  };

  /**
   * Every account that carries this address, with its role in the wave.
   *
   * `users.email` is not unique: next to the account a person proved the
   * address for there can be one from a provider that does not vouch for
   * addresses, made by anybody who typed it, and a placeholder from a payment.
   * Picking "the" account by address would pick any of them. The handlers look
   * at all of them and act only on one that is unambiguous.
   */
  const accountsAt = async (
    t: Database,
    waveId: string,
    email: string,
  ): Promise<{ id: string; verified: boolean; role: Role | null }[]> =>
    t
      .select({ id: users.id, verified: users.emailVerified, role: waveMembers.role })
      .from(users)
      .leftJoin(waveMembers, and(eq(waveMembers.userId, users.id), eq(waveMembers.waveId, waveId)))
      .where(eq(users.email, email))
      .orderBy(asc(users.id));

  const isManager = (role: Role | null): role is "owner" | "admin" => role === "owner" || role === "admin";

  // --- members -------------------------------------------------------------
  app.get("/api/v1/waves/:wave/members", async (c) => {
    const waveId = c.req.param("wave");
    const [members, invites] = await Promise.all([listMembers(db, waveId), listInvites(db, waveId)]);
    return c.json({
      members: members.map((member) => ({
        email: member.email,
        name: member.name,
        role: member.role,
        devices: member.nodeCount,
        joinedAt: member.joinedAt.toISOString(),
      })),
      invites: invites.map((invite) => ({
        email: invite.email,
        role: invite.role,
        expiresAt: invite.expiresAt.toISOString(),
      })),
    });
  });

  app.put("/api/v1/waves/:wave/members/:email", async (c) => {
    const refusal = lacksScope(c, "members:write");
    if (refusal) return refusal;
    const waveId = c.req.param("wave");
    const token = c.get("token");
    const email = emailParam(c, c.req.param("email"));
    if (email instanceof Response) return email;
    const body = await optionalBody(c);
    if (body instanceof Response) return body;
    // The API hands out one role. Administrators are made by a person.
    if (body.role !== undefined && body.role !== "member") {
      return fail(c, 422, "role_not_allowed", "only the role member can be assigned through the API");
    }

    type Outcome =
      | { kind: "protected"; role: string }
      | { kind: "unchanged"; state: "member" | "invited" }
      | { kind: "added" }
      | { kind: "ambiguous" }
      | { kind: "invited"; invite: Awaited<ReturnType<typeof createInvite>>; invitedByUserId: string }
      | { kind: "no-inviter" };

    let outcome: Outcome;
    try {
      outcome = await db.transaction(async (tx): Promise<Outcome> => {
        const t = tx as unknown as Database;
        // One change of a wave's people at a time: two calls for the same new
        // address would otherwise both invite, and the second would revoke the
        // link the first just handed out.
        await t.select({ id: waves.id }).from(waves).where(eq(waves.id, waveId)).for("update");

        const accounts = await accountsAt(t, waveId, email);
        // Making `member` of an administrator would demote them.
        const manager = accounts.find((account) => isManager(account.role));
        if (manager?.role) return { kind: "protected", role: manager.role };
        if (accounts.some((account) => account.role === "member"))
          return { kind: "unchanged", state: "member" };

        // Taken in directly only by an account that proved the address -- the
        // same rule an invitation is accepted under (`acceptInvite`). An
        // unconfirmed account of the same address may be anybody's; it gets
        // the invitation below like a stranger, and accepting it needs the proof.
        const verified = accounts.filter((account) => account.verified);
        if (verified.length > 1) return { kind: "ambiguous" };
        const user = verified[0];
        if (user) {
          await addMember(t, waveId, user.id, "member");
          // Their invitation is spent by this; a link that outlives it would
          // only fail later with a confusing message.
          await revokeInvite(t, waveId, { email });
          return { kind: "added" };
        }

        if ((await listInvites(t, waveId)).some((invite) => invite.email === email)) {
          return { kind: "unchanged", state: "invited" };
        }
        const invitedByUserId = await inviterFor(t, waveId, token);
        if (!invitedByUserId) return { kind: "no-inviter" };
        const [wave] = await t.select({ name: waves.name }).from(waves).where(eq(waves.id, waveId)).limit(1);
        const invite = await createInvite(t, {
          waveId,
          waveName: wave?.name ?? waveId,
          email,
          role: "member",
          invitedByUserId,
          baseUrl: config.baseUrl,
        });
        return { kind: "invited", invite, invitedByUserId };
      });
    } catch (error) {
      if (error instanceof AccountSeatLimitError) {
        return fail(c, 409, "people_limit", "the account has no place left for another person", {
          limit: error.limit,
          used: error.used,
        });
      }
      if (error instanceof SeatLimitError) {
        return fail(c, 409, "seat_limit", "the wave has no seat left", { seats: error.seats });
      }
      throw error;
    }

    switch (outcome.kind) {
      case "protected":
        return fail(
          c,
          403,
          "protected_member",
          `${email} is the ${outcome.role} of this wave; owners and admins cannot be changed through the API`,
          { role: outcome.role },
        );
      case "no-inviter":
        return fail(c, 409, "no_inviter", "the wave has no owner who could send the invitation");
      case "ambiguous":
        return fail(
          c,
          409,
          "ambiguous_account",
          `more than one confirmed account has the address ${email}; a person has to add the right one`,
        );
      case "unchanged":
        return c.json({ result: "unchanged", email, state: outcome.state });
      case "added":
        await audit(db, waveId, actorOf(token), {
          action: "member.add",
          target: email,
          detail: { role: "member" },
        });
        return c.json({ result: "added", email, role: "member" });
      case "invited":
        await audit(db, waveId, actorOf(token), {
          action: "invite.create",
          target: email,
          // The actor is the token; the account the invitation is written
          // under (the token's creator, else the owner) is only the detail.
          detail: { role: "member", invitedByUserId: outcome.invitedByUserId },
        });
        // The link exists only here: the database keeps its hash. A repeated
        // call says `unchanged` and cannot give it again.
        return c.json({
          result: "invited",
          email,
          role: "member",
          inviteUrl: outcome.invite.url,
          expiresAt: outcome.invite.expiresAt.toISOString(),
        });
    }
  });

  app.delete("/api/v1/waves/:wave/members/:email", async (c) => {
    const refusal = lacksScope(c, "members:write");
    if (refusal) return refusal;
    const waveId = c.req.param("wave");
    const token = c.get("token");
    const email = emailParam(c, c.req.param("email"));
    if (email instanceof Response) return email;

    type Outcome =
      | { kind: "protected"; role: string }
      | {
          kind: "done";
          removedDevices: number | null;
          revokedInvite: boolean;
          pier: Awaited<ReturnType<typeof pierLeaving>>;
          /** The devices that went, so their control connections can be cut. */
          nodeIds: string[];
        };

    const outcome = await db.transaction(async (tx): Promise<Outcome> => {
      const t = tx as unknown as Database;
      await t.select({ id: waves.id }).from(waves).where(eq(waves.id, waveId)).for("update");

      let removedDevices: number | null = null;
      const nodeIds: string[] = [];
      let pier: Awaited<ReturnType<typeof pierLeaving>> = null;
      const accounts = await accountsAt(t, waveId, email);
      const manager = accounts.find((account) => isManager(account.role));
      if (manager?.role) return { kind: "protected", role: manager.role };
      // Every member account of the address goes: removing "the person" must
      // not leave a second account of theirs behind.
      for (const account of accounts.filter((each) => each.role === "member")) {
        // Only one of them can hold the pier; the first that does is the one.
        pier ??= await pierLeaving(t, { waveId, leaving: { userId: account.id } });
        // The actor is only ever the target's superior here: the target is a
        // plain member, which any role may remove.
        const removal = await removeMember(t, waveId, "admin", account.id);
        if (typeof removal === "object") {
          removedDevices = (removedDevices ?? 0) + removal.removedNodes;
          nodeIds.push(...removal.nodeIds);
        }
      }
      const revokedInvite = await revokeInvite(t, waveId, { email });
      return { kind: "done", removedDevices, revokedInvite, pier, nodeIds };
    });

    if (outcome.kind === "protected") {
      return fail(
        c,
        403,
        "protected_member",
        `${email} is the ${outcome.role} of this wave; owners and admins cannot be removed through the API`,
        { role: outcome.role },
      );
    }

    const removed = outcome.removedDevices !== null;
    if (removed) {
      await unpublishLeavingPier(
        { db, dnsSecret: config.dnsSecret, sharedPier: config.sharedPier, http: dnsFetch },
        outcome.pier,
      );
      await audit(db, waveId, actorOf(token), {
        action: "member.remove",
        target: email,
        detail: { removedDevices: outcome.removedDevices },
      });
      // Their devices are gone from the database. The ones still connected are
      // cut off here; the push is what drops them from everyone else's netmap.
      for (const nodeId of outcome.nodeIds) hub?.disconnect(waveId, nodeId, "node-removed");
      await hub?.broadcast(waveId);
    }
    if (outcome.revokedInvite) {
      await audit(db, waveId, actorOf(token), { action: "invite.revoke", target: email });
    }
    return c.json({
      result: removed ? "removed" : outcome.revokedInvite ? "revoked" : "unchanged",
      email,
      ...(removed ? { removedDevices: outcome.removedDevices } : {}),
    });
  });

  // --- pre-auth keys ---------------------------------------------------------
  // A key for one person's device (ticket #182). It is single-use and short-lived
  // on purpose: the activation service issues it the moment the device asks and
  // hands it straight to the launcher. Nothing here invites anybody -- a person
  // who is not a member is refused, and `PUT members/{email}` is the way in.
  app.post("/api/v1/waves/:wave/members/:email/auth-keys", async (c) => {
    const refusal = lacksScope(c, "auth-keys:write");
    if (refusal) return refusal;
    const waveId = c.req.param("wave") ?? "";
    const token = c.get("token");
    const email = emailParam(c, c.req.param("email") ?? "");
    if (email instanceof Response) return email;
    const body = await optionalBody(c);
    if (body instanceof Response) return body;

    // The API hands out one kind of key. A reusable one would be a standing way
    // in; that stays with a person (web UI, shell).
    if (body.reusable !== undefined) {
      return fail(c, 422, "reusable_not_allowed", "keys issued through the API are always single-use");
    }

    let minutes = AUTH_KEY_DEFAULT_MINUTES;
    if (body.minutes !== undefined) {
      const given = body.minutes;
      if (
        typeof given !== "number" ||
        !Number.isInteger(given) ||
        given < 1 ||
        given > AUTH_KEY_MAX_MINUTES
      ) {
        return fail(
          c,
          400,
          "invalid_minutes",
          `minutes is a whole number from 1 to ${AUTH_KEY_MAX_MINUTES}`,
          { max: AUTH_KEY_MAX_MINUTES },
        );
      }
      minutes = given;
    }

    let hostname: string | undefined;
    if (body.hostname !== undefined) {
      const given = typeof body.hostname === "string" ? body.hostname.trim().toLowerCase() : "";
      if (!HOSTNAME.test(given)) {
        return fail(
          c,
          400,
          "invalid_hostname",
          "a hostname is 1 to 63 lowercase letters, digits and hyphens, not starting or ending with a hyphen",
        );
      }
      hostname = given;
    }

    let tag: string | undefined;
    if (body.tag !== undefined) {
      if (typeof body.tag !== "string" || !TAG_PATTERN.test(body.tag)) {
        return fail(c, 400, "invalid_tag", "not a tag (tags look like tag:kiosk)");
      }
      // A tag replaces the owner in the policy and decides what the device
      // reaches; which ones a token may hand out is said when it is made.
      if (!token.tags.includes(body.tag)) {
        return fail(c, 403, "tag_not_allowed", `this token may not give devices the tag ${body.tag}`, {
          tag: body.tag,
          allowed: token.tags,
        });
      }
      tag = body.tag;
    }

    type Outcome =
      | { kind: "not-member" }
      | { kind: "protected"; role: "owner" | "admin" }
      | { kind: "ambiguous" }
      | { kind: "issued"; key: Awaited<ReturnType<typeof createAuthKey>> };

    const outcome = await db.transaction(async (tx): Promise<Outcome> => {
      const t = tx as unknown as Database;
      // The same lock as every change of a wave's people: a member removed at
      // this moment is either gone before we look or gets their key after.
      await t.select({ id: waves.id }).from(waves).where(eq(waves.id, waveId)).for("update");
      const members = (await accountsAt(t, waveId, email)).filter((account) => account.role !== null);
      // Not for the people who run the wave: a device of theirs is judged by
      // `user:` and `role:` rules meant for them, and a token -- which an admin
      // may create -- would hand those out. Their devices are approved by them.
      const manager = members.find((account) => isManager(account.role));
      if (manager && isManager(manager.role)) return { kind: "protected", role: manager.role };
      // The device becomes this account's, so it has to be the one the address
      // was proved for; an unconfirmed one sharing it may be somebody else's.
      const verified = members.filter((account) => account.verified);
      if (verified.length > 1) return { kind: "ambiguous" };
      const user = verified[0];
      if (!user) return { kind: "not-member" };
      const key = await createAuthKey(t, {
        waveId,
        userId: user.id,
        label: `token:${token.name}`,
        reusable: false,
        minutes,
        hostname,
        tags: tag ? [tag] : [],
        issuedBy: `token:${token.name}`,
      });
      return { kind: "issued", key };
    });

    if (outcome.kind === "protected") {
      return fail(
        c,
        403,
        "protected_member",
        `${email} is the ${outcome.role} of this wave; keys for owners and admins are not issued through the API`,
        { role: outcome.role },
      );
    }
    if (outcome.kind === "ambiguous") {
      return fail(
        c,
        409,
        "ambiguous_account",
        `more than one confirmed member account has the address ${email}; a person has to issue this key`,
      );
    }
    if (outcome.kind === "not-member") {
      return fail(
        c,
        409,
        "not_member",
        `${email} is not a member of this wave; add them with PUT /members/{email} first`,
      );
    }

    await audit(db, waveId, actorOf(token), {
      action: "auth-key.create",
      target: email,
      detail: {
        authKey: outcome.key.id,
        expiresAt: outcome.key.expiresAt.toISOString(),
        ...(hostname ? { hostname } : {}),
        ...(tag ? { tag } : {}),
      },
    });
    // The plaintext exists only in this answer; the database keeps its hash.
    return c.json(
      {
        id: outcome.key.id,
        authKey: outcome.key.token,
        expiresAt: outcome.key.expiresAt.toISOString(),
        email,
      },
      201,
      { "cache-control": "no-store" },
    );
  });

  // --- ACL groups ----------------------------------------------------------
  app.get("/api/v1/waves/:wave/acl-groups", async (c) => {
    const stored = await getPolicy(db, c.req.param("wave"));
    const groups = stored?.document.groups ?? {};
    return c.json({
      policyVersion: stored?.version ?? null,
      groups: Object.entries(groups).map(([selector, members]) => ({
        name: selector.slice("group:".length),
        selector,
        members,
      })),
    });
  });

  /** One entry of one group, changed against the stored document under a lock. */
  const changeGroup = async (c: Context<{ Variables: Vars }>, op: "add" | "remove"): Promise<Response> => {
    const refusal = lacksScope(c, "acl-groups:write");
    if (refusal) return refusal;
    const waveId = c.req.param("wave") ?? "";
    const token = c.get("token");
    // Accepts `friends` and `group:friends`: the selector is what the policy writes.
    const name = (c.req.param("group") ?? "").replace(/^group:/, "");
    if (!GROUP_NAME.test(name)) {
      return fail(c, 400, "invalid_group", "a group name is lowercase letters, digits and hyphens");
    }
    const email = emailParam(c, c.req.param("email") ?? "");
    if (email instanceof Response) return email;
    const selector = `group:${name}`;

    type Outcome =
      | { kind: "unchanged" }
      | { kind: "no-policy" }
      | { kind: "invalid"; errors: string[]; warnings: string[] }
      | { kind: "changed"; version: number; warnings: string[] };

    const outcome = await db.transaction(async (tx): Promise<Outcome> => {
      const t = tx as unknown as Database;
      // The lock is on the policy row, and held until the new document is in:
      // a second call waits here and then reads what the first one wrote.
      const [row] = await t
        .select({ document: aclPolicies.document })
        .from(aclPolicies)
        .where(eq(aclPolicies.waveId, waveId))
        .for("update");
      if (!row) return op === "add" ? { kind: "no-policy" } : { kind: "unchanged" };

      const groups = { ...(row.document.groups ?? {}) };
      const members = groups[selector] ?? [];
      const present = members.some((member) => member.toLowerCase() === email);
      if (op === "add" ? present : !present) return { kind: "unchanged" };

      groups[selector] =
        op === "add" ? [...members, email] : members.filter((member) => member.toLowerCase() !== email);
      const check = checkPolicy({ ...row.document, groups }, await aclSubjects(t, waveId));
      if (!check.policy) return { kind: "invalid", errors: check.errors, warnings: check.warnings };

      const version = await setPolicy(t, waveId, check.policy, null);
      return { kind: "changed", version, warnings: check.warnings };
    });

    switch (outcome.kind) {
      case "no-policy":
        return fail(
          c,
          409,
          "no_policy",
          "the wave has no policy yet; a policy with ACL rules has to exist before groups can be changed (without one, everybody sees everybody)",
        );
      case "invalid":
        return fail(c, 422, "invalid_policy", "the changed policy is not valid; nothing was saved", {
          errors: outcome.errors,
          warnings: outcome.warnings,
        });
      case "unchanged":
        return c.json({ result: "unchanged", group: name, email });
      case "changed":
        await audit(db, waveId, actorOf(token), {
          action: op === "add" ? "acl.group.add" : "acl.group.remove",
          target: `${selector} ${email}`,
          detail: { group: selector, email, version: outcome.version },
        });
        // Pushed, not left to the heartbeat: the same as `set-acl`.
        await hub?.broadcast(waveId);
        return c.json({
          result: op === "add" ? "added" : "removed",
          group: name,
          email,
          policyVersion: outcome.version,
          warnings: outcome.warnings,
        });
    }
  };

  app.put("/api/v1/waves/:wave/acl-groups/:group/members/:email", (c) => changeGroup(c, "add"));
  app.delete("/api/v1/waves/:wave/acl-groups/:group/members/:email", (c) => changeGroup(c, "remove"));

  app.all("/api/v1/waves/:wave/*", (c) => fail(c, 404, "not_found", "no such endpoint"));

  return app;
}
