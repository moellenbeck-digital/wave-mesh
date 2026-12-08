import { createMemoryNonceStore, type NonceStore, verifySignedRequest } from "@wave/crypto";
import type { Candidate, Relay, ServerMessage, UpdateChannel } from "@wave/proto";
import { ClientMessage } from "@wave/proto";
import { eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { mayMeet } from "../acl/evaluate.ts";
import { compiledPolicyFor } from "../acl/store.ts";
import { isSuspended } from "../billing/subscriptions.ts";
import type { Database } from "../db/client.ts";
import { nodes, wavePiers, waves } from "../db/schema.ts";
import { deviceText, NodeChangeLimiter } from "../net/node-changes.ts";
import { buildNetmap, netmapVersionOf, type SigningKey, signNetmap } from "../netmap/build.ts";
import { boundCandidates } from "../netmap/candidates.ts";
import type { ReleaseFeed } from "../updates/releases.ts";
import { findSharedPier, sharedPierLink, wavesOnSharedPier } from "../waves/piers.ts";
import { nodeForRequest, WAVE_HEADER } from "./machine-auth.ts";
import { upgradeWebSocket } from "./ws.ts";

interface Connection {
  nodeId: string;
  waveId: string;
  send: (message: ServerMessage) => void;
  close: (code: number, reason: string) => void;
  /** The netmap version this connection was last sent; see the heartbeat. */
  sentVersion?: number;
  /**
   * Set once the device has said `hello` (D13), with the channel it would
   * like. A client from before self-updates never says it, and is never sent
   * an offer it could not read anyway.
   */
  update?: { wish: UpdateChannel | null };
}

/**
 * Close code for a node that no longer exists. 4000-4999 is the range an
 * application may define for itself; 4401 is already taken by an upgrade that
 * did not authenticate, and this is a different thing: the signature was good,
 * the device is gone.
 */
const NODE_GONE = 4404;

/**
 * Close code for a connection a newer one of the same node pushed out. A
 * device holds one control connection; a second is what a reconnect looks like
 * before the old socket has noticed it is dead.
 */
const SUPERSEDED = 4408;

/**
 * Control connections one node may hold at once. Each of them gets every
 * netmap of the wave built and signed for it, so a node that opens sockets in
 * a loop would otherwise multiply the cost of every change for everyone.
 */
const MAX_CONNECTIONS_PER_NODE = 3;

/** Bumps a wave's netmap version: what the heartbeat catches a missed push by. */
export const bumpNetmapVersion = (db: Database, waveId: string) =>
  db
    .update(waves)
    .set({ netmapVersion: sql`${waves.netmapVersion} + 1` })
    .where(eq(waves.id, waveId));

/**
 * Keeps track of the nodes currently connected and pushes netmaps to them.
 *
 * State lives in this process, so a multi-instance deployment needs a shared
 * bus (or sticky routing) before it can scale out.
 */
export class NetmapHub {
  private readonly byWave = new Map<string, Set<Connection>>();
  private listener?: (waveId: string) => void;

  /**
   * The waves whose devices were in the last netmap sent to the shared pier.
   * A wave that has just taken its last name back is no longer linked by the
   * database, and the pier would keep splicing to it until the next heartbeat
   * -- so the hub remembers who was in, and pushes to the pier once more.
   */
  private onSharedPier = new Set<string>();

  /**
   * How often one node may make the wave rebuild its netmaps. Lives here
   * because the socket and the HTTP routes both publish through this hub, and
   * a budget per route would be two budgets.
   */
  changes = new NodeChangeLimiter();

  constructor(
    private readonly db: Database,
    private readonly signingKey: SigningKey,
    private readonly relays: Relay[] = [],
    /** WAVE_SHARED_PIER_DOMAIN: the zone of waves that use the shared pier. */
    private readonly sharedDomain?: string,
    /** WAVE_PQ_HANDSHAKE (D17): off takes `hybrid` away from every pair. */
    private readonly pqHandshake = true,
  ) {}

  /**
   * Told whenever a wave's devices may look different to a human.
   *
   * The browser feed hangs here and not on the call sites, because everything
   * that changes a device list already goes through this hub: a device is
   * added, removed or approved, and the wave gets a new netmap. Hanging it off
   * each caller instead would mean the next one forgets, and a page that never
   * updates is not something anybody notices being broken.
   */
  onChange(listener: (waveId: string) => void): void {
    this.listener = listener;
  }

  add(connection: Connection): void {
    const set = this.byWave.get(connection.waveId) ?? new Set();
    // The oldest goes: it is the one most likely dead already, and a device
    // that reconnects must not be the one turned away.
    const held = [...set].filter((other) => other.nodeId === connection.nodeId);
    for (const old of held.slice(0, Math.max(0, held.length + 1 - MAX_CONNECTIONS_PER_NODE))) {
      set.delete(old);
      old.close(SUPERSEDED, "superseded");
    }
    set.add(connection);
    this.byWave.set(connection.waveId, set);
    // Online is a held connection, so this is the only place it can change.
    this.listener?.(connection.waveId);
  }

  remove(connection: Connection): void {
    const set = this.byWave.get(connection.waveId);
    set?.delete(connection);
    if (set?.size === 0) this.byWave.delete(connection.waveId);
    this.listener?.(connection.waveId);
  }

  /**
   * Sends every greeted connection what it may update to (D13). Called when
   * the release feed finds something new; each device gets the offer for its
   * own channel.
   */
  offerUpdates(releases: ReleaseFeed): void {
    for (const set of this.byWave.values()) {
      for (const connection of set) {
        if (connection.update)
          connection.send({ type: "update", ...releases.offerFor(connection.update.wish) });
      }
    }
  }

  /**
   * Something a browser shows changed without a netmap to go with it -- a
   * device saying which version it runs. The feed compares what it would
   * send, so a call that changed nothing visible costs one query and no push.
   */
  touched(waveId: string): void {
    this.listener?.(waveId);
  }

  connectionCount(waveId: string): number {
    return this.byWave.get(waveId)?.size ?? 0;
  }

  /**
   * Which of a wave's nodes hold a control connection right now. That is the
   * only honest notion of "online" we have: `lastSeenAt` says when a node last
   * spoke, not whether it is still there.
   */
  onlineNodeIds(waveId: string): Set<string> {
    const ids = new Set<string>();
    for (const connection of this.byWave.get(waveId) ?? []) ids.add(connection.nodeId);
    return ids;
  }

  async sendNetmap(connection: Connection): Promise<void> {
    const netmap = await buildNetmap(
      this.db,
      connection.nodeId,
      this.relays,
      this.sharedDomain,
      this.pqHandshake,
    );
    if (!netmap) return;
    const shared = await findSharedPier(this.db);
    if (shared?.node.id === connection.nodeId) {
      this.onSharedPier = new Set(await wavesOnSharedPier(this.db, shared.waveId));
    }
    connection.sentVersion = netmap.version;
    connection.send({ type: "netmap", netmap: signNetmap(netmap, this.signingKey) });
  }

  /** Every node sees a different netmap, so each one is built individually. */
  async broadcast(waveId: string, linked = true): Promise<void> {
    for (const connection of this.byWave.get(waveId) ?? []) await this.sendNetmap(connection);
    // Whatever moved the netmap may well be visible in the browser too. What
    // is not -- a node republishing its candidates -- is filtered there, by
    // comparing the list a page would show.
    this.listener?.(waveId);
    // The shared pier ties netmaps of two waves together: a wave's devices
    // that hold a name are built from the pier's wave, and the pier from
    // theirs. One level only; the linked wave does not link back.
    if (linked) for (const other of await this.linkedWaves(waveId)) await this.broadcast(other, false);
  }

  /** The waves whose netmaps depend on this one through the shared pier. */
  private async linkedWaves(waveId: string): Promise<string[]> {
    const shared = await findSharedPier(this.db);
    if (!shared) return [];
    if (shared.waveId === waveId) return wavesOnSharedPier(this.db, waveId);
    if (this.onSharedPier.has(waveId) || (await sharedPierLink(this.db, waveId))) return [shared.waveId];
    return [];
  }

  /**
   * Cuts a removed device's connection, after telling it why.
   *
   * Without this the socket stays up: the device keeps answering heartbeats,
   * still counts as online in the very list an administrator just removed it
   * from, and sits on the last netmap it was given -- while every peer has
   * already dropped it. Closing is also what makes it ask to be let in again.
   */
  disconnect(waveId: string, nodeId: string, reason: "node-removed" | "key-expired"): void {
    // A copy, because closing takes the connection out of this set.
    for (const connection of [...(this.byWave.get(waveId) ?? [])]) {
      if (connection.nodeId !== nodeId) continue;
      connection.send({ type: "logout", reason });
      connection.close(NODE_GONE, reason);
    }
  }

  /**
   * Tells the other nodes to start punching now. Both sides have to send at
   * the same time: whoever goes first hits a NAT with no state for them yet.
   */
  async hint(waveId: string, fromNodeId: string, candidates: Candidate[]): Promise<void> {
    // Only to those who may meet the sender. A hint carries its candidates,
    // which are its addresses -- the very thing a node left out of a netmap is
    // not supposed to learn.
    // A paused wave has no peers in its netmaps, so nobody may learn anyone's
    // addresses through the side door either.
    if (await isSuspended(this.db, waveId)) return;
    const policy = await compiledPolicyFor(this.db, waveId);
    for (const connection of this.byWave.get(waveId) ?? []) {
      if (connection.nodeId === fromNodeId) continue;
      if (policy && !mayMeet(policy.compiled, connection.nodeId, fromNodeId, policy.services)) continue;
      connection.send({ type: "disco-hint", nodeId: fromNodeId as never, candidates });
    }
    await this.hintAcrossSharedPier(waveId, fromNodeId, candidates);
  }

  /**
   * The same hint between the shared pier and the devices it is a peer of:
   * both sides of a path have to punch at once, in which wave each of them
   * sits does not matter to the NAT.
   */
  private async hintAcrossSharedPier(waveId: string, fromNodeId: string, candidates: Candidate[]) {
    const shared = await findSharedPier(this.db);
    if (!shared) return;
    const hint = { type: "disco-hint" as const, nodeId: fromNodeId as never, candidates };
    if (shared.node.id === fromNodeId) {
      for (const linked of await wavesOnSharedPier(this.db, shared.waveId)) {
        const holders = await this.db
          .select({ nodeId: wavePiers.nodeId })
          .from(wavePiers)
          .where(eq(wavePiers.waveId, linked));
        const ids = new Set(holders.map((row) => row.nodeId));
        for (const connection of this.byWave.get(linked) ?? []) {
          if (ids.has(connection.nodeId)) connection.send(hint);
        }
      }
      return;
    }
    if (!(await sharedPierLink(this.db, waveId))) return;
    const holds = await this.db
      .select({ id: wavePiers.id })
      .from(wavePiers)
      .where(eq(wavePiers.nodeId, fromNodeId))
      .limit(1);
    if (!holds[0]) return;
    for (const connection of this.byWave.get(shared.waveId) ?? []) {
      if (connection.nodeId === shared.node.id) connection.send(hint);
    }
  }
}

/**
 * Stores a node's candidates and lets everyone else know about them.
 *
 * Through the hub's limiter: a set that differs from the stored one is a
 * netmap for the whole wave, and a node that publishes a different set in a
 * loop gets its latest one applied once the window is over.
 */
export async function publishEndpoints(
  db: Database,
  hub: NetmapHub | undefined,
  node: { id: string; waveId: string },
  published: Candidate[],
): Promise<void> {
  if (!hub) {
    await applyEndpoints(db, hub, node, published);
    return;
  }
  await hub.changes.run(node.id, "endpoints", () => applyEndpoints(db, hub, node, published));
}

/** Whether the candidates differed from the stored ones, and the wave was told. */
async function applyEndpoints(
  db: Database,
  hub: NetmapHub | undefined,
  node: { id: string; waveId: string },
  published: Candidate[],
): Promise<boolean> {
  // The hint goes out bounded as well: it reaches every peer's probe loop
  // exactly like the netmap does.
  const candidates = boundCandidates(published);

  // The same set again is not news. Nodes republish on a timer -- phones
  // until build 8 every minute, desktops whenever their reflexive address is
  // refreshed -- and each publication used to bump the version and push a
  // netmap to every device in the wave: in a wave of a dozen devices one about
  // every eight seconds, each waking every phone's radio, and on the cores of
  // the time resetting their WireGuard sessions. Only the time is recorded.
  const stored = await db
    .select({ candidates: nodes.candidates })
    .from(nodes)
    .where(eq(nodes.id, node.id))
    .limit(1);
  if (sameCandidates(stored[0]?.candidates ?? [], candidates)) {
    await db.update(nodes).set({ lastSeenAt: new Date() }).where(eq(nodes.id, node.id));
    return false;
  }

  await db.update(nodes).set({ candidates, lastSeenAt: new Date() }).where(eq(nodes.id, node.id));
  await bumpNetmapVersion(db, node.waveId);

  // Order matters: a peer that gets the punch signal before the netmap does
  // not yet know this node and would drop the hint.
  await hub?.broadcast(node.waveId);
  await hub?.hint(node.waveId, node.id, candidates);
  return true;
}

/** Records what a tunnel can do (D17); true when that moved its pairs. */
async function applyCapabilities(
  db: Database,
  hub: NetmapHub,
  node: { id: string; waveId: string },
  hybrid: boolean,
): Promise<boolean> {
  const before = await db
    .select({ hybrid: nodes.hybridHandshake })
    .from(nodes)
    .where(eq(nodes.id, node.id))
    .limit(1);
  // Gone since it said so (removed while the change waited): nothing to record.
  if (!before[0] || before[0].hybrid === hybrid) return false;
  await db.update(nodes).set({ hybridHandshake: hybrid }).where(eq(nodes.id, node.id));
  // The version moves with it. Nothing on a device gates on the number, but
  // the heartbeat does: a connection that missed this broadcast -- it was
  // reconnecting, or the send failed -- would otherwise keep the old `hybrid`
  // for the pair with nothing to ever correct it, and a pair that disagrees is
  // a tunnel that stays down. Through the shared pier the composed version
  // (netmapVersionOf) contains this wave's, so the other side is caught up too.
  await bumpNetmapVersion(db, node.waveId);
  await hub.broadcast(node.waveId);
  return true;
}

/** Records whether a device holds its filter; true when the wave had to hear. */
async function applyFilterReport(
  db: Database,
  hub: NetmapHub,
  node: { id: string; waveId: string },
  report: { enforced: boolean; reason?: string },
): Promise<boolean> {
  const before = await db
    .select({ enforced: nodes.filterEnforced })
    .from(nodes)
    .where(eq(nodes.id, node.id))
    .limit(1);
  if (!before[0]) return false;
  await db
    .update(nodes)
    .set({
      filterEnforced: report.enforced,
      filterReason: report.reason ? deviceText(report.reason, 300) || null : null,
    })
    .where(eq(nodes.id, node.id));
  // Through the shared pier, the report is the gate: the pier becomes a peer
  // of this device only once it says it holds its filter.
  if (before[0].enforced === report.enforced || !(await sharedPierLink(db, node.waveId))) return false;
  // Bumped for the same reason as a capabilities change: the pier's composed
  // version contains this wave's, and its heartbeat heals a missed push.
  await bumpNetmapVersion(db, node.waveId);
  await hub.broadcast(node.waveId);
  return true;
}

/** Whether two candidate lists name the same addresses, in any order. */
export function sameCandidates(a: readonly Candidate[], b: readonly Candidate[]): boolean {
  const key = (list: readonly Candidate[]) =>
    list
      .map((candidate) => `${candidate.kind}|${candidate.ip}|${candidate.port}`)
      .sort()
      .join(",");
  return key(a) === key(b);
}

export interface ControlWsDeps {
  db: Database;
  hub: NetmapHub;
  nonces?: NonceStore;
  /** Where update offers come from; without it a `hello` is only recorded. */
  releases?: ReleaseFeed;
}

export function controlWebsocket({ db, hub, nonces, releases }: ControlWsDeps) {
  const nonceStore = nonces ?? createMemoryNonceStore();
  const app = new Hono();

  app.get(
    "/v1/control",
    upgradeWebSocket(async (c) => {
      // The upgrade request carries the same machine-key signature as every
      // other request; there is no session or token to steal here.
      const result = verifySignedRequest({
        header: c.req.header("authorization"),
        method: "GET",
        path: new URL(c.req.url).pathname,
        body: "",
        nonces: nonceStore,
      });

      const found = result.ok ? await nodeForRequest(db, c, result.machineKey) : null;
      const node = found?.ok ? found.node : undefined;
      const ambiguous = found !== null && !found.ok && found.status === 409;
      let connection: Connection | undefined;

      return {
        async onOpen(_event, ws) {
          if (!node) {
            // 4409 is "several waves, name one", the HTTP 409 of the other routes.
            if (ambiguous) ws.close(4409, `name a wave in the ${WAVE_HEADER} header`);
            else ws.close(4401, "unauthenticated");
            return;
          }
          connection = {
            nodeId: node.id,
            waveId: node.waveId,
            send: (message) => ws.send(JSON.stringify(message)),
            close: (code, reason) => ws.close(code, reason),
          };
          hub.add(connection);
          await db.update(nodes).set({ lastSeenAt: new Date() }).where(eq(nodes.id, node.id));
          await hub.sendNetmap(connection);
        },

        async onMessage(event, ws) {
          if (!connection || !node) return;
          // Hono calls this without awaiting it, so anything thrown here is an
          // unhandled rejection, and that ends the server for every wave on it.
          // A frame that is not JSON is dropped like one that is not a message.
          let json: unknown;
          try {
            json = JSON.parse(String(event.data));
          } catch {
            return;
          }
          const parsed = ClientMessage.safeParse(json);
          if (!parsed.success) return;

          if (parsed.data.type === "ping") {
            // The heartbeat is also what keeps "online" meaningful in netmaps,
            // and the one place a node removed from the shell finds out: the
            // admin command runs in another process and has no hub to cut this
            // socket with.
            const alive = await db
              .update(nodes)
              .set({ lastSeenAt: new Date() })
              .where(eq(nodes.id, node.id))
              .returning({ id: nodes.id });
            if (alive.length === 0) {
              ws.send(JSON.stringify({ type: "logout", reason: "node-removed" } satisfies ServerMessage));
              ws.close(NODE_GONE, "node-removed");
              return;
            }
            ws.send(JSON.stringify({ type: "pong" } satisfies ServerMessage));
            // The shell has no hub, so what it changes -- a policy, a tag, a
            // removed device -- only moves the version. Every connection comes
            // by here every thirty seconds; one that is behind is caught up
            // now. For a policy that takes access away, "with the next netmap
            // whenever that happens" would not be good enough.
            // The same composed version the netmap carries: through the shared
            // pier a netmap is built from two waves, and a change in either --
            // from the shell, too -- has to be caught up here.
            const version = await netmapVersionOf(db, node.id);
            if (version !== null && version !== connection.sentVersion) await hub.sendNetmap(connection);
            return;
          }
          if (parsed.data.type === "hello") {
            const hello = parsed.data;
            const wish = hello.channel ?? null;
            connection.update = { wish };
            // Recorded as the device said it, plus the channel it got: that
            // is what `wave-admin devices` shows, and how an operator sees
            // who is behind.
            await db
              .update(nodes)
              .set({
                // Shown in `wave-admin devices` and in the browser, and a
                // device can say anything: see deviceText().
                clientVersion: deviceText(hello.version, 64) || null,
                clientPlatform: deviceText(hello.platform, 32) || null,
                updateChannel: releases?.assign(wish) ?? null,
              })
              .where(eq(nodes.id, node.id));
            // The hello comes after the connection was counted, and with it
            // after the device list was last pushed -- without this the page
            // would show the old version until something else changed.
            hub.touched(node.waveId);
            if (releases) connection.send({ type: "update", ...releases.offerFor(wish) });
            return;
          }
          if (parsed.data.type === "endpoints") {
            await publishEndpoints(db, hub, node, parsed.data.candidates);
          }
          if (parsed.data.type === "capabilities") {
            // Said by the tunnel itself, after its wireguard-go took (or
            // refused) `hybrid=`. A change moves this device's pairs between
            // handshake types, and both ends of a pair have to hear of it:
            // one end hybrid and the other not is a tunnel that never comes
            // up. Limited per node, and never dropped -- see NodeChangeLimiter.
            const hybrid = parsed.data.hybridHandshake;
            await hub.changes.run(node.id, "capabilities", () => applyCapabilities(db, hub, node, hybrid));
            return;
          }
          if (parsed.data.type === "filter") {
            // What the device says about itself, and nothing more: the server
            // cannot check it, but an operator who reads "not enforced" next to
            // a Mac knows what the policy there is and is not doing.
            const report = { enforced: parsed.data.enforced, reason: parsed.data.reason };
            await hub.changes.run(node.id, "filter", () => applyFilterReport(db, hub, node, report));
          }
        },

        onClose() {
          if (connection) hub.remove(connection);
        },
      };
    }),
  );

  return app;
}
