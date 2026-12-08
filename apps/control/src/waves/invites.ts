import { and, asc, eq, gt, isNull } from "drizzle-orm";
import { audit, userActor } from "../audit.ts";
import { ensureSeatFor, lockWaveAccount } from "../billing/seats.ts";
import type { Database } from "../db/client.ts";
import { identities, users, waveBilling, waveInvites, waveMembers, waves } from "../db/schema.ts";
import { normaliseEmail } from "../email.ts";
import { newId } from "../ids.ts";
import { addMember } from "./members.ts";

/** Long enough to reach someone by mail or chat, short enough to go stale. */
export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const hashToken = (token: string): string => new Bun.CryptoHasher("sha256").update(token).digest("hex");

export { normaliseEmail };

/** Deliberately loose: the provider decides what a real address is, not us. */
export const looksLikeEmail = (email: string): boolean => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email);

type InviteRow = typeof waveInvites.$inferSelect;

export interface PendingInvite {
  id: string;
  waveId: string;
  waveName: string;
  email: string;
  role: "admin" | "member";
  invitedBy: string | null;
  expiresAt: Date;
}

const pending = (row: InviteRow, waveName: string, invitedBy: string | null): PendingInvite => ({
  id: row.id,
  waveId: row.waveId,
  waveName,
  email: row.email,
  role: row.role,
  invitedBy,
  expiresAt: row.expiresAt,
});

export interface CreatedInvite extends PendingInvite {
  /** Shown once, here and nowhere else: the database only keeps its hash. */
  url: string;
  token: string;
}

/** Where the invited person has to go. Same origin as everything else. */
export const inviteUrl = (baseUrl: string, token: string): string =>
  `${baseUrl.replace(/\/+$/, "")}/invite/${token}`;

export async function createInvite(
  db: Database,
  input: {
    waveId: string;
    waveName: string;
    email: string;
    role: "admin" | "member";
    invitedByUserId: string;
    baseUrl: string;
  },
): Promise<CreatedInvite> {
  const email = normaliseEmail(input.email);
  if (!looksLikeEmail(email)) throw new Error(`not an email address: ${input.email}`);
  // Here rather than in each caller: the next one to create an invitation
  // would be the one that forgets, and a booked limit nobody enforces is not
  // a limit. One transaction with the count, which locks the wave's billing
  // row: two invitations sent at once would otherwise both see the last seat
  // free. Throws SeatLimitError.
  const token = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  const id = newId("wi");
  const expiresAt = new Date(Date.now() + INVITE_TTL_MS);

  const row = await db.transaction(async (tx) => {
    const t = tx as unknown as Database;
    await ensureSeatFor(t, input.waveId, email);

    // An earlier invitation for the same address in the same wave is replaced
    // rather than added to: two live links for one seat means the revoked one
    // still works, which is the opposite of what revoking is for.
    await t
      .update(waveInvites)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(waveInvites.waveId, input.waveId),
          eq(waveInvites.email, email),
          isNull(waveInvites.acceptedAt),
          isNull(waveInvites.revokedAt),
        ),
      );

    const [inserted] = await t
      .insert(waveInvites)
      .values({
        id,
        waveId: input.waveId,
        email,
        role: input.role,
        tokenHash: hashToken(token),
        invitedByUserId: input.invitedByUserId,
        expiresAt,
      })
      .returning();
    return inserted;
  });
  if (!row) throw new Error("could not create the invitation");

  return {
    ...pending(row, input.waveName, null),
    token,
    url: inviteUrl(input.baseUrl, token),
  };
}

/** The invitation a link stands for, or null if it is spent, revoked or stale. */
export async function loadInvite(db: Database, token: string): Promise<PendingInvite | null> {
  if (!token) return null;
  const rows = await db
    .select({ invite: waveInvites, waveName: waves.name, invitedBy: users.email })
    .from(waveInvites)
    .innerJoin(waves, eq(waves.id, waveInvites.waveId))
    .innerJoin(users, eq(users.id, waveInvites.invitedByUserId))
    .where(
      and(
        eq(waveInvites.tokenHash, hashToken(token)),
        isNull(waveInvites.acceptedAt),
        isNull(waveInvites.revokedAt),
        gt(waveInvites.expiresAt, new Date()),
      ),
    )
    .limit(1);

  const found = rows[0];
  return found ? pending(found.invite, found.waveName, found.invitedBy) : null;
}

