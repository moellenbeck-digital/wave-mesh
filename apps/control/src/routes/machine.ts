import { createHash } from "node:crypto";
import { createMemoryNonceStore, type NonceStore, verifySignedRequest } from "@wave/crypto";
import { Candidate, MAX_CANDIDATES, PollRequest, RegisterRequest } from "@wave/proto";
import { and, asc, eq, inArray, lt, ne, or, sql } from "drizzle-orm";
import { type Context, Hono } from "hono";
import { html, raw } from "hono/html";
import { z } from "zod";
import { audit, userActor } from "../audit.ts";
import type { OAuthProvider } from "../auth/providers.ts";
import type { SessionUser } from "../auth/session.ts";
import { DeviceLimitError, deviceLimitReached, ensureDeviceSlot } from "../billing/device-limit.ts";
import { upgradeUrl } from "../billing/plan.ts";
import { isSuspended } from "../billing/subscriptions.ts";
import type { Database } from "../db/client.ts";
import { authRequests, nodes, users, waveMembers, waveServices, waves } from "../db/schema.ts";
import type { Config } from "../env.ts";
import { localeOf } from "../i18n.ts";
import { newId } from "../ids.ts";
import { allocateIpv4, ipv6ForIpv4, uniqueHostname } from "../net/addressing.ts";
import { buildNetmap, type SigningKey, signNetmap } from "../netmap/build.ts";
import { authKeyWave, claimAuthKey, releaseAuthKey } from "../waves/auth-keys.ts";
import { acceptableInvites, autoAcceptInvite } from "../waves/invites.ts";
import { roleOf } from "../waves/members.ts";
import { pierLeaving, unpublishLeavingPier } from "../waves/pier-dns.ts";
import { plainLinkNotice } from "./account-link.ts";
import { type NetmapHub, publishEndpoints } from "./control-ws.ts";
import { authenticateMachine, nodeByMachineKey, nodeForRequest, WAVE_HEADER } from "./machine-auth.ts";
import { linkUpgrade, pageMessages } from "./messages.ts";

const AUTH_REQUEST_TTL_MS = 15 * 60 * 1000;
const NODE_KEY_TTL_MS = 180 * 24 * 60 * 60 * 1000;

const hash = (value: string): string => createHash("sha256").update(value).digest("hex");

/**
 * The refusal for a device that does not fit: a reason a person can read, a
 * code a program can match, and the limit. 403 like the paused wave -- the
 * request is understood and not allowed, and retrying does not change it.
 */
const deviceLimitJson = (c: Context, error: DeviceLimitError, baseUrl?: string) =>
  c.json(
    {
      // `used / limit` and the next steps in one sentence: the client shows it
      // as it is when it does not know the code, and words it itself when it does.
      error: `device limit reached: this account holds ${error.used} / ${error.limit} devices, counted across all its waves. Next step: remove a device you no longer use (in the web app, or \`wave logout <wave>\` on that device), or subscribe at ${upgradeUrl(baseUrl)}.`,
      code: "device_limit",
      limit: error.limit,
      used: error.used,
      upgradeUrl: upgradeUrl(baseUrl),
    },
    403,
  );

/**
 * The refusal for a WireGuard or disco key another device already holds. 409:
 * the request is fine, the keys are not free. A device never gets here with
 * keys it made itself -- they are random -- so this is not something to retry.
 */
const keyInUseJson = (c: Context) =>
  c.json(
    {
      error: "the node key or disco key belongs to another device on this server",
      code: "key_in_use",
    },
    409,
  );

/** The same bound as on the socket, see `ClientMessage` in @wave/proto. */
const EndpointsBody = z.object({ candidates: z.array(Candidate).max(MAX_CANDIDATES) });

/** How often expired sign-in requests are cleared out, at most. */
const AUTH_REQUEST_SWEEP_MS = 60 * 1000;

export interface MachineRouteDeps {
  db: Database;
  config: Config;
  signingKey: SigningKey;
  hub?: NetmapHub;
  /** For the notice a split-off account gets where it approves a device. */
  providers: Map<string, OAuthProvider>;
  nonces?: NonceStore;
  /** How the DNS providers are reached when a pier logs out. Only the tests replace it. */
  dnsFetch?: typeof fetch;
}

type Vars = { user: SessionUser | null };

