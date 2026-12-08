import { createHash } from "node:crypto";
import { asc, eq, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { identities, users } from "../db/schema.ts";
import { newId } from "../ids.ts";

/**
 * Local accounts: an email address and a password, for deployments that do not
 * want to depend on an external identity provider.
 *
 * Passwords are hashed with Argon2id. An account is created by the operator
 * with `bun src/admin.ts set-password`, by a setup or invitation link, or --
 * only where `/signup` is on and the server can send mail (ticket #150) -- by
 * the confirmation link of a registration (auth/signup-password.ts). Never
 * before the address was confirmed: a publicly reachable server must not be a
 * place where anyone can make themselves a user.
 */

const normalizeEmail = (email: string): string => email.trim().toLowerCase();

export const hashPassword = (password: string): Promise<string> =>
  Bun.password.hash(password, { algorithm: "argon2id" });

/**
 * A real hash of a random secret, verified against when no account exists, so
 * that answering costs the same either way and cannot be used to find out
 * which addresses are registered.
 */
let decoyHash: Promise<string> | undefined;
const decoy = (): Promise<string> => {
  decoyHash ??= hashPassword(crypto.randomUUID());
  return decoyHash;
};

export async function verifyLogin(
  db: Database,
  email: string,
  password: string,
): Promise<{ userId: string } | null> {
  // The account with a password first: an address can belong to more than
  // one row (a provider login that was never linked), and picking one that
  // has none would refuse the right password.
  const rows = await db
    .select()
    .from(users)
    .where(eq(users.email, normalizeEmail(email)))
    .orderBy(sql`${users.passwordHash} is null`, asc(users.createdAt))
    .limit(1);
  const user = rows[0];

  const ok = await Bun.password.verify(password, user?.passwordHash ?? (await decoy())).catch(() => false);
  if (!ok || !user?.passwordHash) return null;
  return { userId: user.id };
}

/**
 * Whether this password is the one of this very account. `verifyLogin` finds
 * the account by address, which is the question a sign-in asks; the guided
 * account link already knows which account it means and must not be
 * answered by another one that shares the address.
 */
export async function verifyPasswordOf(db: Database, userId: string, password: string): Promise<boolean> {
  const rows = await db.select({ hash: users.passwordHash }).from(users).where(eq(users.id, userId)).limit(1);
  const hash = rows[0]?.hash;
  const ok = await Bun.password.verify(password, hash ?? (await decoy())).catch(() => false);
  return ok && Boolean(hash);
}

/**
 * Creates the account if needed and sets its password.
 *
 * `verified` says whether whoever calls this has reason to believe the address
 * belongs to the person setting the password. The operator at the shell does
 * (the default); a link that was shown to somebody else does not, and an
 * account made on its word must not be one a later provider login for the
 * same address is quietly attached to (auth/identity.ts).
 */
export async function setPassword(
  db: Database,
  email: string,
  password: string,
  options: { verified?: boolean } = {},
): Promise<{ userId: string; created: boolean }> {
  const normalized = normalizeEmail(email);
  const hash = await hashPassword(password);

  const existing = await db.select().from(users).where(eq(users.email, normalized)).limit(1);
  const found = existing[0];
  if (found) {
    await db.update(users).set({ passwordHash: hash }).where(eq(users.id, found.id));
    return { userId: found.id, created: false };
  }

  const userId = newId("u");
  await db.insert(users).values({
    id: userId,
    email: normalized,
    // The operator vouches for the address by creating the account, which is
    // what lets a later provider login attach to the same user.
    emailVerified: options.verified ?? true,
    passwordHash: hash,
  });
  await db.insert(identities).values({
    id: newId("i"),
    userId,
    provider: "password",
    subject: normalized,
    email: normalized,
  });
  return { userId, created: true };
}

/**
 * Throttles guessing. Counts per address and per source, in this process only:
 * a multi-instance deployment needs a shared store, as does surviving a restart.
 */
/** RFC 5321 allows an address 254 characters; a source is an IP address. */
const MAX_KEY_PART = 254;

export class LoginThrottle {
  private readonly attempts = new Map<string, { count: number; until: number }>();
  private sweptAt = 0;

  constructor(
    private readonly limit = 10,
    private readonly windowMs = 15 * 60 * 1000,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /**
   * Anything longer than an address can be is hashed down. The key is whatever
   * somebody typed into a login form, before any check: kept as it came, each
   * failed attempt could park a megabyte here for a quarter of an hour.
   */
  private key(email: string, source: string): string {
    const bounded = (value: string) =>
      value.length <= MAX_KEY_PART ? value : `sha256:${createHash("sha256").update(value).digest("hex")}`;
    return `${bounded(normalizeEmail(email))}|${bounded(source)}`;
  }

  /**
   * Drops the entries whose window is over, at most once per window.
   *
   * `blocked()` only ever removed the entry it was asked about, and nobody
   * asks again about an address that was tried once -- so every address ever
   * guessed stayed for the life of the process. Once per window keeps the walk
   * off the path of every request.
   */
  private sweep(): void {
    const now = this.now();
    if (now - this.sweptAt < this.windowMs) return;
    this.sweptAt = now;
    for (const [key, entry] of this.attempts) if (entry.until <= now) this.attempts.delete(key);
  }

  /** How many keys are held; for the tests. */
  get size(): number {
    return this.attempts.size;
  }

  blocked(email: string, source: string): boolean {
    const entry = this.attempts.get(this.key(email, source));
    if (!entry) return false;
    if (entry.until <= this.now()) {
      this.attempts.delete(this.key(email, source));
      return false;
    }
    return entry.count >= this.limit;
  }

  /**
   * Takes one of the tries, or says there is none left.
   *
   * Counted *before* the guess is checked, in one synchronous step. Asking
   * `blocked()` first and counting the failure after the check left the whole
   * time of the check -- an Argon2 run, a database round trip -- in which any
   * number of requests sent together all found the counter where the first
   * one did. A right guess gives its try back (`succeed`).
   */
  attempt(email: string, source: string): boolean {
    if (this.blocked(email, source)) return false;
    this.fail(email, source);
    return true;
  }

  fail(email: string, source: string): void {
    this.sweep();
    const key = this.key(email, source);
    const entry = this.attempts.get(key);
    if (!entry || entry.until <= this.now()) {
      this.attempts.set(key, { count: 1, until: this.now() + this.windowMs });
      return;
    }
    entry.count++;
  }

  succeed(email: string, source: string): void {
    this.attempts.delete(this.key(email, source));
  }

  /**
   * Counts one event that is not a failure -- the creation of a free account or
   * wave (ticket #117), where every attempt counts and none resets the count.
   */
  hit(key: string, source: string): void {
    this.fail(key, source);
  }

  /** Seconds until a blocked key is let through again; 0 when it is not blocked. */
  retryAfterSeconds(key: string, source: string): number {
    if (!this.blocked(key, source)) return 0;
    const entry = this.attempts.get(this.key(key, source));
    return entry ? Math.max(1, Math.ceil((entry.until - this.now()) / 1000)) : 0;
  }
}
