import { and, asc, desc, eq, isNull, or } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { serverTokens } from "../db/schema.ts";
import { newId } from "../ids.ts";
import { hashKey } from "./auth-keys.ts";
import {
  DEFAULT_TOKEN_TTL_DAYS,
  MAX_TOKEN_TTL_DAYS,
  normaliseTags,
  TOKEN_NAME_PATTERN,
} from "./service-tokens.ts";

/**
 * Tokens of the operator API (ticket #201): `/api/v1/server/…`.
 *
 * The same kind of secret as a service token and handled the same way -- 32
 * random bytes, shown once, only the SHA-256 stored, never unlimited -- but
 * bound to no wave. It opens the waves the API itself made, within its
 * scopes, and nothing of the per-wave management API (`/api/v1/waves/…`):
 * the two kinds are different tables and each block of routes looks in its
 * own, so a token of one kind is simply "unknown" to the other.
 */

/**
 * What a token may do. Unlike the wave API, reading is a scope too: a token
 * that is not tied to a wave should not see every wave by default.
 */
export const SERVER_TOKEN_SCOPES = [
  "waves:read",
  "waves:write",
  "connector-keys:write",
  "device-keys:write",
  "service-tokens:write",
] as const;
export type ServerTokenScope = (typeof SERVER_TOKEN_SCOPES)[number];

export const isServerScope = (value: string): value is ServerTokenScope =>
  (SERVER_TOKEN_SCOPES as readonly string[]).includes(value);

export { DEFAULT_TOKEN_TTL_DAYS, MAX_TOKEN_TTL_DAYS };

export type ServerTokenInputReason = "name" | "scopes" | "days" | "name-taken" | "tags";

export class ServerTokenInputError extends Error {
  constructor(public readonly reason: ServerTokenInputReason) {
    super(`invalid server token: ${reason}`);
  }
}

/** Drops duplicates and puts the scopes in a fixed order; null when empty or one is unknown. */
export function normaliseServerScopes(scopes: readonly string[]): ServerTokenScope[] | null {
  const unique = [...new Set(scopes.map((scope) => scope.trim()).filter((scope) => scope !== ""))];
  if (unique.length === 0 || !unique.every(isServerScope)) return null;
  return SERVER_TOKEN_SCOPES.filter((scope) => unique.includes(scope));
}

export interface CreatedServerToken {
  id: string;
  name: string;
  scopes: ServerTokenScope[];
  /** The tags a device key issued with it may give. */
  tags: string[];
  /** The only time this exists in the clear. */
  token: string;
  expiresAt: Date;
}

export async function createServerToken(
  db: Database,
  input: {
    name: string;
    scopes: readonly string[];
    tags?: readonly string[];
    days?: number;
    createdBy: string;
  },
): Promise<CreatedServerToken> {
  const name = input.name.trim().toLowerCase();
  if (!TOKEN_NAME_PATTERN.test(name)) throw new ServerTokenInputError("name");
  const scopes = normaliseServerScopes(input.scopes);
  if (!scopes) throw new ServerTokenInputError("scopes");
  // Tags only make sense for the scope that hands them out, as with service tokens.
  const tags = normaliseTags(input.tags ?? []);
  if (!tags || (tags.length > 0 && !scopes.includes("device-keys:write"))) {
    throw new ServerTokenInputError("tags");
  }
  const days = input.days ?? DEFAULT_TOKEN_TTL_DAYS;
  if (!Number.isFinite(days) || days < 1 || days > MAX_TOKEN_TTL_DAYS) {
    throw new ServerTokenInputError("days");
  }

  // Its own prefix: a token in a log is recognisable, and a server token is
  // not mistaken for a service token (which opens other doors).
  const token = `waveserver-${Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url")}`;
  const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  const id = newId("sv");
  try {
    await db.insert(serverTokens).values({
      id,
      name,
      tokenHash: hashKey(token),
      scopes,
      tags,
      createdBy: input.createdBy,
      expiresAt,
    });
  } catch (error) {
    if (isNameConflict(error)) throw new ServerTokenInputError("name-taken");
    throw error;
  }
  return { id, name, scopes, tags, token, expiresAt };
}

/** Whether an insert failed on the unique name; the driver's error is wrapped, so the chain is read. */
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
      (constraint ?? constraint_name ?? message ?? "").includes("server_tokens_name_idx")
    ) {
      return true;
    }
    e = e.cause as typeof e;
  }
  return false;
}

export interface ServerTokenRow {
  id: string;
  name: string;
  scopes: ServerTokenScope[];
  tags: string[];
  createdBy: string;
  createdAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
  lastUsedAt: Date | null;
}

export type ServerTokenState = "revoked" | "expired" | "usable";

export const serverTokenState = (row: Pick<ServerTokenRow, "revokedAt" | "expiresAt">): ServerTokenState =>
  row.revokedAt ? "revoked" : row.expiresAt.getTime() < Date.now() ? "expired" : "usable";

export async function listServerTokens(db: Database): Promise<ServerTokenRow[]> {
  const rows = await db
    .select({
      id: serverTokens.id,
      name: serverTokens.name,
      scopes: serverTokens.scopes,
      tags: serverTokens.tags,
      createdBy: serverTokens.createdBy,
      createdAt: serverTokens.createdAt,
      expiresAt: serverTokens.expiresAt,
      revokedAt: serverTokens.revokedAt,
      lastUsedAt: serverTokens.lastUsedAt,
    })
    .from(serverTokens)
    .orderBy(desc(serverTokens.createdAt), asc(serverTokens.name));
  return rows.map((row) => ({ ...row, scopes: row.scopes as ServerTokenScope[] }));
}

/** Withdraws a token by id or name (a revoked name is free again); null when nothing live matched. */
export async function revokeServerToken(
  db: Database,
  selector: string,
): Promise<{ id: string; name: string } | null> {
  const revoked = await db
    .update(serverTokens)
    .set({ revokedAt: new Date() })
    .where(
      and(
        or(eq(serverTokens.id, selector), eq(serverTokens.name, selector.toLowerCase())),
        isNull(serverTokens.revokedAt),
      ),
    )
    .returning({ id: serverTokens.id, name: serverTokens.name });
  return revoked[0] ?? null;
}

export interface AuthenticatedServerToken {
  id: string;
  name: string;
  scopes: ServerTokenScope[];
  /** The tags it may give a device through `device-keys`; empty means none. */
  tags: string[];
}

export type ServerTokenRefusal = "unknown" | "revoked" | "expired";

/** `last_used_at` is written at most this often per token: a hint, not a log. */
const TOUCH_EVERY_MS = 60 * 1000;

/** Whose token this is, or why it is not good. Only the hash is looked up. */
export async function authenticateServerToken(
  db: Database,
  token: string,
): Promise<AuthenticatedServerToken | ServerTokenRefusal> {
  if (!token) return "unknown";
  const [row] = await db
    .select()
    .from(serverTokens)
    .where(eq(serverTokens.tokenHash, hashKey(token)))
    .limit(1);
  if (!row) return "unknown";
  if (row.revokedAt) return "revoked";
  if (row.expiresAt.getTime() < Date.now()) return "expired";
  if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > TOUCH_EVERY_MS) {
    await db.update(serverTokens).set({ lastUsedAt: new Date() }).where(eq(serverTokens.id, row.id));
  }
  return { id: row.id, name: row.name, scopes: row.scopes as ServerTokenScope[], tags: row.tags };
}