export function machineRoutes({
  db,
  config,
  signingKey,
  hub,
  providers,
  nonces,
  dnsFetch,
}: MachineRouteDeps) {
  const app = new Hono<{ Variables: Vars }>();
  const nonceStore = nonces ?? createMemoryNonceStore();

  /** Verifies the machine-key signature and returns the raw body it covered. */
  const authenticate = (c: Context) => authenticateMachine(c, nonceStore);

  const withNetmap = async (nodeId: string) => {
    const netmap = await buildNetmap(
      db,
      nodeId,
      config.relays,
      config.sharedPier?.domain,
      config.pqHandshake,
    );
    if (!netmap) throw new Error(`node ${nodeId} vanished while building its netmap`);
    return signNetmap(netmap, signingKey);
  };

  const bumpNetmapVersion = (waveId: string) =>
    db
      .update(waves)
      .set({ netmapVersion: sql`${waves.netmapVersion} + 1` })
      .where(eq(waves.id, waveId));

  /**
   * Deletes sign-in requests whose time is up.
   *
   * Anyone can make one -- that is what `wave login` is before anybody has
   * approved anything -- and nothing ever took them out again, so the table
   * only grew. An expired request answers `expired` whether its row exists or
   * not. Done where they are made, and at most once a minute: the delete walks
   * the table, and it must not become what an unauthenticated request costs.
   */
  let authRequestsSweptAt = 0;
  const sweepAuthRequests = async () => {
    const now = Date.now();
    if (now - authRequestsSweptAt < AUTH_REQUEST_SWEEP_MS) return;
    authRequestsSweptAt = now;
    await db.delete(authRequests).where(lt(authRequests.expiresAt, new Date(now)));
  };

  app.post("/v1/machine/register", async (c) => {
    const { result, body } = await authenticate(c);
    if (!result.ok) return c.json({ error: result.reason }, 401);

    const parsed = RegisterRequest.safeParse(JSON.parse(body || "{}"));
    if (!parsed.success) return c.json({ error: "invalid request", detail: parsed.error.issues }, 400);
    const request = parsed.data;

    // The signature proves possession of the machine key; the body must not
    // claim a different one.
    if (request.machineKey !== result.machineKey) return c.json({ error: "machine key mismatch" }, 400);

    // The wave this registration is about: the one the device names, else the
    // one a pre-auth key would put it into. Without either, the device's only
    // node -- a device registering again to refresh its keys.
    const targetWave =
      c.req.header(WAVE_HEADER) ?? (request.authKey ? await authKeyWave(db, request.authKey) : null);
    const existing = await nodeByMachineKey(db, request.machineKey, targetWave);
    if (!existing.ok && existing.status === 409) return c.json({ error: existing.error }, 409);
    if (existing.ok) {
      const node = existing.node;
      const sameKeys = node.nodeKey === request.nodeKey && node.discoKey === request.discoKey;
      // Its own keys again is the ordinary case and needs no question asked.
      if (!sameKeys && (await keyHeldByAnother(db, request))) return keyInUseJson(c);
      // Registering again is a netmap for the whole wave (the keys, and the
      // expiry every peer is told). A device does it when it starts; one that
      // does it in a loop gets its answer, and the wave is left alone.
      const withinBudget = hub ? hub.changes.take(node.id) : true;
      if (!withinBudget) {
        if (!sameKeys) {
          c.header("Retry-After", "60");
          return c.json({ error: "too many key changes, try again in a minute", code: "rate_limited" }, 429);
        }
        await db.update(nodes).set({ lastSeenAt: new Date() }).where(eq(nodes.id, node.id));
        return c.json({
          status: "authorized",
          nodeId: node.id,
          netmap: await withNetmap(node.id),
          netmapPublicKey: signingKey.publicKey,
        });
      }
      await db
        .update(nodes)
        .set({
          nodeKey: request.nodeKey,
          discoKey: request.discoKey,
          lastSeenAt: new Date(),
          keyExpiresAt: new Date(Date.now() + NODE_KEY_TTL_MS),
        })
        .where(eq(nodes.id, node.id));
      await bumpNetmapVersion(node.waveId);
      await hub?.broadcast(node.waveId);
      return c.json({
        status: "authorized",
        nodeId: node.id,
        netmap: await withNetmap(node.id),
        netmapPublicKey: signingKey.publicKey,
      });
    }

    // A pre-auth key is a human's approval, given in advance and written down.
    // Checked only after the known-machine case above, so a device that is
    // already in the wave never spends one by registering again.
    // Before a pre-auth key is spent and before a human is asked: keys that
    // are another device's get neither.
    if (await keyHeldByAnother(db, request)) return keyInUseJson(c);

    if (request.authKey) {
      const target = await authKeyWave(db, request.authKey);
      if (target && (await isSuspended(db, target))) {
        return c.json({ error: "this wave is paused: its subscription is not active" }, 403);
      }
      // Before the key is spent, like the pause above: a device turned away at
      // the limit must leave the key as it was, or the operator has used up a
      // key on nothing. The check under the lock in createNode is the binding
      // one; this one is what keeps the ordinary refusal from touching the key.
      if (target) {
        const full = await deviceLimitReached(db, {
          waveId: target,
          machineKey: request.machineKey,
          limit: config.freeDeviceLimit,
        });
        if (full) return deviceLimitJson(c, full, config.baseUrl);
      }
      const claimed = await claimAuthKey(db, request.authKey);
      if (!claimed) return c.json({ error: "this pre-auth key cannot be used" }, 403);

      const waveRows = await db.select().from(waves).where(eq(waves.id, claimed.waveId)).limit(1);
      const wave = waveRows[0];
      if (!wave) {
        await releaseAuthKey(db, claimed.id);
        return c.json({ error: "this pre-auth key cannot be used" }, 403);
      }

      // A key is its holder's decision, and the holder may have left the wave
      // since it was issued (the management API issues them for members, and a
      // member can be removed before the device shows up). The key goes with them.
      if (!(await roleOf(db, wave.id, claimed.userId))) {
        await releaseAuthKey(db, claimed.id);
        return c.json({ error: "this pre-auth key cannot be used" }, 403);
      }

      let nodeId: string;
      try {
        nodeId = await createNode(db, {
          wave,
          userId: claimed.userId,
          // What the issuer named the device wins over what the device calls
          // itself: the launcher asked for that name (#182).
          device: { ...request, hostname: claimed.hostname ?? request.hostname },
          tags: claimed.tags,
          deviceLimit: config.freeDeviceLimit,
        });
      } catch (error) {
        // The key was claimed before the node; nothing came of it, so give the
        // use back. A race for the last place lands here.
        await releaseAuthKey(db, claimed.id);
        if (error instanceof DeviceLimitError) return deviceLimitJson(c, error, config.baseUrl);
        if (error instanceof KeyInUseError) return keyInUseJson(c);
        throw error;
      }
      // Nobody clicked anything, so the key is the actor's stand-in: whoever
      // made it made this decision in advance.
      const [owner] = await db
        .select({ email: users.email })
        .from(users)
        .where(eq(users.id, claimed.userId))
        .limit(1);
      await audit(
        db,
        wave.id,
        { userId: claimed.userId, label: `auth-key:${claimed.id}` },
        {
          action: "device.enrol",
          target: request.hostname,
          detail: {
            authKey: claimed.id,
            user: owner?.email ?? claimed.userId,
            ...(claimed.issuedBy ? { issuedBy: claimed.issuedBy } : {}),
          },
        },
      );
      await hub?.broadcast(wave.id);
      return c.json({
        status: "authorized",
        nodeId,
        netmap: await withNetmap(nodeId),
        netmapPublicKey: signingKey.publicKey,
      });
    }

    await sweepAuthRequests();
    const pollSecret = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
    const requestId = newId("ar");
    await db.insert(authRequests).values({
      id: requestId,
      machineKey: request.machineKey,
      nodeKey: request.nodeKey,
      discoKey: request.discoKey,
      hostname: request.hostname,
      os: request.os,
      pollSecretHash: hash(pollSecret),
      expiresAt: new Date(Date.now() + AUTH_REQUEST_TTL_MS),
    });

    return c.json({
      status: "pending",
      authUrl: `${config.baseUrl}/machine/authorize?request=${requestId}`,
      pollSecret,
    });
  });

  app.post("/v1/machine/poll", async (c) => {
    const { result, body } = await authenticate(c);
    if (!result.ok) return c.json({ error: result.reason }, 401);

    const parsed = PollRequest.safeParse(JSON.parse(body || "{}"));
    if (!parsed.success) return c.json({ error: "invalid request" }, 400);

    const rows = await db
      .select()
      .from(authRequests)
      .where(eq(authRequests.pollSecretHash, hash(parsed.data.pollSecret)))
      .limit(1);

    const request = rows[0];
    // Not found and "belongs to another machine" are the same answer on
    // purpose: polling must not reveal anything about other devices.
    if (!request || request.machineKey !== result.machineKey) return c.json({ status: "expired" });
    if (request.expiresAt.getTime() < Date.now()) return c.json({ status: "expired" });
    if (request.status !== "authorized" || !request.nodeId) return c.json({ status: "pending" });

    return c.json({
      status: "authorized",
      nodeId: request.nodeId,
      netmap: await withNetmap(request.nodeId),
      netmapPublicKey: signingKey.publicKey,
    });
  });

  app.get("/v1/netmap", async (c) => {
    const result = verifySignedRequest({
      header: c.req.header("authorization"),
      method: "GET",
      path: new URL(c.req.url).pathname,
      body: "",
      nonces: nonceStore,
    });
    if (!result.ok) return c.json({ error: result.reason }, 401);

    const found = await nodeForRequest(db, c, result.machineKey);
    if (!found.ok) return c.json({ error: found.error }, found.status);
    const node = found.node;

    await db.update(nodes).set({ lastSeenAt: new Date() }).where(eq(nodes.id, node.id));
    return c.json(await withNetmap(node.id));
  });

  app.post("/v1/node/endpoints", async (c) => {
    const { result, body } = await authenticate(c);
    if (!result.ok) return c.json({ error: result.reason }, 401);

    const parsed = EndpointsBody.safeParse(JSON.parse(body || "{}"));
    if (!parsed.success) return c.json({ error: "invalid request" }, 400);

    const found = await nodeForRequest(db, c, result.machineKey);
    if (!found.ok) return c.json({ error: found.error }, found.status);
    const node = found.node;

    await publishEndpoints(db, hub, node, parsed.data.candidates);
    return c.json({ ok: true });
  });

  app.post("/v1/node/logout", async (c) => {
    const { result } = await authenticate(c);
    if (!result.ok) return c.json({ error: result.reason }, 401);

    const found = await nodeForRequest(db, c, result.machineKey);
    if (!found.ok && found.status === 409) return c.json({ error: found.error }, 409);
    // Already gone is a success: logging out twice is not an error.
    if (!found.ok) return c.json({ ok: true });
    const node = found.node;

    // The pier logging itself out takes its wildcard with it, like any other
    // way a pier node goes (waves/pier-dns.ts).
    const pier = await pierLeaving(db, { waveId: node.waveId, leaving: { nodeId: node.id } });
    await db.delete(nodes).where(eq(nodes.id, node.id));
    await unpublishLeavingPier(
      { db, dnsSecret: config.dnsSecret, sharedPier: config.sharedPier, http: dnsFetch },
      pier,
    );
    await bumpNetmapVersion(node.waveId);
    await hub?.broadcast(node.waveId);
    return c.json({ ok: true });
  });

  // --- browser approval ----------------------------------------------------

  /**
   * Opening the link the CLI printed shows what it would do; the POST below
   * does it.
   *
   * This used to be the approval itself, on the argument that the request id
   * is unguessable and came out of the user's own terminal. That argument
   * points the wrong way. The id is unguessable *to a third party*, but it is
   * not the user's secret -- an attacker gets one by running `wave login`
   * against this server, which needs neither an account nor an invitation.
   * They then only have to get a signed-in member to follow the link, and
   * `SameSite=Lax` sends the session cookie along on a top-level GET
   * navigation, unlike on the cross-site POST the wave forms rely on. A device
   * nobody chose would be in the wave, with an address and a place in every
   * netmap. Reproduced on 23.09.2026; the regression test sits in
   * test/machine-approval.test.ts.
   *
   * So the state change lives on the POST, where Lax already protects it, and
   * the one click this used to save is the thing that makes it safe.
   */
  app.get("/machine/authorize", async (c) => {
    const user = c.get("user");
    const requestId = c.req.query("request") ?? "";
    // The wave the device would like to go into, as the launcher said it. Only
    // a hint: it is carried through sign-in and the create form untouched, and
    // used below only if the user is a member there.
    const wanted = c.req.query("wave") || undefined;
    if (!user) {
      const next = encodeURIComponent(authorizePath(requestId, wanted));
      return c.redirect(config.webUrl ? `/login?next=${next}` : `/?next=${next}`);
    }

    const request = await loadPendingRequest(db, requestId);
    if (!request) {
      if (config.webUrl) return c.redirect("/devices/expired");
      const m = pageMessages(localeOf(c));
      return c.html(html`<h1>${m.requestExpired}</h1><p>${raw(m.runUpAgainHtml)}</p>`, 410);
    }

    // An open invitation for this account's verified address is *offered*
    // here, so the invited person need not have opened its link first (#202).
    // Offered, not taken: this is a GET, and a link anybody can produce --
    // with a `wave` of their choosing in it -- made a signed-in person a
    // member of that wave by being followed. Joining is the POST below, like
    // the approval itself and for the same reason.
    const candidates = await waveChoices(db, user.id);
    // An account can reach this before it has a network: signing in does not
    // make one any more. The form is where it comes from, and the device link
    // rides along so the approval finishes by itself afterwards.
    if (candidates.length === 0) return c.redirect(toWaveForm(request.id, wanted));
    return askForWave(c, user, request, candidates, wanted);
  });

  /**
   * Where the wave chooser posts, and what a client that posts the form hits.
   * Same effect as opening the link, with the picked wave alongside.
   */
  app.post("/machine/authorize", async (c) => {
    const user = c.get("user");
    if (!user) return c.json({ error: "unauthenticated" }, 401);

    const form = await c.req.formData();
    const request = await loadPendingRequest(db, String(form.get("request") ?? ""));
    if (!request) return c.json({ error: "request expired" }, 410);

    const picked = String(form.get("wave") ?? "") || undefined;
    // The invitation the page offered is taken now, with the form that says
    // so: for the wave that was picked, or -- with nothing picked and no wave
    // yet -- the one open invitation, which is not a choice. The wave itself
    // is then judged like any other (paused, device limit) by the approval.
    const member = await waveCandidates(db, user.id);
    if (picked ? !member.some((wave) => wave.id === picked) : member.length === 0) {
      await autoAcceptInvite(db, user.id, "device-approval", { wave: picked });
    }
    const approved = await approveRequest(db, user.id, request, picked, config.freeDeviceLimit);
    if (approved.kind === "none") return c.redirect(toWaveForm(request.id), 303);
    if (approved.kind === "choose") return askForWave(c, user, request, await waveChoices(db, user.id));
    if (approved.kind === "suspended") {
      // A page in the plain style, with the web app in front too: this is
      // where the browser lands, and the request stays pending for later.
      const m = pageMessages(localeOf(c));
      return c.html(html`<h1>${m.waveSuspended}</h1><p>${m.waveSuspendedBody(approved.waveName)}</p>`, 403);
    }
    if (approved.kind === "limit") {
      const m = pageMessages(localeOf(c));
      return c.html(
        html`<h1>${m.deviceLimit}</h1><p>${raw(linkUpgrade(Bun.escapeHTML(m.deviceLimitBody(approved.waveName, approved.limit, approved.used))))}</p>`,
        403,
      );
    }
    if (approved.kind === "key-in-use") {
      const m = pageMessages(localeOf(c));
      return c.html(html`<h1>${m.keyInUse}</h1><p>${m.keyInUseBody}</p>`, 409);
    }
    await audit(db, approved.waveId, userActor(user), {
      action: "device.approve",
      target: request.hostname,
      detail: { ipv4: approved.ipv4 },
    });
    await hub?.broadcast(approved.waveId);

    if (config.webUrl) {
      const query = new URLSearchParams({
        host: request.hostname,
        wave: approved.waveName,
        ip: approved.ipv4,
      });
      return c.redirect(`/devices/connected?${query}`, 303);
    }
    // The only success page there is, now that the GET above just asks. It
    // names the address because that is what the person goes on to use.
    const m = pageMessages(localeOf(c));
    return c.html(html`<h1>${m.connected(request.hostname)}</h1>
      <p>${raw(m.joinedAsHtml(approved.waveName, approved.ipv4))}</p>
      <p>${m.closeTab}</p>`);
  });

  /**
   * What the frontend's chooser needs to name the device and the waves. The
   * request id came out of the user's own terminal, but it is not a credential
   * for anyone else, so this is behind the session like the rest of /api.
   */
  app.get("/api/machine/requests/:id", async (c) => {
    const user = c.get("user");
    if (!user) return c.json({ error: "unauthenticated" }, 401);

    const request = await loadPendingRequest(db, c.req.param("id"));
    if (!request) return c.json({ error: "gone" }, 410);

    // The same list the plain page offers: the waves the user is in, then the
    // ones an open invitation would let them into. Reading it joins nothing.
    const choices = await waveChoices(db, user.id);
    return c.json({
      request: { id: request.id, hostname: request.hostname, os: request.os },
      waves: choices.map((wave) => ({
        id: wave.id,
        name: wave.name,
        dnsSuffix: wave.dnsSuffix,
        ...(wave.invited ? { invited: true } : {}),
      })),
    });
  });

  /**
   * The confirmation, and with several waves also the choice.
   *
   * One page for both, because the single-wave case is not a lesser version of
   * the other: it is the same decision with one option, and it is the case
   * that must not happen by itself. Splitting them would leave the ordinary
   * path -- one wave, one click -- as the one nobody looks at.
   */
  async function askForWave(
    c: Context<{ Variables: Vars }>,
    user: SessionUser,
    request: typeof authRequests.$inferSelect,
    candidates: { id: string; name: string; invited?: boolean }[],
    preferred?: string,
  ) {
    // A wave the user is not in -- or one that does not exist -- is dropped
    // without a word: the ordinary choice, no error, nothing to learn from it.
    const preselected = candidates.find((wave) => wave.id === preferred)?.id;
    if (config.webUrl) {
      const wave = preselected ? `&wave=${encodeURIComponent(preselected)}` : "";
      return c.redirect(`/devices/choose?request=${encodeURIComponent(request.id)}${wave}`, 303);
    }
    const m = pageMessages(localeOf(c));
    const only = candidates.length === 1 ? candidates[0] : undefined;
    const body = only
      ? html`<input type="hidden" name="wave" value="${only.id}" />
          <p>${raw(m.willJoinHtml(only.name))}</p>`
      : html`${candidates.map(
          (wave) => html`<label>
            <input type="radio" name="wave" value="${wave.id}" required ${wave.id === preselected ? raw("checked") : ""} />
            ${wave.name}${wave.invited ? ` ${m.invitedChoice}` : ""}
          </label><br />`,
        )}`;
    const title = only
      ? html`<h1>${m.addToWave(request.hostname)}</h1>`
      : html`<h1>${m.whichWave(request.hostname)}</h1>`;
    return c.html(html`${title}
      ${await plainLinkNotice(db, user, providers, m)}
      <form method="post" action="/machine/authorize">
        <input type="hidden" name="request" value="${request.id}" />
        ${body}
        <button type="submit">${m.addDevice}</button>
      </form>`);
  }

  return app;
}

