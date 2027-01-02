import { type AclPolicy, TAG_PATTERN } from "@wave/proto";
import { eq } from "drizzle-orm";
import { type Context, Hono } from "hono";
import { checkPolicy } from "../acl/validate.ts";
import { type Actor, audit } from "../audit.ts";
import type { Database } from "../db/client.ts";
import { waves } from "../db/schema.ts";
import type { Config } from "../env.ts";
import { isWithin, LONGEST_WAVE_PREFIX_LENGTH } from "../net/addressing.ts";
import { clientAddress } from "../net/peer.ts";
import { createAuthKey } from "../waves/auth-keys.ts";
import { looksLikeEmail, normaliseEmail } from "../waves/invites.ts";
import {
  InvalidInputError,
  IPV4_PREFIX_LENGTH,
  normaliseDnsSuffix,
  normaliseWaveName,
} from "../waves/provision.ts";
import {
  type AuthenticatedServerToken,
  authenticateServerToken,
  type ServerTokenScope,
} from "../waves/server-tokens.ts";
import {
  deleteServerWave,
  provisionServerWave,
  type ServerWaveView,
  serverActorLabel,
  serverWaveByExternalId,
  serverWaveById,
  setServerWaveState,
} from "../waves/server-waves.ts";
import {
  createServiceToken,
  MAX_TOKEN_TTL_DAYS,
  normaliseScopes,
  SERVICE_TOKEN_SCOPES,
  ServiceTokenInputError,
  TokenRateLimit,
} from "../waves/service-tokens.ts";
import type { NetmapHub } from "./control-ws.ts";

/**
 * The operator API (ticket #201): `/api/v1/server/…` with a server token as
 * bearer. Documented in `docs/management-api.openapi.yaml`.
 *
 * It is a second block of routes next to the wave management API
 * (`management-api.ts`, W1) and shares nothing with it but the conventions:
 * a server token is not bound to a wave and is unknown to W1, a service token
 * is unknown here, and each block looks only in its own table.
 *
 * Three things hold for every request, in this order:
 *
 * - **The network.** `SERVER_API_ALLOWED_CIDRS` says which addresses may call
 *   at all; empty or unset it is nobody, and the answer is 403 before the token
 *   is even looked at. The address is the socket's (or a trusted proxy's, see
 *   `WAVE_TRUSTED_PROXIES`), never a header the caller wrote.
 * - **The token.** Bearer, hash lookup, not revoked, not expired.
 * - **The rate.** `WAVE_API_RATE_LIMIT` calls a minute per token.
 *
 * It reaches only the waves it made itself (the rows of `server_waves`): a
 * wave somebody created by hand is "not found" here, whatever its id.
 *
 * Errors are JSON `{ code, message }`; the `code` is the contract.
 */

export interface ServerApiDeps {
  db: Database;
  config: Config;
  hub?: NetmapHub;
  /** Only the tests replace it; the default is `config.apiRateLimit` calls a minute. */
  rateLimit?: TokenRateLimit;
  /** Where a request came from. Tests have no socket and say it themselves. */
  clientOf?: (c: Context) => string | undefined;
}

type Vars = { token: AuthenticatedServerToken };

/** What an id of the provisioner may look like: it ends up in a path and in the audit log. */
const EXTERNAL_ID = /^[A-Za-z0-9._:@-]{1,128}$/;
/** The block sizes an operator may ask for (#245): no wave is larger than the /16 of a purchase. */
const PREFIX_LENGTH_RANGE = { min: IPV4_PREFIX_LENGTH, max: LONGEST_WAVE_PREFIX_LENGTH } as const;
const KEY_DEFAULT_DAYS = 90;
const DEFAULT_CONNECTOR_TAG = "tag:connector";
/** Device keys (#243): as short-lived as the ones of the wave API (#182), and the same hostnames. */
const DEVICE_KEY_DEFAULT_MINUTES = 10;
const DEVICE_KEY_MAX_MINUTES = 60;
const HOSTNAME = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

