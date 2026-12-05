import { and, asc, eq, sql } from "drizzle-orm";
import { ensureSeatFor } from "../billing/seats.ts";
import type { Database } from "../db/client.ts";
import { nodes, users, waveBilling, waveMembers, waves } from "../db/schema.ts";
import { revokeTokensCreatedBy } from "./service-tokens.ts";

export type Role = "owner" | "admin" | "member";

/** Who may invite, remove and hand out roles. Members may only look. */
export const canManage = (role: Role): boolean => role === "owner" || role === "admin";

export interface Member {
  userId: string;
  email: string | null;
  name: string | null;
  role: Role;
  /** Devices this user has in this wave -- what a removal would take with it. */
  nodeCount: number;
  joinedAt: Date;
}

/** This user's role in this wave, or null if they are not in it. */
export async function roleOf(db: Database, waveId: string, userId: string): Promise<Role | null> {
  const rows = await db
    .select({ role: waveMembers.role })
    .from(waveMembers)
    .where(and(eq(waveMembers.waveId, waveId), eq(waveMembers.userId, userId)))
    .limit(1);
  return rows[0]?.role ?? null;
}

/** Every wave this user belongs to, oldest first, so the order is stable. */
/**
 * The waves an account is in. `billing` is null for a wave nobody pays for
 * (every self-hosted one); for a booked wave it says whether the mesh runs, so
 * a page can tell its owner why the devices see nobody.
 */
export async function wavesOf(
  db: Database,
  userId: string,
): Promise<
  {
    id: string;
    name: string;
    dnsSuffix: string;
    role: Role;
    billing: { state: "active" | "suspended" | "ended"; deleteAfter: string | null } | null;
  }[]
> {
  const rows = await db
    .select({
      id: waves.id,
      name: waves.name,
      dnsSuffix: waves.dnsSuffix,
      role: waveMembers.role,
      billingState: waveBilling.state,
      deleteAfter: waveBilling.deleteAfter,
    })
    .from(waveMembers)
    .innerJoin(waves, eq(waves.id, waveMembers.waveId))
    .leftJoin(waveBilling, eq(waveBilling.waveId, waves.id))
    .where(eq(waveMembers.userId, userId))
    .orderBy(asc(waveMembers.createdAt), asc(waves.name));
  // The deletion date, not the number of days: the days are a setting of the
  // server, the date is what the owner needs to know.
  return rows.map(({ billingState, deleteAfter, ...wave }) => ({
    ...wave,
    billing: billingState ? { state: billingState, deleteAfter: deleteAfter?.toISOString() ?? null } : null,
  }));
}

export async function listMembers(db: Database, waveId: string): Promise<Member[]> {
  const rows = await db
    .select({
      userId: users.id,
      email: users.email,
      name: users.name,
      role: waveMembers.role,
      joinedAt: waveMembers.createdAt,
      nodeCount: sql<number>`(
        select count(*) from ${nodes}
        where ${nodes.waveId} = ${waveMembers.waveId} and ${nodes.userId} = ${waveMembers.userId}
      )`.mapWith(Number),
    })
    .from(waveMembers)
    .innerJoin(users, eq(users.id, waveMembers.userId))
    .where(eq(waveMembers.waveId, waveId))
    .orderBy(asc(waveMembers.createdAt));
  return rows;
}

/**
 * Puts a user in a wave. Re-adding someone only changes their role, so this is
 * safe to run twice; the owner's row is never touched, because ownership is not
 * a role that gets handed around by this path.
 *
 * A *new* membership is held to the wave's seats and to the account's people
 * limit (`ensureSeatFor`, ticket #115), here and not in each caller: the next
 * code to add a member would otherwise be the one that forgets. The check and
 * the insert are one transaction (a savepoint when the caller has one), so the
 * lock of the check is held until the person is in. Throws `SeatLimitError`.
 *
 * `reserved` is for the one caller whose person already holds a seat: accepting
 * an invitation, which was counted from the day it was written and is spent in
 * the same transaction. Counting it again would refuse a promise already made.
 */