/** The create form, with this device's link to come back to. */
const toWaveForm = (requestId: string, wave?: string): string =>
  `/waves/new?next=${encodeURIComponent(authorizePath(requestId, wave))}`;

/** The approval page's own address, with the wave hint if there is one. */
const authorizePath = (requestId: string, wave?: string): string =>
  `/machine/authorize?request=${requestId}${wave ? `&wave=${encodeURIComponent(wave)}` : ""}`;

async function loadPendingRequest(db: Database, requestId: string) {
  if (!requestId) return null;
  const rows = await db
    .select()
    .from(authRequests)
    .where(and(eq(authRequests.id, requestId), eq(authRequests.status, "pending")))
    .limit(1);
  const request = rows[0];
  if (!request || request.expiresAt.getTime() < Date.now()) return null;
  return request;
}

export type Approval =
  | { kind: "approved"; waveId: string; waveName: string; ipv4: string }
  /** The user is in several waves, so the device cannot be placed for them. */
  | { kind: "choose"; waves: { id: string; name: string }[] }
  | { kind: "none" }
  /** The wave is paused for billing; nobody new comes in until it is live again. */
  | { kind: "suspended"; waveName: string }
  /** The wave's free account holds as many devices as it may, and this one is new to it. */
  | { kind: "limit"; waveName: string; limit: number; used: number }
  /** Another device registered these WireGuard or disco keys since the request was made. */
  | { kind: "key-in-use" };