export function serverApiRoutes({ db, config, hub, rateLimit, clientOf }: ServerApiDeps) {
  const app = new Hono<{ Variables: Vars }>();
  const limiter = rateLimit ?? new TokenRateLimit(config.apiRateLimit);
  const { allowedCidrs, retentionDays } = config.serverApi;

  const fail = (
    c: Context,
    status: 400 | 401 | 403 | 404 | 409 | 422 | 429,
    code: string,
    message: string,
    extra: Record<string, unknown> = {},
    headers: Record<string, string> = {},
  ) => c.json({ code, message, ...extra }, status, headers);

  const actorOf = (token: AuthenticatedServerToken): Actor => ({
    userId: null,
    label: serverActorLabel(token.name),
  });

  // --- network, authentication, rate limit ----------------------------------
  app.use("/api/v1/server/*", async (c, next) => {
    // Closed by default, and closed before anything else is said: without a
    // list nobody may ask, and a caller from outside it learns nothing about
    // tokens.
    const from = (clientOf ?? clientAddress)(c);
    if (allowedCidrs.length === 0 || !from || !isWithin(from, allowedCidrs)) {
      return fail(c, 403, "network_not_allowed", "the operator API is not reachable from this address");
    }

    const header = c.req.header("authorization") ?? "";
    const match = /^Bearer\s+(\S+)$/i.exec(header);
    const unauthorised = (code: string, message: string) =>
      fail(c, 401, code, message, {}, { "www-authenticate": 'Bearer realm="wave-server"' });
    if (!match?.[1])
      return unauthorised("token_missing", "send the server token as Authorization: Bearer <token>");

    const token = await authenticateServerToken(db, match[1]);
    if (token === "unknown") return unauthorised("token_invalid", "this token is not known");
    if (token === "revoked") return unauthorised("token_revoked", "this token has been revoked");
    if (token === "expired") return unauthorised("token_expired", "this token has expired");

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

  const lacksScope = (c: Context<{ Variables: Vars }>, scope: ServerTokenScope): Response | null =>
    c.get("token").scopes.includes(scope)
      ? null
      : fail(c, 403, "missing_scope", `this token lacks the scope ${scope}`, { scope });

  /** A JSON object body; `{}` when optional and empty, the refusal when it is none. */
  const jsonBody = async (c: Context, required: boolean): Promise<Record<string, unknown> | Response> => {
    const text = await c.req.text();
    if (text.trim() === "") {
      return required ? fail(c, 400, "invalid_json", "the body must be a JSON object") : {};
    }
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

  const text = (body: Record<string, unknown>, field: string): string | null => {
    const value = body[field];
    return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
  };

  const present = (view: ServerWaveView) => ({
    waveId: view.waveId,
    externalId: view.externalId,
    name: view.name,
    domain: view.dnsSuffix,
    prefixLength: view.prefixLength,
    state: view.state,
    deleteAfter: view.deleteAfter?.toISOString() ?? null,
    owner: view.owner,
    createdAt: view.createdAt.toISOString(),
  });

  /** The wave of the path, if the API made it; otherwise the refusal. */
  const waveOf = async (c: Context<{ Variables: Vars }>): Promise<ServerWaveView | Response> =>
    (await serverWaveById(db, c.req.param("wave") ?? "")) ??
    fail(c, 404, "wave_not_found", "this operator API has no such wave");

  const deleting = (c: Context, view: ServerWaveView) =>
    fail(c, 409, "wave_deleting", "the wave is being deleted and takes no more changes", {
      deleteAfter: view.deleteAfter?.toISOString() ?? null,
    });

  // --- waves -----------------------------------------------------------------
  app.post("/api/v1/server/waves", async (c) => {
    const refusal = lacksScope(c, "waves:write");
    if (refusal) return refusal;
    const token = c.get("token");
    const body = await jsonBody(c, true);
    if (body instanceof Response) return body;

    const externalId = text(body, "external_id");
    const rawName = text(body, "name");
    const rawSuffix = text(body, "dns_suffix");
    const rawOwner = text(body, "owner_email");
    for (const [field, value] of [
      ["external_id", externalId],
      ["name", rawName],
      ["dns_suffix", rawSuffix],
      ["owner_email", rawOwner],
    ] as const) {
      if (value === null) return fail(c, 400, "invalid_request", `${field} is required`, { field });
    }
    if (!externalId || !rawName || !rawSuffix || !rawOwner)
      return fail(c, 400, "invalid_request", "incomplete");
    if (!EXTERNAL_ID.test(externalId)) {
      return fail(c, 400, "invalid_external_id", "external_id is 1 to 128 letters, digits and . _ : @ -", {
        field: "external_id",
      });
    }
    const ownerEmail = normaliseEmail(rawOwner);
    if (!looksLikeEmail(ownerEmail))
      return fail(c, 400, "invalid_email", "owner_email is not an email address");

    let name: string;
    let dnsSuffix: string;
    try {
      name = normaliseWaveName(rawName);
      dnsSuffix = normaliseDnsSuffix(rawSuffix, { sharedPierDomain: config.sharedPier?.domain });
    } catch (error) {
      if (error instanceof InvalidInputError) {
        return error.kind === "wave-name"
          ? fail(
              c,
              422,
              "invalid_name",
              "a wave name starts with a letter and uses letters, digits and hyphens",
              {
                field: "name",
              },
            )
          : fail(
              c,
              422,
              error.kind === "reserved-domain" ? "reserved_dns_suffix" : "invalid_dns_suffix",
              error.message,
              {
                field: "dns_suffix",
              },
            );
      }
      throw error;
    }

    // Only a whole number of the allowed range: a string, a float, a boolean
    // are refused like a number out of range. `null` is as good as left out.
    let prefixLength: number | undefined;
    if (body.prefix_length !== undefined && body.prefix_length !== null) {
      const asked = body.prefix_length;
      if (
        typeof asked !== "number" ||
        !Number.isInteger(asked) ||
        asked < PREFIX_LENGTH_RANGE.min ||
        asked > PREFIX_LENGTH_RANGE.max
      ) {
        return fail(
          c,
          422,
          "invalid_prefix_length",
          `prefix_length is a whole number from ${PREFIX_LENGTH_RANGE.min} to ${PREFIX_LENGTH_RANGE.max}`,
          { field: "prefix_length" },
        );
      }
      prefixLength = asked;
    }

    // Judged before anything is made, so a refusal leaves nothing behind. A
    // wave that is just being made has no devices and no services, so a tag or
    // a service that is not there yet is a warning, never a reason to refuse.
    let policy: AclPolicy | undefined;
    let warnings: string[] = [];
    if (body.policy !== undefined && body.policy !== null) {
      const check = checkPolicy(body.policy, { nodes: [], services: [] });
      if (!check.policy) {
        return fail(c, 422, "invalid_policy", "the policy is not valid", {
          field: "policy",
          errors: check.errors,
        });
      }
      policy = check.policy;
      warnings = check.warnings;
    }

    const result = await provisionServerWave(
      db,
      {
        externalId,
        name,
        dnsSuffix,
        ownerEmail,
        ...(prefixLength !== undefined ? { prefixLength } : {}),
        ...(policy ? { policy } : {}),
      },
      { container: config.ipv4Container, capacityReserve: config.capacityReserve, baseUrl: config.baseUrl },
    );
    switch (result.kind) {
      case "conflict":
        return fail(
          c,
          409,
          "external_id_conflict",
          "this external_id belongs to a wave made with other data",
          {
            fields: result.fields.map((field) =>
              field === "dnsSuffix"
                ? "dns_suffix"
                : field === "ownerEmail"
                  ? "owner_email"
                  : field === "prefixLength"
                    ? "prefix_length"
                    : field,
            ),
          },
        );
      case "suffix-taken":
        return fail(c, 409, "dns_suffix_taken", "another wave already uses this dns_suffix", {
          field: "dns_suffix",
        });
      case "deleting":
        return deleting(c, result.view);
      case "block-larger-than-container":
        // The operator's request cannot be met by this server, however empty it is.
        return fail(
          c,
          422,
          "prefix_length_exceeds_container",
          `a /${prefixLength ?? IPV4_PREFIX_LENGTH} block is larger than this server's address container; ask for a longer prefix_length`,
          { field: "prefix_length" },
        );
      case "container-full":
      case "capacity-reserve":
        // Loud: a wave was asked for and this server has no address block for it.
        console.error(
          `server api: NO CAPACITY (${result.kind}): ${externalId} got no wave: ${result.message}`,
        );
        return fail(
          c,
          409,
          result.kind === "container-full" ? "container_full" : "capacity_reserve",
          "this server has no address block left for another wave",
        );
      case "existing":
        return c.json(present(result.view), 200);
      case "created":
        await audit(db, result.view.waveId, actorOf(token), {
          action: "server.wave.create",
          target: externalId,
          detail: {
            externalId,
            name,
            dnsSuffix,
            prefixLength: result.view.prefixLength,
            owner: ownerEmail,
            ownerStatus: result.view.owner.status,
          },
        });
        if (policy) {
          // The whole document, as `acl.set` of the wave's own editor writes it.
          await audit(db, result.view.waveId, actorOf(token), {
            action: "acl.set",
            target: "version 1",
            detail: { policy, via: "server.wave.create" },
          });
        }
        return c.json(policy ? { ...present(result.view), warnings } : present(result.view), 201);
    }
  });

  app.get("/api/v1/server/waves/by-external-id/:externalId", async (c) => {
    const refusal = lacksScope(c, "waves:read");
    if (refusal) return refusal;
    const view = await serverWaveByExternalId(db, c.req.param("externalId") ?? "");
    if (!view) return fail(c, 404, "wave_not_found", "this operator API has no wave with this external_id");
    return c.json(present(view));
  });

  app.get("/api/v1/server/waves/:wave", async (c) => {
    const refusal = lacksScope(c, "waves:read");
    if (refusal) return refusal;
    const view = await waveOf(c);
    return view instanceof Response ? view : c.json(present(view));
  });

  // --- connector keys --------------------------------------------------------
  app.post("/api/v1/server/waves/:wave/connector-keys", async (c) => {
    const refusal = lacksScope(c, "connector-keys:write");
    if (refusal) return refusal;
    const token = c.get("token");
    const view = await waveOf(c);
    if (view instanceof Response) return view;
    if (view.state === "deleting") return deleting(c, view);
    const body = await jsonBody(c, false);
    if (body instanceof Response) return body;

    const tag = body.tag === undefined ? DEFAULT_CONNECTOR_TAG : body.tag;
    if (typeof tag !== "string" || !TAG_PATTERN.test(tag)) {
      return fail(c, 422, "invalid_tag", "not a tag (tags look like tag:connector)", { field: "tag" });
    }
    const days = body.days === undefined ? KEY_DEFAULT_DAYS : body.days;
    if (typeof days !== "number" || !Number.isInteger(days) || days < 1 || days > MAX_TOKEN_TTL_DAYS) {
      return fail(c, 400, "invalid_days", `days is a whole number from 1 to ${MAX_TOKEN_TTL_DAYS}`, {
        max: MAX_TOKEN_TTL_DAYS,
      });
    }
    let label = serverActorLabel(token.name);
    if (body.label !== undefined) {
      if (typeof body.label !== "string" || body.label.trim() === "" || body.label.length > 100) {
        return fail(c, 400, "invalid_label", "label is 1 to 100 characters", { field: "label" });
      }
      label = body.label.trim();
    }

    // The devices become somebody's: the owner's, as with `wave-admin auth-key`.
    const [wave] = await db
      .select({ owner: waves.ownerUserId })
      .from(waves)
      .where(eq(waves.id, view.waveId))
      .limit(1);
    if (!wave) return fail(c, 404, "wave_not_found", "this operator API has no such wave");
    const key = await createAuthKey(db, {
      waveId: view.waveId,
      userId: wave.owner,
      label,
      reusable: true,
      days,
      tags: [tag],
      issuedBy: serverActorLabel(token.name),
    });
    await audit(db, view.waveId, actorOf(token), {
      action: "server.connector-key.create",
      target: view.externalId,
      detail: { authKey: key.id, tag, expiresAt: key.expiresAt.toISOString() },
    });
    // The plaintext exists only in this answer; the database keeps its hash.
    return c.json(
      {
        id: key.id,
        authKey: key.token,
        tag,
        reusable: true,
        expiresAt: key.expiresAt.toISOString(),
        waveId: view.waveId,
      },
      201,
      { "cache-control": "no-store" },
    );
  });

  // --- device keys -----------------------------------------------------------
  // A single-use key for the first device of a customer (ticket #243): the
  // provisioner has just made the wave, and the device joins by magic link with
  // no browser login. `members/{email}/auth-keys` cannot do that (it refuses
  // owners, admins and unconfirmed accounts) and a connector key is reusable
  // and lives for days. The device becomes the owner's, so without a tag the
  // policy would hand it the owner's role: the tag is mandatory, and the token
  // says which ones it may give (`wave-admin server-token --tags`).
  app.post("/api/v1/server/waves/:wave/device-keys", async (c) => {
    const refusal = lacksScope(c, "device-keys:write");
    if (refusal) return refusal;
    const token = c.get("token");
    const view = await waveOf(c);
    if (view instanceof Response) return view;
    if (view.state === "deleting") return deleting(c, view);
    const body = await jsonBody(c, false);
    if (body instanceof Response) return body;

    // Always single-use; a reusable key is a standing way in (connector keys).
    if (body.reusable !== undefined) {
      return fail(c, 400, "reusable_not_allowed", "device keys are always single-use");
    }

    if (body.tag === undefined) {
      return fail(c, 400, "invalid_request", "tag is required", { field: "tag" });
    }
    if (typeof body.tag !== "string" || !TAG_PATTERN.test(body.tag)) {
      return fail(c, 422, "invalid_tag", "not a tag (tags look like tag:kiosk)", { field: "tag" });
    }
    const tag = body.tag;

    let minutes = DEVICE_KEY_DEFAULT_MINUTES;
    if (body.minutes !== undefined) {
      const given = body.minutes;
      if (
        typeof given !== "number" ||
        !Number.isInteger(given) ||
        given < 1 ||
        given > DEVICE_KEY_MAX_MINUTES
      ) {
        return fail(
          c,
          400,
          "invalid_minutes",
          `minutes is a whole number from 1 to ${DEVICE_KEY_MAX_MINUTES}`,
          { max: DEVICE_KEY_MAX_MINUTES },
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
          { field: "hostname" },
        );
      }
      hostname = given;
    }

    // Last, so that a request that is wrong anyway says so first. A token
    // without `--tags` may give no tag at all.
    if (!token.tags.includes(tag)) {
      return fail(c, 403, "tag_not_allowed", `this token may not give devices the tag ${tag}`, {
        tag,
        allowed: token.tags,
      });
    }

    const [wave] = await db
      .select({ owner: waves.ownerUserId })
      .from(waves)
      .where(eq(waves.id, view.waveId))
      .limit(1);
    if (!wave) return fail(c, 404, "wave_not_found", "this operator API has no such wave");
    // The owner's account, confirmed or not: the magic link is the proof.
    const key = await createAuthKey(db, {
      waveId: view.waveId,
      userId: wave.owner,
      label: serverActorLabel(token.name),
      reusable: false,
      minutes,
      hostname,
      tags: [tag],
      issuedBy: serverActorLabel(token.name),
    });
    await audit(db, view.waveId, actorOf(token), {
      action: "server.device-key.create",
      target: view.externalId,
      detail: {
        authKey: key.id,
        tag,
        expiresAt: key.expiresAt.toISOString(),
        ...(hostname ? { hostname } : {}),
      },
    });
    // The plaintext exists only in this answer; the database keeps its hash.
    return c.json(
      {
        id: key.id,
        authKey: key.token,
        tag,
        reusable: false,
        ...(hostname ? { hostname } : {}),
        expiresAt: key.expiresAt.toISOString(),
        waveId: view.waveId,
      },
      201,
      { "cache-control": "no-store" },
    );
  });

  // --- service tokens --------------------------------------------------------
  app.post("/api/v1/server/waves/:wave/service-tokens", async (c) => {
    const refusal = lacksScope(c, "service-tokens:write");
    if (refusal) return refusal;
    const token = c.get("token");
    const view = await waveOf(c);
    if (view instanceof Response) return view;
    if (view.state === "deleting") return deleting(c, view);
    const body = await jsonBody(c, true);
    if (body instanceof Response) return body;

    const name = text(body, "name");
    if (!name) return fail(c, 400, "invalid_request", "name is required", { field: "name" });
    const rawScopes = body.scopes;
    if (!Array.isArray(rawScopes) || !rawScopes.every((scope) => typeof scope === "string")) {
      return fail(c, 400, "invalid_scopes", "scopes is a list of scope names", {
        scopes: SERVICE_TOKEN_SCOPES,
      });
    }
    const scopes = normaliseScopes(rawScopes as string[]);
    if (!scopes) {
      return fail(c, 422, "invalid_scopes", `scopes are among ${SERVICE_TOKEN_SCOPES.join(", ")}`, {
        scopes: SERVICE_TOKEN_SCOPES,
      });
    }
    const tags = body.tags ?? [];
    if (!Array.isArray(tags) || !tags.every((tag) => typeof tag === "string")) {
      return fail(c, 400, "invalid_tags", "tags is a list of tags like tag:kiosk");
    }
    const days = body.days === undefined ? undefined : body.days;
    if (days !== undefined && typeof days !== "number") {
      return fail(c, 400, "invalid_days", `days is a whole number from 1 to ${MAX_TOKEN_TTL_DAYS}`, {
        max: MAX_TOKEN_TTL_DAYS,
      });
    }

    let created: Awaited<ReturnType<typeof createServiceToken>>;
    try {
      // Attributed to the operator API, like a token made on the shell is to
      // the shell: no account behind it, and an invitation made through it is
      // written under the wave's owner.
      created = await createServiceToken(db, {
        waveId: view.waveId,
        name,
        scopes,
        days,
        tags: tags as string[],
        createdBy: { userId: null, label: serverActorLabel(token.name) },
      });
    } catch (error) {
      if (error instanceof ServiceTokenInputError) {
        switch (error.reason) {
          case "name":
            return fail(c, 422, "invalid_name", "a token name is lowercase letters, digits, . _ -", {
              field: "name",
            });
          case "name-taken":
            return fail(c, 409, "name_taken", "a live service token of this wave already has this name", {
              field: "name",
            });
          case "days":
            return fail(c, 400, "invalid_days", `days is a whole number from 1 to ${MAX_TOKEN_TTL_DAYS}`, {
              max: MAX_TOKEN_TTL_DAYS,
            });
          case "tags":
            return fail(
              c,
              422,
              "invalid_tags",
              "tags are tags like tag:kiosk, and need the scope auth-keys:write",
              {
                field: "tags",
              },
            );
          default:
            return fail(c, 422, "invalid_scopes", `scopes are among ${SERVICE_TOKEN_SCOPES.join(", ")}`);
        }
      }
      throw error;
    }
    await audit(db, view.waveId, actorOf(token), {
      action: "server.service-token.create",
      target: created.name,
      detail: {
        id: created.id,
        scopes: created.scopes,
        tags: created.tags,
        expiresAt: created.expiresAt.toISOString(),
      },
    });
    return c.json(
      {
        id: created.id,
        name: created.name,
        token: created.token,
        scopes: created.scopes,
        tags: created.tags,
        expiresAt: created.expiresAt.toISOString(),
        waveId: view.waveId,
      },
      201,
      { "cache-control": "no-store" },
    );
  });

  // --- state and deletion ----------------------------------------------------
  app.put("/api/v1/server/waves/:wave/state", async (c) => {
    const refusal = lacksScope(c, "waves:write");
    if (refusal) return refusal;
    const token = c.get("token");
    const view = await waveOf(c);
    if (view instanceof Response) return view;
    const body = await jsonBody(c, true);
    if (body instanceof Response) return body;
    const state = body.state;
    if (state !== "active" && state !== "suspended") {
      return fail(c, 422, "invalid_state", "state is active or suspended", { field: "state" });
    }

    const change = await setServerWaveState(db, view.waveId, state);
    if (change.kind === "unknown")
      return fail(c, 404, "wave_not_found", "this operator API has no such wave");
    if (change.kind === "deleting") return deleting(c, change.view);
    if (change.kind === "changed") {
      await audit(db, view.waveId, actorOf(token), {
        action: state === "suspended" ? "server.wave.suspend" : "server.wave.resume",
        target: view.externalId,
        detail: { state },
      });
      // Pushed, not left to the heartbeat: the mesh starts or stops for every device.
      await hub?.broadcast(view.waveId);
    }
    return c.json({ result: change.kind, ...present(change.view) });
  });

  app.delete("/api/v1/server/waves/:wave", async (c) => {
    const refusal = lacksScope(c, "waves:write");
    if (refusal) return refusal;
    const token = c.get("token");
    const view = await waveOf(c);
    if (view instanceof Response) return view;

    const outcome = await deleteServerWave(db, view.waveId, retentionDays);
    if (outcome.kind === "unknown")
      return fail(c, 404, "wave_not_found", "this operator API has no such wave");
    if (outcome.kind === "deleting") {
      await audit(db, view.waveId, actorOf(token), {
        action: "server.wave.delete",
        target: view.externalId,
        detail: { deleteAfter: outcome.view.deleteAfter?.toISOString() ?? null },
      });
      if (outcome.meshChanged) await hub?.broadcast(view.waveId);
    }
    return c.json({ result: outcome.kind, ...present(outcome.view) });
  });

  app.all("/api/v1/server/*", (c) => fail(c, 404, "not_found", "no such endpoint"));

  return app;
}
