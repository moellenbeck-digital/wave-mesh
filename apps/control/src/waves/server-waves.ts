import type { AclPolicy } from "@wave/proto";
import { and, eq, lte, sql } from "drizzle-orm";
import { setPolicy } from "../acl/store.ts";
import { lockAddress } from "../auth/address-lock.ts";
import { ownerFor } from "../billing/subscriptions.ts";
import type { Database } from "../db/client.ts";
import { serverWaves, users, waves } from "../db/schema.ts";
import { BlockLargerThanContainerError, ContainerFullError } from "../net/addressing.ts";
import { createInvite } from "./invites.ts";
import { type PierDnsContext, pierLeaving, unpublishLeavingPier } from "./pier-dns.ts";
import {
  CapacityReserveError,
  createWave,
  type DeletedWave,
  deleteWave,
  IPV4_PREFIX_LENGTH,
} from "./provision.ts";

/**
 * The waves the operator API makes (ticket #201), one per `external_id`.
 *
 * What the provisioner says is the whole truth about which wave belongs to
 * which subscription, so everything here is written to be said twice: the same
 * request answers with the same wave and writes nothing new, a request with
 * other data under a known id is refused, never merged.
 */

export type ServerWaveState = "active" | "suspended" | "deleting";

/** What the audit log calls the operator API's caller. */
export const serverActorLabel = (tokenName: string): string => `server-token:${tokenName}`;

export interface ServerWaveView {
  waveId: string;
  externalId: string;
  name: string;
  dnsSuffix: string;
  /** The block size the wave was made with (#245); it does not change later. */
  prefixLength: number;
  state: ServerWaveState;
  /** When the wave goes for good; only while `state` is `deleting`. */
  deleteAfter: Date | null;
  owner: {
    email: string;
    /** `member`: the address has an account and owns the wave. `invited`: not yet, an invitation is waiting. */
    status: "member" | "invited";
  };
  createdAt: Date;
}

export interface ServerWaveRequest {
  externalId: string;
  /** Already normalised (`normaliseWaveName`). */
  name: string;
  /** Already normalised (`normaliseDnsSuffix`). */
  dnsSuffix: string;
  /** Already normalised and checked. */
  ownerEmail: string;
  /**
   * The size of the address block, already checked (16 to 26, #245). Without
   * it the wave gets the /16 every wave had before; a request that leaves it
   * out counts as asking for 16 when it is told from a different request.
   */
  prefixLength?: number;
  /**
   * The policy the wave starts with (#244), already judged by `checkPolicy`.
   * Only a wave that is made takes it: a repeat of the request, with or
   * without it, leaves the policy the wave has by then as it is, and it is no
   * part of what tells a repeat from a different request.
   */
  policy?: AclPolicy;
}

export type ProvisionResult =
  | { kind: "created" | "existing"; view: ServerWaveView }
  /** The id is known, with other data than this request carries; `fields` names what differs. */
  | { kind: "conflict"; fields: string[] }
  | { kind: "suffix-taken" }
  /** The id belongs to a wave that is being deleted; it comes free when the sweep has removed it. */
  | { kind: "deleting"; view: ServerWaveView }
  | { kind: "container-full" | "capacity-reserve"; message: string }
  /** The block asked for is larger than the whole container: no other wave would change that. */
  | { kind: "block-larger-than-container"; message: string };

const loadView = async (db: Database, where: ReturnType<typeof eq>): Promise<ServerWaveView | null> => {
  const [row] = await db
    .select({
      waveId: serverWaves.waveId,
      externalId: serverWaves.externalId,
      state: serverWaves.state,
      deleteAfter: serverWaves.deleteAfter,
      ownerEmail: serverWaves.ownerEmail,
      createdAt: serverWaves.createdAt,
      name: waves.name,
      dnsSuffix: waves.dnsSuffix,
      prefixLength: serverWaves.prefixLength,
      ownerVerified: users.emailVerified,
    })
    .from(serverWaves)
    .innerJoin(waves, eq(waves.id, serverWaves.waveId))
    .innerJoin(users, eq(users.id, waves.ownerUserId))
    .where(where)
    .limit(1);
  if (!row) return null;
  return {
    waveId: row.waveId,
    externalId: row.externalId,
    name: row.name,
    dnsSuffix: row.dnsSuffix,
    prefixLength: row.prefixLength,
    state: row.state,
    deleteAfter: row.deleteAfter,
    owner: { email: row.ownerEmail, status: row.ownerVerified ? "member" : "invited" },
    createdAt: row.createdAt,
  };
};

export const serverWaveById = (db: Database, waveId: string) => loadView(db, eq(serverWaves.waveId, waveId));

export const serverWaveByExternalId = (db: Database, externalId: string) =>
  loadView(db, eq(serverWaves.externalId, externalId));