/** Thrown where a node would get keys that are another device's. */
export class KeyInUseError extends Error {
  constructor() {
    super("the node key or disco key belongs to another device");
  }
}

/**
 * Whether a different device on this server holds one of these keys.
 *
 * A peer is told apart by its WireGuard key and found by its disco key, so a
 * node that registered somebody else's would sit in the netmaps as them: the
 * victim's traffic would be offered to the wrong tunnel, and disco packets
 * are looked up by the sender's key alone. Asked server-wide and not per wave,
 * because through the shared pier the keys of two waves meet in one netmap.
 *
 * "Different" is another machine key. Every enrolment makes its own three
 * keys (apps/client/src/state.ts), so two waves never legitimately share one;
 * should a machine key ever sit in two waves with the same node key, that is
 * one device proving the same identity twice, and nobody is impersonated.
 *
 * No unique index stands behind this: two registrations at the same instant
 * with the same foreign key could both pass. The keys are public, so the one
 * who could race is the attacker against themselves.
 */
async function keyHeldByAnother(
  db: Pick<Database, "select">,
  device: { machineKey: string; nodeKey: string; discoKey: string },
): Promise<boolean> {
  const rows = await db
    .select({ id: nodes.id })
    .from(nodes)
    .where(
      and(
        ne(nodes.machineKey, device.machineKey),
        or(eq(nodes.nodeKey, device.nodeKey), eq(nodes.discoKey, device.discoKey)),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

/**
 * Creates the node in the wave the user picked and marks the request authorized.
 *
 * With one membership there is nothing to pick and nothing is asked -- that is
 * the ordinary case and what the end-to-end tests walk through. With several,
 * guessing is not an option: the wave decides the addresses, the DNS suffix and
 * who sees the device, and the browser is where the human is who knows.
 */
/**
 * The waves a device could go into: the ones its approver is in.
 *
 * Separate from approving because the page that asks has to list them without
 * changing anything -- that separation is the whole point of the GET/POST
 * split above.
 */
async function waveCandidates(db: Database, userId: string) {
  const membership = await db
    .select({ wave: waves })
    .from(waveMembers)
    .innerJoin(waves, eq(waves.id, waveMembers.waveId))
    .where(eq(waveMembers.userId, userId))
    .orderBy(asc(waveMembers.createdAt), asc(waves.name));
  return membership.map((row) => row.wave);
}

/**
 * What the approval page lists: the waves the user is in, and after them the
 * ones an open invitation for their verified address would let them into.
 * Only a list -- an invitation is taken when the form names its wave.
 */
async function waveChoices(db: Database, userId: string) {
  const member = await waveCandidates(db, userId);
  const invited = (await acceptableInvites(db, userId)).filter(
    (invite) => !member.some((wave) => wave.id === invite.waveId),
  );
  if (invited.length === 0) return member.map((wave) => ({ ...wave, invited: false }));
  const rows = await db
    .select()
    .from(waves)
    .where(
      inArray(
        waves.id,
        invited.map((invite) => invite.waveId),
      ),
    );
  return [
    ...member.map((wave) => ({ ...wave, invited: false })),
    ...invited.flatMap((invite) => {
      const wave = rows.find((row) => row.id === invite.waveId);
      return wave ? [{ ...wave, invited: true }] : [];
    }),
  ];
}

async function approveRequest(
  db: Database,
  userId: string,
  request: typeof authRequests.$inferSelect,
  waveId: string | undefined,
  deviceLimit: number,
): Promise<Approval> {
  const candidates = await waveCandidates(db, userId);
  if (candidates.length === 0) return { kind: "none" };

  const wave = waveId
    ? candidates.find((candidate) => candidate.id === waveId)
    : candidates.length === 1
      ? candidates[0]
      : undefined;
  // An unknown id is asked again rather than answered with the first wave: a
  // stale form must not put the device somewhere nobody chose.
  if (!wave) return { kind: "choose", waves: candidates.map((c) => ({ id: c.id, name: c.name })) };
  // Before an address is drawn: a device added to a paused wave would sit in
  // it with a place and no peers, and come alive on its own the day the
  // subscription does -- an approval nobody gave for that day.
  if (await isSuspended(db, wave.id)) return { kind: "suspended", waveName: wave.name };

  // A device that is already in this wave (a request for it can be pending
  // while the device joins by other means) gets its node back, not a second.
  const [already] = await db
    .select({ id: nodes.id })
    .from(nodes)
    .where(and(eq(nodes.waveId, wave.id), eq(nodes.machineKey, request.machineKey)))
    .limit(1);
  let nodeId: string;
  if (already) {
    nodeId = already.id;
    if (await keyHeldByAnother(db, request)) return { kind: "key-in-use" };
    await db
      .update(nodes)
      .set({ nodeKey: request.nodeKey, discoKey: request.discoKey, lastSeenAt: new Date() })
      .where(eq(nodes.id, nodeId));
  } else {
    try {
      nodeId = await createNode(db, { wave, userId, device: request, deviceLimit });
    } catch (error) {
      // The request stays pending: nothing was decided, and a place freed
      // later lets the same link finish.
      if (error instanceof DeviceLimitError)
        return { kind: "limit", waveName: wave.name, limit: error.limit, used: error.used };
      if (error instanceof KeyInUseError) return { kind: "key-in-use" };
      throw error;
    }
  }
  await db.update(authRequests).set({ status: "authorized", nodeId }).where(eq(authRequests.id, request.id));

  const rows = await db.select({ ipv4: nodes.ipv4 }).from(nodes).where(eq(nodes.id, nodeId)).limit(1);
  return { kind: "approved", waveId: wave.id, waveName: wave.name, ipv4: rows[0]?.ipv4 ?? "" };
}

/** What a device is, whichever way it got approved. */
interface DeviceFacts {
  machineKey: string;
  nodeKey: string;
  discoKey: string;
  hostname: string;
  os: "linux" | "darwin" | "windows" | "other";
}

/**
 * Gives a device its place in the wave: one free address, one free name.
 *
 * Both are drawn against the devices *and* the services, because the two share
 * one numbering and one namespace -- `syncServices()` allocates the same way
 * from the other side. A device handed an address a service already answers for
 * would land in some connector's `allowedIps` as well, and the route for it
 * would collide with the host route the device puts on its own interface: a
 * tunnel that comes up everywhere except for that one address.
 *
 * The wave row is locked for the same reason it is locked there: two
 * registrations at once would otherwise read the same free address. The unique
 * index on (wave, ipv4) would catch that pair, but nothing catches a device and
 * a service racing across the two tables.
 */
async function createNode(
  db: Database,
  input: {
    wave: typeof waves.$inferSelect;
    userId: string;
    device: DeviceFacts;
    /** Tags the device starts with; only a pre-auth key issued with them has any. */
    tags?: string[];
    /** Distinct devices a free hosted account may hold. */
    deviceLimit: number;
  },
): Promise<string> {
  return db.transaction(async (tx) => {
    await tx.select().from(waves).where(eq(waves.id, input.wave.id)).limit(1).for("update");

    // The one place every way of getting a node goes through (pre-auth key,
    // browser approval; the connector enrols with a key). Throws
    // DeviceLimitError, which rolls this transaction back with nothing in it.
    await ensureDeviceSlot(tx, {
      waveId: input.wave.id,
      machineKey: input.device.machineKey,
      limit: input.deviceLimit,
    });

    // Under the wave lock, so two devices racing into this wave with the same
    // key cannot both find it free. A browser approval comes by here minutes
    // after the request was made, and the keys may have been taken since.
    if (await keyHeldByAnother(tx, input.device)) throw new KeyInUseError();

    const siblings = await tx
      .select({ ipv4: nodes.ipv4, hostname: nodes.hostname })
      .from(nodes)
      .where(eq(nodes.waveId, input.wave.id));
    const services = await tx
      .select({ ipv4: waveServices.ipv4, name: waveServices.name })
      .from(waveServices)
      .where(eq(waveServices.waveId, input.wave.id));

    const ipv4 = allocateIpv4(input.wave.ipv4Prefix, [
      ...siblings.map((s) => s.ipv4),
      ...services.map((s) => s.ipv4),
    ]);
    const hostname = uniqueHostname(input.device.hostname, [
      ...siblings.map((s) => s.hostname),
      ...services.map((s) => s.name),
    ]);
    const nodeId = newId("n");

    await tx.insert(nodes).values({
      id: nodeId,
      waveId: input.wave.id,
      userId: input.userId,
      machineKey: input.device.machineKey,
      nodeKey: input.device.nodeKey,
      discoKey: input.device.discoKey,
      hostname,
      os: input.device.os,
      tags: input.tags ?? [],
      ipv4,
      ipv6: ipv6ForIpv4(input.wave.ipv6Prefix, input.wave.ipv4Prefix, ipv4),
      keyExpiresAt: new Date(Date.now() + NODE_KEY_TTL_MS),
    });
    await tx
      .update(waves)
      .set({ netmapVersion: sql`${waves.netmapVersion} + 1` })
      .where(eq(waves.id, input.wave.id));
    return nodeId;
  });
}
