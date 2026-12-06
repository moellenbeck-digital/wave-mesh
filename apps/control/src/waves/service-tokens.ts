import { TAG_PATTERN } from "@wave/proto";
import { and, asc, desc, eq, isNull, or } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { waveMembers, waveServiceTokens } from "../db/schema.ts";
import { newId } from "../ids.ts";
import { hashKey } from "./auth-keys.ts";

/**
 * Tokens for the management API of one wave (ticket #191).
 *
 * The same kind of secret as a pre-auth key (`auth-keys.ts`) and treated the
 * same: 32 random bytes, shown once, stored only as a SHA-256, never
 * unlimited. What differs is what it opens: not a device's way in, but the
 * `/api/v1/waves/{wave}/…` endpoints, within the scopes it was given.
 */

/**
 * What a token may change. Reading is not a scope: every valid token of the
 * wave may read. `auth-keys:write` issues single-use pre-auth keys for members
 * (`POST /members/{email}/auth-keys`, ticket #182).
 */
export const SERVICE_TOKEN_SCOPES = ["members:write", "acl-groups:write", "auth-keys:write"] as const;
export type ServiceTokenScope = (typeof SERVICE_TOKEN_SCOPES)[number];

export const isScope = (value: string): value is ServiceTokenScope =>
  (SERVICE_TOKEN_SCOPES as readonly string[]).includes(value);

/** Long enough to be a habit to renew, short enough that a forgotten token goes stale. */
export const DEFAULT_TOKEN_TTL_DAYS = 90;
export const MAX_TOKEN_TTL_DAYS = 365;

/** Becomes `token:<name>` in the audit log, so it has to be readable there. */
export const TOKEN_NAME_PATTERN = /^[a-z0-9][a-z0-9._-]{0,62}$/;

/** What a created token is attributed to: an account, or the shell (no account). */
export interface TokenCreator {
  userId: string | null;
  label: string;
}

export interface CreatedServiceToken {
  id: string;
  name: string;
  scopes: ServiceTokenScope[];
  /** Tags pre-auth keys issued through it may carry. */
  tags: string[];
  /** The only time this exists in the clear. */
  token: string;
  expiresAt: Date;
}

export type TokenInputError = "name" | "scopes" | "days" | "name-taken" | "tags";

export class ServiceTokenInputError extends Error {
  constructor(public readonly reason: TokenInputError) {
    super(`invalid service token: ${reason}`);
  }
}

/** Drops duplicates and puts the scopes in a fixed order, so equal sets read equal. */
export function normaliseScopes(scopes: readonly string[]): ServiceTokenScope[] | null {
  const unique = [...new Set(scopes.map((scope) => scope.trim()).filter((scope) => scope !== ""))];
  if (unique.length === 0 || !unique.every(isScope)) return null;
  return SERVICE_TOKEN_SCOPES.filter((scope) => unique.includes(scope));
}

/** Tags as `tag:<name>`, without duplicates and sorted; null when one is not a tag. */
export function normaliseTags(tags: readonly string[]): string[] | null {
  const unique = [...new Set(tags.map((tag) => tag.trim()).filter((tag) => tag !== ""))];
  if (!unique.every((tag) => TAG_PATTERN.test(tag))) return null;
  return unique.sort();
}

export async function createServiceToken(
  db: Database,
  input: {
    waveId: string;
    name: string;
    scopes: readonly string[];
    days?: number;
    /** Tags a pre-auth key issued through the token may carry; only with `auth-keys:write`. */
    tags?: readonly string[];
    createdBy: TokenCreator;
  },
): Promise<CreatedServiceToken> {
  const name = input.name.trim().toLowerCase();
  if (!TOKEN_NAME_PATTERN.test(name)) throw new ServiceTokenInputError("name");
  const scopes = normaliseScopes(input.scopes);
  if (!scopes) throw new ServiceTokenInputError("scopes");
  const days = input.days ?? DEFAULT_TOKEN_TTL_DAYS;
  if (!Number.isFinite(days) || days < 1 || days > MAX_TOKEN_TTL_DAYS) {
    throw new ServiceTokenInputError("days");
  }
  const tags = normaliseTags(input.tags ?? []);
  // Tags mean something only for the keys the token issues.
  if (!tags || (tags.length > 0 && !scopes.includes("auth-keys:write"))) {
    throw new ServiceTokenInputError("tags");
  }

  // Prefixed so that a token found in a log or a manifest is recognisable as
  // one -- and so a scanner looking for leaked secrets has something to match.
  const token = `wavetoken-${Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url")}`;
  const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  const id = newId("st");

  try {
    await db.insert(waveServiceTokens).values({
      id,
      waveId: input.waveId,
      name,
      tokenHash: hashKey(token),
      scopes,
      tags,
      createdByUserId: input.createdBy.userId,
      createdBy: input.createdBy.label,
      expiresAt,
    });
  } catch (error) {
    // The name is unique among the wave's live tokens: the audit log names the
    // actor by it, and two live tokens of one name could not be told apart.
    if (isNameConflict(error)) throw new ServiceTokenInputError("name-taken");
    throw error;
  }
  return { id, name, scopes, tags, token, expiresAt };
}