/** The request as stored, to tell a repeat from a different request under the same id. */
async function storedRequest(db: Database, externalId: string): Promise<ServerWaveRequest | null> {
  const [row] = await db
    .select({
      externalId: serverWaves.externalId,
      name: serverWaves.name,
      dnsSuffix: serverWaves.dnsSuffix,
      ownerEmail: serverWaves.ownerEmail,
      prefixLength: serverWaves.prefixLength,
    })
    .from(serverWaves)
    .where(eq(serverWaves.externalId, externalId))
    .limit(1);
  return row ?? null;
}

const differences = (stored: ServerWaveRequest, asked: ServerWaveRequest): string[] =>
  (["name", "dnsSuffix", "ownerEmail", "prefixLength"] as const).filter((field) =>
    field === "prefixLength"
      ? (stored.prefixLength ?? IPV4_PREFIX_LENGTH) !== (asked.prefixLength ?? IPV4_PREFIX_LENGTH)
      : stored[field] !== asked[field],
  );

/** The suffix is taken by another wave: told apart from every other failure inside the transaction. */
class SuffixTaken extends Error {}

/**
 * Makes the wave for `external_id`, or answers with the one that is there.
 *
 * The owner is settled the way a payment settles it (`ownerFor`): a verified
 * account with the address owns the wave; otherwise a placeholder account made
 * for the address does, and an open invitation for the address is written, so
 * whoever arrives under it finds the wave. The capacity reserve is the one of
 * a paid purchase: never refused for it (the log is told), but a container
 * that is full is a refusal, not a crash.
 *
 * The block is the size asked for (#245), the /16 of every wave before it
 * otherwise; the allocator and its lock are `createWave`'s, whatever the size.
 * A block larger than the container is a refusal of its own, not a full one.
 *
 * One transaction with the row of `server_waves` and the start policy, if one
 * is asked for: its unique index on the external id settles two requests
 * racing each other -- the loser rolls back its wave and answers with the
 * winner's.
 */
export async function provisionServerWave(
  db: Database,
  request: ServerWaveRequest,
  options: { container?: string; capacityReserve?: number; baseUrl: string },
): Promise<ProvisionResult> {
  const known = await answerFor(db, request);
  if (known) return known;

  const prefixLength = request.prefixLength ?? IPV4_PREFIX_LENGTH;
  let waveId: string;
  try {
    waveId = await db.transaction(async (tx) => {
      const t = tx as unknown as Database;
      await lockAddress(t, request.ownerEmail);
      const userId = await ownerFor(t, request.ownerEmail);
      const made = await createWave(t, {
        userId,
        name: request.name,
        dnsSuffix: request.dnsSuffix,
        prefixLength,
        ...(options.container ? { container: options.container } : {}),
        reserve: { blocks: options.capacityReserve ?? 0, enforce: false },
      });
      // Thrown, not returned: the placeholder made above goes with the rollback.
      if ("conflict" in made) throw new SuffixTaken();
      await t.insert(serverWaves).values({
        waveId: made.waveId,
        externalId: request.externalId,
        name: request.name,
        dnsSuffix: request.dnsSuffix,
        ownerEmail: request.ownerEmail,
        prefixLength,
      });
      // In this transaction, so the wave is never there for a moment without it.
      if (request.policy) await setPolicy(t, made.waveId, request.policy, null);
      const [owner] = await t
        .select({ verified: users.emailVerified })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);
      if (!owner?.verified) {
        // Invited by the placeholder that owns the wave for now: the wave is
        // never without a way for the person to get to it.
        await createInvite(t, {
          waveId: made.waveId,
          waveName: request.name,
          email: request.ownerEmail,
          role: "admin",
          invitedByUserId: userId,
          baseUrl: options.baseUrl,
        });
      }
      return made.waveId;
    });
  } catch (error) {
    // A suffix that is taken may be taken by the very request racing this one
    // (same id, same data): then theirs is the answer, not a conflict.
    if (error instanceof SuffixTaken) return (await answerFor(db, request)) ?? { kind: "suffix-taken" };
    if (error instanceof CapacityReserveError) return { kind: "capacity-reserve", message: error.message };
    if (error instanceof BlockLargerThanContainerError) {
      return { kind: "block-larger-than-container", message: error.message };
    }
    if (error instanceof ContainerFullError) return { kind: "container-full", message: error.message };
    // Somebody else's request for this id committed first: theirs is the answer.
    const winner = await answerFor(db, request);
    if (winner) return winner;
    throw error;
  }

  const view = await serverWaveById(db, waveId);
  if (!view) throw new Error(`server wave ${waveId} vanished after it was made`);
  return { kind: "created", view };
}

/** What an existing external id answers to this request, or null when it is unknown. */
async function answerFor(db: Database, request: ServerWaveRequest): Promise<ProvisionResult | null> {
  const stored = await storedRequest(db, request.externalId);
  if (!stored) return null;
  const fields = differences(stored, request);
  if (fields.length > 0) return { kind: "conflict", fields };
  const view = await serverWaveByExternalId(db, request.externalId);
  if (!view) return null;
  return view.state === "deleting" ? { kind: "deleting", view } : { kind: "existing", view };
}