/** The invitations still waiting for an address, across all waves. */
export async function invitesFor(db: Database, email: string | null): Promise<PendingInvite[]> {
  if (!email) return [];
  const rows = await db
    .select({ invite: waveInvites, waveName: waves.name, invitedBy: users.email })
    .from(waveInvites)
    .innerJoin(waves, eq(waves.id, waveInvites.waveId))
    .innerJoin(users, eq(users.id, waveInvites.invitedByUserId))
    .where(
      and(
        eq(waveInvites.email, normaliseEmail(email)),
        isNull(waveInvites.acceptedAt),
        isNull(waveInvites.revokedAt),
        gt(waveInvites.expiresAt, new Date()),
      ),
    )
    .orderBy(asc(waveInvites.createdAt));
  return rows.map((row) => pending(row.invite, row.waveName, row.invitedBy));
}

/** What a wave's admins see: who has been asked and has not answered yet. */
export async function listInvites(db: Database, waveId: string): Promise<PendingInvite[]> {
  const rows = await db
    .select({ invite: waveInvites, waveName: waves.name, invitedBy: users.email })
    .from(waveInvites)
    .innerJoin(waves, eq(waves.id, waveInvites.waveId))
    .innerJoin(users, eq(users.id, waveInvites.invitedByUserId))
    .where(
      and(
        eq(waveInvites.waveId, waveId),
        isNull(waveInvites.acceptedAt),
        isNull(waveInvites.revokedAt),
        gt(waveInvites.expiresAt, new Date()),
      ),
    )
    .orderBy(asc(waveInvites.createdAt));
  return rows.map((row) => pending(row.invite, row.waveName, row.invitedBy));
}

export type AcceptRefusal = "gone" | "wrong-address" | "unverified-address";

/**
 * Whether an unverified account is one an invitation made (`/invite/<token>/
 * claim`): a password and no provider behind it.
 *
 * Such an account never proved its mailbox, and is deliberately not called
 * verified -- the link was shown to the person who invited, so calling it
 * verified would let anyone who may invite make "the" account of an address
 * they do not own. What it may still do is take another invitation for the
 * same address: the token in that link is the same proof the first one was,
 * no more and no less, and without this an invited person could join exactly
 * one wave. An unverified account from a provider stays out; that is the
 * sloppy-provider case the check below is there for.
 */