/**
 * Whether an insert failed on the unique name. The driver's error arrives
 * wrapped (drizzle puts it in `cause`), and the two drivers name the violated
 * constraint differently, so the whole chain is read.
 */
function isNameConflict(error: unknown): boolean {
  for (let e = error as { cause?: unknown } | undefined, depth = 0; e && depth < 5; depth++) {
    const { code, constraint, constraint_name, message } = e as {
      code?: string;
      constraint?: string;
      constraint_name?: string;
      message?: string;
    };
    if (
      code === "23505" &&
      (constraint ?? constraint_name ?? message ?? "").includes("wave_service_tokens_name_idx")
    ) {
      return true;
    }
    e = e.cause as typeof e;
  }
  return false;
}

export interface ServiceTokenRow {
  id: string;
  name: string;
  scopes: ServiceTokenScope[];
  tags: string[];
  createdBy: string;
  createdAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
  lastUsedAt: Date | null;
}

export type ServiceTokenState = "revoked" | "expired" | "usable";

export const stateOf = (row: Pick<ServiceTokenRow, "revokedAt" | "expiresAt">): ServiceTokenState =>
  row.revokedAt ? "revoked" : row.expiresAt.getTime() < Date.now() ? "expired" : "usable";

export async function listServiceTokens(db: Database, waveId: string): Promise<ServiceTokenRow[]> {
  const rows = await db
    .select({
      id: waveServiceTokens.id,
      name: waveServiceTokens.name,
      scopes: waveServiceTokens.scopes,
      tags: waveServiceTokens.tags,
      createdBy: waveServiceTokens.createdBy,
      createdAt: waveServiceTokens.createdAt,
      expiresAt: waveServiceTokens.expiresAt,
      revokedAt: waveServiceTokens.revokedAt,
      lastUsedAt: waveServiceTokens.lastUsedAt,
    })
    .from(waveServiceTokens)
    .where(eq(waveServiceTokens.waveId, waveId))
    .orderBy(desc(waveServiceTokens.createdAt), asc(waveServiceTokens.name));
  return rows.map((row) => ({ ...row, scopes: row.scopes as ServiceTokenScope[] }));
}

/**
 * Withdraws a token, by id or by name (a revoked name is free again). Returns
 * the token as it was, or null when nothing live matched -- the caller makes an
 * audit entry only for a real revocation.
 */
export async function revokeServiceToken(
  db: Database,
  waveId: string,
  selector: string,
): Promise<{ id: string; name: string } | null> {
  const revoked = await db
    .update(waveServiceTokens)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(waveServiceTokens.waveId, waveId),
        or(eq(waveServiceTokens.id, selector), eq(waveServiceTokens.name, selector.toLowerCase())),
        isNull(waveServiceTokens.revokedAt),
      ),
    )
    .returning({ id: waveServiceTokens.id, name: waveServiceTokens.name });
  return revoked[0] ?? null;
}

/**
 * Withdraws the live tokens an account made -- in one wave, or in all of them.
 * Called when the account stops managing the wave (removed, made a member,
 * deleted, merged away), so the list shows the token as revoked and a later
 * promotion does not bring it back. Returns the tokens it withdrew.
 */
export async function revokeTokensCreatedBy(
  db: Database,
  userId: string,
  waveId?: string,
): Promise<{ id: string; waveId: string; name: string }[]> {
  return db
    .update(waveServiceTokens)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(waveServiceTokens.createdByUserId, userId),
        isNull(waveServiceTokens.revokedAt),
        ...(waveId ? [eq(waveServiceTokens.waveId, waveId)] : []),
      ),
    )
    .returning({ id: waveServiceTokens.id, waveId: waveServiceTokens.waveId, name: waveServiceTokens.name });
}