export async function addMember(
  db: Database,
  waveId: string,
  userId: string,
  role: "admin" | "member",
  options: { reserved?: boolean } = {},
): Promise<{ added: boolean; role: Role }> {
  const current = await roleOf(db, waveId, userId);
  if (current === "owner") return { added: false, role: "owner" };
  if (current === role) return { added: false, role };
  if (current) {
    await db
      .update(waveMembers)
      .set({ role })
      .where(and(eq(waveMembers.waveId, waveId), eq(waveMembers.userId, userId)));
    return { added: false, role };
  }
  if (options.reserved) {
    await db.insert(waveMembers).values({ waveId, userId, role });
    return { added: true, role };
  }
  await db.transaction(async (tx) => {
    const t = tx as unknown as Database;
    const [user] = await t.select({ email: users.email }).from(users).where(eq(users.id, userId)).limit(1);
    await ensureSeatFor(t, waveId, user?.email ?? "", { userId });
    await t.insert(waveMembers).values({ waveId, userId, role });
  });
  return { added: true, role };
}

export type RemovalRefusal = "not-a-member" | "owner" | "forbidden";

export interface Removal {
  /** Devices that went with the membership. */
  removedNodes: number;
  /**
   * Which ones, so the caller can cut their control connections. A push to
   * the wave is not enough: a deleted device gets no netmap, and nothing else
   * tells its open socket that it is no longer anyone's -- it would keep
   * receiving the hints peers send each other until it chose to ask.
   */
  nodeIds: string[];
}

/**
 * Takes a user out of a wave and their devices with them.
 *
 * Leaving the nodes behind would mean a former member keeps a signed netmap, an
 * address and a peer entry on everyone else's WireGuard interface -- revoking
 * the membership has to revoke the access, or it revokes nothing. The netmap
 * version is bumped so the remaining nodes notice on their next push.
 */
export async function removeMember(
  db: Database,
  waveId: string,
  actorRole: Role,
  userId: string,
): Promise<Removal | RemovalRefusal> {
  const target = await roleOf(db, waveId, userId);
  if (!target) return "not-a-member";
  // The owner's account is what the wave hangs off; letting it be removed would
  // leave a wave nobody can administer. Transferring ownership is its own step.
  if (target === "owner") return "owner";
  // An admin keeps the wave running; only the owner decides about other admins.
  if (actorRole !== "owner" && target !== "member") return "forbidden";

  const removed = await db
    .delete(nodes)
    .where(and(eq(nodes.waveId, waveId), eq(nodes.userId, userId)))
    .returning({ id: nodes.id });
  await db.delete(waveMembers).where(and(eq(waveMembers.waveId, waveId), eq(waveMembers.userId, userId)));
  // An admin's service tokens spoke for them; they go with the seat.
  await revokeTokensCreatedBy(db, userId, waveId);
  await db
    .update(waves)
    .set({ netmapVersion: sql`${waves.netmapVersion} + 1` })
    .where(eq(waves.id, waveId));

  return { removedNodes: removed.length, nodeIds: removed.map((node) => node.id) };
}

export type RoleChangeRefusal = "not-a-member" | "owner" | "self";

export interface RoleChange {
  /** False when the member already had this role: nothing was written. */
  changed: boolean;
  from: Role;
  to: "admin" | "member";
}

/**
 * Makes a member an administrator or a plain member.
 *
 * Whoever manages the wave -- the caller has checked that, a plain member never
 * gets here -- may move any other member between the two roles, an admin
 * another admin included. Removing an administrator stays with the owner, see
 * `removeMember`. Nobody sets their own role, and `owner` is neither a role
 * that can be changed nor one that can be handed out here.
 *
 * The role is what `role:` in the policy matches, so a real change bumps the
 * netmap version; the caller pushes it to the nodes.
 */
export async function changeRole(
  db: Database,
  waveId: string,
  actorId: string,
  userId: string,
  role: "admin" | "member",
): Promise<RoleChange | RoleChangeRefusal> {
  const target = await roleOf(db, waveId, userId);
  if (!target) return "not-a-member";
  // Nobody sets their own role, the owner included.
  if (userId === actorId) return "self";
  if (target === "owner") return "owner";
  if (target === role) return { changed: false, from: target, to: role };

  await db
    .update(waveMembers)
    .set({ role })
    .where(and(eq(waveMembers.waveId, waveId), eq(waveMembers.userId, userId)));
  // A plain member manages nothing, so the tokens they made as an admin stop
  // working -- and stay stopped if they are made admin again.
  if (role === "member") await revokeTokensCreatedBy(db, userId, waveId);
  await db
    .update(waves)
    .set({ netmapVersion: sql`${waves.netmapVersion} + 1` })
    .where(eq(waves.id, waveId));

  return { changed: true, from: target, to: role };
}