export type StateChange =
  | { kind: "changed" | "unchanged"; view: ServerWaveView }
  | { kind: "deleting"; view: ServerWaveView }
  | { kind: "unknown" };

/**
 * `active` or `suspended`, as stated. The row is locked, so two calls at once
 * end in the last one's state and the netmap version moves once per real
 * change. A wave that is being deleted does not come back.
 */
export async function setServerWaveState(
  db: Database,
  waveId: string,
  state: "active" | "suspended",
  now: Date = new Date(),
): Promise<StateChange> {
  const outcome = await db.transaction(async (tx) => {
    const [row] = await tx
      .select({ state: serverWaves.state })
      .from(serverWaves)
      .where(eq(serverWaves.waveId, waveId))
      .limit(1)
      .for("update");
    if (!row) return "unknown" as const;
    if (row.state === "deleting") return "deleting" as const;
    if (row.state === state) return "unchanged" as const;
    await tx.update(serverWaves).set({ state, updatedAt: now }).where(eq(serverWaves.waveId, waveId));
    // The mesh starts or stops: every device needs the netmap that says so.
    await tx
      .update(waves)
      .set({ netmapVersion: sql`${waves.netmapVersion} + 1` })
      .where(eq(waves.id, waveId));
    return "changed" as const;
  });
  if (outcome === "unknown") return { kind: "unknown" };
  const view = await serverWaveById(db, waveId);
  if (!view) return { kind: "unknown" };
  return { kind: outcome, view };
}

export type DeleteRequest = { kind: "deleting" | "unchanged"; view: ServerWaveView } | { kind: "unknown" };

/**
 * Starts the deletion: the wave stops at once, like a suspended one, and the
 * sweep removes it after the retention. Asked again, it answers with the date
 * it already has -- the clock does not restart.
 */
export async function deleteServerWave(
  db: Database,
  waveId: string,
  retentionDays: number,
  now: Date = new Date(),
): Promise<DeleteRequest & { meshChanged?: boolean }> {
  const outcome = await db.transaction(async (tx) => {
    const [row] = await tx
      .select({ state: serverWaves.state })
      .from(serverWaves)
      .where(eq(serverWaves.waveId, waveId))
      .limit(1)
      .for("update");
    if (!row) return { kind: "unknown" as const };
    if (row.state === "deleting") return { kind: "unchanged" as const, meshChanged: false };
    const deleteAfter = new Date(now.getTime() + retentionDays * 24 * 60 * 60 * 1000);
    await tx
      .update(serverWaves)
      .set({ state: "deleting", deleteAfter, updatedAt: now })
      .where(eq(serverWaves.waveId, waveId));
    // A wave that was suspended is stopped already; only an active one changes for its devices.
    const meshChanged = row.state === "active";
    if (meshChanged) {
      await tx
        .update(waves)
        .set({ netmapVersion: sql`${waves.netmapVersion} + 1` })
        .where(eq(waves.id, waveId));
    }
    return { kind: "deleting" as const, meshChanged };
  });
  if (outcome.kind === "unknown") return { kind: "unknown" };
  const view = await serverWaveById(db, waveId);
  if (!view) return { kind: "unknown" };
  return { kind: outcome.kind, view, meshChanged: outcome.meshChanged };
}

/**
 * Deletes the waves whose retention is over, each the way the owner's delete
 * button takes it (`deleteWave`), and returns the node ids so the caller can
 * cut their connections. Each wave is checked again under its lock and handled
 * on its own: one that fails is logged and tried again next hour.
 */
export async function sweepServerWaves(
  db: Database,
  now: Date = new Date(),
  dns: PierDnsContext = { db },
): Promise<Array<DeletedWave & { waveId: string }>> {
  const due = await db
    .select({ waveId: serverWaves.waveId, externalId: serverWaves.externalId })
    .from(serverWaves)
    .where(and(eq(serverWaves.state, "deleting"), lte(serverWaves.deleteAfter, now)));

  const deleted: Array<DeletedWave & { waveId: string }> = [];
  for (const { waveId, externalId } of due) {
    try {
      const pier = await pierLeaving(db, { waveId, leaving: { wholeWave: true } }, dns.sharedPier?.domain);
      const gone = await db.transaction(async (tx) => {
        const [still] = await tx
          .select({ state: serverWaves.state, deleteAfter: serverWaves.deleteAfter })
          .from(serverWaves)
          .where(eq(serverWaves.waveId, waveId))
          .limit(1)
          .for("update");
        if (still?.state !== "deleting" || !still.deleteAfter || still.deleteAfter > now) return null;
        return deleteWave(tx as unknown as Database, waveId);
      });
      if (!gone) continue;
      await unpublishLeavingPier(dns, pier);
      // The wave's own audit log goes with it, so the operator's log is stdout.
      console.log(`server api: deleted ${gone.name} (${waveId}), external id ${externalId}`);
      deleted.push({ ...gone, waveId });
    } catch (error) {
      console.error(`server api: could not delete ${waveId} (${externalId}): ${(error as Error).message}`);
    }
  }
  return deleted;
}