export interface AuthenticatedToken {
  id: string;
  waveId: string;
  name: string;
  scopes: ServiceTokenScope[];
  /** Tags the keys it issues may carry. */
  tags: string[];
  createdByUserId: string | null;
}

export type TokenRefusal = "unknown" | "revoked" | "expired" | "creator-gone";

/**
 * The audit labels of a token with no account behind it: one made on the
 * server's shell (`shellActor()`) and one the operator API issued
 * (`server-token:<name>`, ticket #201). Both answer to the operator.
 */
const OPERATOR_LABELS = ["shell:", "server-token:"];

/** `last_used_at` is written at most this often per token: it is a hint, not a log. */
const TOUCH_EVERY_MS = 60 * 1000;

/**
 * Whose token this is, or why it is not good. Only the hash is looked up.
 * The wave is not checked here: the caller compares it with the one in the
 * URL, because "right token, wrong wave" is its own answer.
 */
export async function authenticateServiceToken(
  db: Database,
  token: string,
): Promise<AuthenticatedToken | TokenRefusal> {
  if (!token) return "unknown";
  const rows = await db
    .select()
    .from(waveServiceTokens)
    .where(eq(waveServiceTokens.tokenHash, hashKey(token)))
    .limit(1);
  const row = rows[0];
  if (!row) return "unknown";
  if (row.revokedAt) return "revoked";
  if (row.expiresAt.getTime() < Date.now()) return "expired";
  // A token acts with its creator's say over the wave: someone who has left
  // it, been made a plain member, or deleted their account has none left, and
  // neither has their token. Revoking on those paths (`revokeTokensCreatedBy`)
  // is the normal way; this is the check that does not depend on every path
  // remembering. A token made on the shell has no account and answers to the
  // operator. One whose account is gone (the column is set null) is told apart
  // from it by the label.
  if (row.createdByUserId) {
    const [creator] = await db
      .select({ role: waveMembers.role })
      .from(waveMembers)
      .where(and(eq(waveMembers.waveId, row.waveId), eq(waveMembers.userId, row.createdByUserId)))
      .limit(1);
    if (creator?.role !== "owner" && creator?.role !== "admin") return "creator-gone";
  } else if (!OPERATOR_LABELS.some((label) => row.createdBy.startsWith(label))) {
    return "creator-gone";
  }

  if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > TOUCH_EVERY_MS) {
    await db
      .update(waveServiceTokens)
      .set({ lastUsedAt: new Date() })
      .where(eq(waveServiceTokens.id, row.id));
  }
  return {
    id: row.id,
    waveId: row.waveId,
    name: row.name,
    scopes: row.scopes as ServiceTokenScope[],
    tags: row.tags,
    createdByUserId: row.createdByUserId,
  };
}

/**
 * The account an invitation made through a token is attributed to: whoever
 * created the token, and for a token made on the shell the owner of the wave.
 * Null only for a wave without an owner, which cannot invite anybody.
 */
export async function inviterFor(
  db: Database,
  waveId: string,
  token: Pick<AuthenticatedToken, "createdByUserId">,
): Promise<string | null> {
  if (token.createdByUserId) {
    const [stillThere] = await db
      .select({ userId: waveMembers.userId })
      .from(waveMembers)
      .where(and(eq(waveMembers.waveId, waveId), eq(waveMembers.userId, token.createdByUserId)))
      .limit(1);
    // A creator who has left the wave is no longer somebody to invite on its
    // behalf; the owner is who is left to answer for it.
    if (stillThere) return stillThere.userId;
  }
  const [owner] = await db
    .select({ userId: waveMembers.userId })
    .from(waveMembers)
    .where(and(eq(waveMembers.waveId, waveId), eq(waveMembers.role, "owner")))
    .limit(1);
  return owner?.userId ?? null;
}

/** A fixed window per token: simple, in memory, and enough for one replica. */
export class TokenRateLimit {
  private readonly windows = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly limit = 120,
    private readonly windowMs = 60 * 1000,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** Counts one call; null if allowed, else the seconds until the window ends. */
  hit(tokenId: string): number | null {
    const now = this.now();
    const entry = this.windows.get(tokenId);
    if (!entry || entry.resetAt <= now) {
      this.windows.set(tokenId, { count: 1, resetAt: now + this.windowMs });
      // Keeps the map from growing with every token ever seen.
      if (this.windows.size > 10_000) {
        for (const [key, value] of this.windows) if (value.resetAt <= now) this.windows.delete(key);
      }
      return null;
    }
    entry.count++;
    if (entry.count <= this.limit) return null;
    return Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
  }
}