async function madeByInvitation(db: Database, userId: string): Promise<boolean> {
  const account = await db
    .select({ passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!account[0]?.passwordHash) return false;
  const logins = await db
    .select({ provider: identities.provider })
    .from(identities)
    .where(eq(identities.userId, userId));
  return logins.length > 0 && logins.every((login) => login.provider === "password");
}

/**
 * Redeems an invitation for a signed-in user.
 *
 * Two checks carry this: the address has to match, and it has to be one the
 * provider called verified. Without the second, anyone who can sign up at a
 * sloppy provider under someone else's address could take their seat -- the
 * same hole that makes account linking on unverified addresses unsafe.
 *
 * The write is conditional on the invitation still being open, so two clicks on
 * the same link cannot both succeed.
 *
 * Accepting costs no seat of its own: the invitation has counted as a person
 * since it was written, and the person who takes it is that person (same
 * verified address). That holds only if nobody *counts* in the middle of the
 * swap, so the account is locked like every other change of its people.
 */
export async function acceptInvite(
  db: Database,
  token: string,
  user: { id: string; email: string | null; emailVerified: boolean },
): Promise<{ waveId: string; waveName: string; role: "admin" | "member" } | AcceptRefusal> {
  const invite = await loadInvite(db, token);
  if (!invite) return "gone";
  if (!user.email || normaliseEmail(user.email) !== invite.email) return "wrong-address";
  if (!user.emailVerified && !(await madeByInvitation(db, user.id))) return "unverified-address";
  return redeemInvite(db, invite, user.id);
}

/**
 * The write behind `acceptInvite`, for a caller that has already decided the
 * person may take this invitation (right address, proof of it).
 *
 * One step, under the same lock an invitation takes for its seat count
 * (billing/seats.ts): spent and joined at once. Two statements on their
 * own left a moment in which the invitation no longer counted as an open
 * invitation than was booked. A wave without billing has no row to lock.
 *
 * The account is locked too (ticket #115), in the order of `ensureSeatFor`:
 * billing row, wave, account. Counting the account's people reads members
 * and invitations in two statements; without this lock a count that falls
 * between the two commits of this swap sees the person in neither list and
 * hands the same seat out again.
 */
async function redeemInvite(
  db: Database,
  invite: PendingInvite,
  userId: string,
): Promise<{ waveId: string; waveName: string; role: "admin" | "member" } | "gone"> {
  const joined = await db.transaction(async (tx) => {
    const t = tx as unknown as Database;
    await t
      .select({ waveId: waveBilling.waveId })
      .from(waveBilling)
      .where(eq(waveBilling.waveId, invite.waveId))
      .for("update");
    await lockWaveAccount(t, invite.waveId);
    const claimed = await t
      .update(waveInvites)
      .set({ acceptedAt: new Date(), acceptedByUserId: userId })
      .where(
        and(eq(waveInvites.id, invite.id), isNull(waveInvites.acceptedAt), isNull(waveInvites.revokedAt)),
      )
      .returning({ id: waveInvites.id });
    if (!claimed[0]) return false;
    await addMember(t, invite.waveId, userId, invite.role, { reserved: true });
    return true;
  });
  if (!joined) return "gone";
  return { waveId: invite.waveId, waveName: invite.waveName, role: invite.role };
}

/** The account, if its address is one its provider called verified. */
async function verifiedUser(db: Database, userId: string) {
  const rows = await db
    .select({ id: users.id, email: users.email, emailVerified: users.emailVerified })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  const user = rows[0];
  if (!user?.email || user.emailVerified !== true) return null;
  return { ...user, email: user.email };
}

/**
 * The invitations `autoAcceptInvite` could take for this account: the open
 * ones for its verified address. Reading them takes none -- this is what a
 * page may show on a GET, where nothing must be joined.
 */
export async function acceptableInvites(db: Database, userId: string): Promise<PendingInvite[]> {
  const user = await verifiedUser(db, userId);
  return user ? invitesFor(db, user.email) : [];
}

/** Where the server took an invitation without anyone opening its link. */
export type AutoAcceptWhere = "device-approval" | "login";

/** Fixed wording of the audit entry (`detail.note`): what an admin reads in the log. */
export const AUTO_ACCEPT_NOTE: Record<AutoAcceptWhere, string> = {
  "device-approval": "automatisch bei Gerätefreigabe",
  login: "automatisch beim Login",
};

/**
 * Takes an open invitation for an account that did not open its link (#202).
 *
 * What the link click proves is the same here: the invitation was written for
 * this address, and the account's address is one its provider called verified.
 * So this goes through the very same write as the click (`redeemInvite`) --
 * locks, a spent or revoked invitation, the role and the seat all behave alike.
 * Two things differ on purpose. `madeByInvitation` does not count: that
 * exception rests on holding the token, and nobody holds one here. And the
 * choice is not the person's, so it is only made where it is not a choice:
 *
 * - `wave` named (the launcher's hint): only the invitation for that wave, even if
 *   it is the only one open -- one for another wave is left alone;
 * - no hint: the one open invitation, and none if there are several.
 *
 * Returns what was joined, or null when nothing was taken. Each taken
 * invitation leaves `invite.accept` and `member.join` in the wave's audit log.
 */
export async function autoAcceptInvite(
  db: Database,
  userId: string,
  where: AutoAcceptWhere,
  options: { wave?: string } = {},
): Promise<{ waveId: string; waveName: string; role: "admin" | "member" } | null> {
  const user = await verifiedUser(db, userId);
  if (!user) return null;

  const open = await invitesFor(db, user.email);
  // A wave the launcher named is the only one that may be taken: an invitation for
  // another would put the device somewhere nobody asked for.
  const chosen = options.wave
    ? open.find((i) => i.waveId === options.wave)
    : open.length === 1
      ? open[0]
      : undefined;
  if (!chosen) return null;

  const joined = await redeemInvite(db, chosen, user.id);
  // Somebody else's click or a revocation got there first: nothing was taken.
  if (joined === "gone") return null;

  const actor = userActor(user);
  await audit(db, joined.waveId, actor, {
    action: "invite.accept",
    target: chosen.email,
    detail: { role: joined.role, note: AUTO_ACCEPT_NOTE[where] },
  });
  await audit(db, joined.waveId, actor, { action: "member.join", detail: { role: joined.role } });
  return joined;
}

/**
 * The first sign-in of an account that has no wave yet: if an invitation is
 * waiting for its verified address, it is taken, so the person lands in the
 * wave and not on the create form. An account that is already somewhere keeps
 * its invitations open -- joining a further wave stays a choice.
 */
export async function autoAcceptOnLogin(db: Database, userId: string): Promise<void> {
  const member = await db
    .select({ waveId: waveMembers.waveId })
    .from(waveMembers)
    .where(eq(waveMembers.userId, userId))
    .limit(1);
  if (member[0]) return;
  await autoAcceptInvite(db, userId, "login");
}

/** Withdraws an invitation that has not been used. Idempotent. */
export async function revokeInvite(
  db: Database,
  waveId: string,
  selector: { id?: string; email?: string },
): Promise<boolean> {
  const target = selector.id
    ? eq(waveInvites.id, selector.id)
    : selector.email
      ? eq(waveInvites.email, normaliseEmail(selector.email))
      : null;
  if (!target) return false;

  const revoked = await db
    .update(waveInvites)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(waveInvites.waveId, waveId),
        target,
        isNull(waveInvites.acceptedAt),
        isNull(waveInvites.revokedAt),
      ),
    )
    .returning({ id: waveInvites.id });
  return revoked.length > 0;
}
