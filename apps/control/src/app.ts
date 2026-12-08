import { createMemoryNonceStore } from "@wave/crypto";
import { and, eq } from "drizzle-orm";
import { type Context, Hono } from "hono";
import { deleteCookie, getCookie } from "hono/cookie";
import { html, raw } from "hono/html";
import { proxy } from "hono/proxy";
import {
  beginProviderFlow,
  FLOW_COOKIE,
  isLinkFlow,
  NEXT_COOKIE,
  STATE_COOKIE,
  VERIFIER_COOKIE,
} from "./auth/flow.ts";
import { resolveUser } from "./auth/identity.ts";
import { LoginThrottle } from "./auth/password.ts";
import type { OAuthProvider } from "./auth/providers.ts";
import {
  clearSessionCookie,
  createSession,
  destroySession,
  lookupSession,
  readSessionCookie,
  type SessionUser,
  setSessionCookie,
} from "./auth/session.ts";
import { creationPolicyOf, waveCreationDenial } from "./billing/free-account.ts";
import { freeLimitsOf } from "./billing/plan.ts";
import { sweepEndedWaves } from "./billing/subscriptions.ts";
import { accountOverviewOf } from "./billing/usage.ts";
import { CertificateService } from "./certs/issue.ts";
import type { Database } from "./db/client.ts";
import { waveMembers, waves } from "./db/schema.ts";
import type { Config } from "./env.ts";
import { localeOf } from "./i18n.ts";
import { createSmtpMailer, type Mailer } from "./mail.ts";
import { isWithin } from "./net/addressing.ts";
import type { NodeChangeLimiter } from "./net/node-changes.ts";
import { clientAddress, forwardedClient, peerAddress } from "./net/peer.ts";
import { sameOrigin } from "./net/same-origin.ts";
import type { SigningKey } from "./netmap/build.ts";
import { accountRoutes } from "./routes/account.ts";
import { accountLinkRoutes, accountView } from "./routes/account-link.ts";
import { billingRoutes } from "./routes/billing.ts";
import { certRoutes } from "./routes/cert.ts";
import { controlWebsocket, NetmapHub } from "./routes/control-ws.ts";
import { DeviceFeed, deviceFeedRoutes } from "./routes/device-feed.ts";
import { machineRoutes } from "./routes/machine.ts";
import { managementApiRoutes } from "./routes/management-api.ts";
import { pageMessages } from "./routes/messages.ts";
import { safeNext } from "./routes/next.ts";
import { passwordRoutes } from "./routes/password.ts";
import { passwordResetOffered, passwordResetRoutes, type ResetThrottles } from "./routes/password-reset.ts";
import { pierRoutes } from "./routes/piers.ts";
import { serverApiRoutes } from "./routes/server-api.ts";
import { serviceRoutes } from "./routes/services.ts";
import { passwordSignupOffered, type SignupThrottles, signupRoutes } from "./routes/signup.ts";
import { updateRoutes } from "./routes/update.ts";
import { type CreationThrottles, waveRoutes } from "./routes/waves.ts";
import { websocket } from "./routes/ws.ts";
import { ReleaseFeed } from "./updates/releases.ts";
import { listDevices } from "./waves/devices.ts";
import { autoAcceptOnLogin, invitesFor } from "./waves/invites.ts";
import { wavesOf } from "./waves/members.ts";
import { suggestWave, waveSetup } from "./waves/provision.ts";
import { sweepServerWaves } from "./waves/server-waves.ts";
import type { TokenRateLimit } from "./waves/service-tokens.ts";

export interface AppDeps {
  db: Database;
  config: Config;
  providers: Map<string, OAuthProvider>;
  signingKey: SigningKey;
  /** How the frontend is reached. Only the tests ever replace it. */
  webFetch?: typeof fetch;
  /**
   * Certificates, if this server issues them. Built here by default; the tests
   * pass one whose CA and DNS provider are fakes they can look inside.
   */
  certs?: CertificateService;
  /**
   * Where client updates come from (D13). Built from the config by default;
   * the tests pass one that reads a fake GitHub. Not started here -- index.ts
   * does that, so a test app never polls anything on its own.
   */
  releases?: ReleaseFeed;
  /** How the DNS providers are reached when the pier's record goes. Only the tests replace it. */
  dnsFetch?: typeof fetch;
  /** Throttles for creating waves on a hosted server (ticket #117). Only the tests replace them. */
  creationThrottles?: CreationThrottles;
  /** Rate limit of the management API per service token (ticket #191). Only the tests replace it. */
  apiRateLimit?: TokenRateLimit;
  /** Rate limit of the operator API per server token (ticket #201). Only the tests replace it. */
  serverApiRateLimit?: TokenRateLimit;
  /** How often one node may make its wave rebuild netmaps. Only the tests replace it. */
  nodeChanges?: NodeChangeLimiter;
  /** Where an operator API request came from; tests have no socket. Only the tests replace it. */
  serverApiClientOf?: (c: Context) => string | undefined;
  /**
   * How mail goes out (ticket #150). Built from WAVE_SMTP_URL by default; the
   * tests pass a sink. Without either, the password registration does not exist.
   */
  mailer?: Mailer;
  /** Throttles of the password registration. Only the tests replace them. */
  signupThrottles?: SignupThrottles;
  /** Throttles of "forgot password" (ticket #159). Only the tests replace them. */
  resetThrottles?: ResetThrottles;
  /** The least a reset request takes (ms); the tests set it to 0. */
  resetMinDurationMs?: number;
}

type Vars = { user: SessionUser | null };

/** Length-safe constant-time comparison for the OAuth state parameter. */
function sameToken(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

export function createApp({
  db,
  config,
  providers,
  signingKey,
  webFetch,
  certs,
  releases,
  dnsFetch,
  creationThrottles,
  apiRateLimit,
  serverApiRateLimit,
  serverApiClientOf,
  nodeChanges,
  mailer: givenMailer,
  signupThrottles,
  resetThrottles,
  resetMinDurationMs,
}: AppDeps) {
  const app = new Hono<{ Variables: Vars }>();
  const mailer = givenMailer ?? (config.smtp ? createSmtpMailer(config.smtp) : undefined);

  /**
   * The development login trusts whatever address is typed into it, so on a
   * publicly bound server it is a way into the network. Restricting it to
   * named ranges keeps it usable from a trusted network while the node API,
   * which authenticates with machine keys, stays reachable from anywhere.
   *
   * The peer address comes from the socket, never from a header: a forwarded-
   * for header is attacker-controlled unless a trusted proxy sets it.
   */
  // First of all: who this is from. Everything below that counts per source
  // or records an address reads it from here (net/peer.ts).
  app.use("*", async (c, next) => {
    c.set(
      "clientAddress" as never,
      forwardedClient(peerAddress(c), c.req.header("x-forwarded-for"), config.trustedProxies) as never,
    );
    await next();
  });

  app.use("/auth/dev/*", async (c, next) => {
    if (config.devAuthFrom.length === 0) return next();
    // No socket address means no way to check, so the restriction holds.
    if (!isWithin(clientAddress(c) ?? "", config.devAuthFrom)) {
      // Same answer as an unknown provider: no hint that it exists.
      return c.json({ error: "unknown provider" }, 404);
    }
    return next();
  });

  app.use("*", async (c, next) => {
    const token = readSessionCookie(c);
    c.set("user", token ? await lookupSession(db, token) : null);
    await next();
  });

  /**
   * Nothing that changes state is taken from another site's page.
   *
   * The forms here are plain POSTs, and what kept a foreign form out was
   * `SameSite=Lax` on the session cookie alone. That does not hold against a
   * page on the same registrable domain -- a device of the wave with a name
   * under it, say -- which could post "make me an admin" with an owner's
   * cookies, and it never covered the sign-in: a foreign page could sign a
   * browser into an account of its own choosing. The live device list is in
   * here too, a websocket that authenticates with the cookie.
   *
   * Machines, the management API and the billing API send neither header and
   * are not judged by this; they prove themselves with a signature or a token.
   */
  app.use("*", async (c, next) => {
    const method = c.req.method;
    const upgrade = c.req.header("upgrade")?.toLowerCase() === "websocket";
    const safe = method === "GET" || method === "HEAD" || method === "OPTIONS";
    if (safe && !upgrade) return next();
    if (sameOrigin(c, config.baseUrl, { strictOrigin: config.env === "production" })) return next();
    return c.json({ error: "this request did not come from this server's own pages" }, 403);
  });

  app.get("/healthz", (c) => c.json({ ok: true }));

  // One count of wrong passwords and wrong codes, for the sign-in and for the
  // guided account link alike: a guess at an account is a guess wherever it
  // is made, and two counters would double what an attacker gets.
  const throttle = new LoginThrottle();
  const codeThrottle = new LoginThrottle(10);
  app.route(
    "/",
    passwordRoutes({ db, config, throttle, codeThrottle, passwordReset: passwordResetOffered(mailer) }),
  );

  const hub = new NetmapHub(db, signingKey, config.relays, config.sharedPier?.domain, config.pqHandshake);
  if (nodeChanges) hub.changes = nodeChanges;
  app.route("/", accountRoutes({ db, hub, config, dnsFetch }));
  // The same events, told to the other audience: nodes get a signed netmap,
  // browsers get the device list they are rendering.
  const feed = new DeviceFeed(db, hub);
  hub.onChange((waveId) => feed.changed(waveId));
  const links = accountLinkRoutes({ db, config, providers, hub, throttle, codeThrottle });
  app.route("/", links);
  const updates =
    releases ??
    new ReleaseFeed({
      repo: config.updates.repo,
      token: config.updates.githubToken,
      channels: config.updates.channels,
    });
  // A new release reaches every connected device at once; each one picks its
  // own moment to install it.
  updates.onChange(() => hub.offerUpdates(updates));
  app.route("/", controlWebsocket({ db, hub, releases: updates }));
  app.route("/", deviceFeedRoutes({ db, feed }));
  // One nonce store for every node-facing route: a signature is bound to its
  // path, so sharing it costs nothing and keeps the replay window in one place.
  const nonces = createMemoryNonceStore();
  app.route("/", machineRoutes({ db, config, signingKey, hub, providers, nonces, dnsFetch }));
  app.route("/", certRoutes({ db, certs: certs ?? new CertificateService({ db, config }), nonces }));
  app.route("/", serviceRoutes({ db, hub, nonces }));
  app.route(
    "/",
    pierRoutes({
      db,
      hub,
      nonces,
      sharedPier: config.sharedPier,
      dnsSecret: config.dnsSecret,
      http: dnsFetch,
    }),
  );
  app.route("/", updateRoutes({ db, releases: updates, nonces }));
  app.route("/", waveRoutes({ db, config, hub, providers, dnsFetch, creationThrottles }));
  app.route("/", managementApiRoutes({ db, config, hub, dnsFetch, rateLimit: apiRateLimit }));
  app.route(
    "/",
    serverApiRoutes({ db, config, hub, rateLimit: serverApiRateLimit, clientOf: serverApiClientOf }),
  );
  app.route("/", billingRoutes({ db, config, hub }));

  /**
   * Deletes the waves whose subscription ended past the retention, and cuts
   * their devices off the way the owner's delete button does. index.ts runs it
   * on a timer; a test calls it with the clock it wants.
   */
  const sweepBilling = async (now: Date = new Date()): Promise<number> => {
    const deleted = await sweepEndedWaves(db, now, {
      db,
      dnsSecret: config.dnsSecret,
      sharedPier: config.sharedPier,
      http: dnsFetch,
    });
    // The waves of the operator API (ticket #201) follow the same schedule.
    const serverDeleted = await sweepServerWaves(db, now, {
      db,
      dnsSecret: config.dnsSecret,
      sharedPier: config.sharedPier,
      http: dnsFetch,
    });
    for (const wave of [...deleted, ...serverDeleted]) {
      for (const nodeId of wave.nodeIds) hub.disconnect(wave.waveId, nodeId, "node-removed");
    }
    return deleted.length + serverDeleted.length;
  };

  // Without a frontend this server is its own, deliberately plain, UI. With
  // one, "/" belongs to the frontend and falls through to the proxy below.
  if (!config.webUrl) {
    app.get("/", async (c) => {
      const m = pageMessages(localeOf(c));
      const user = c.get("user");
      if (!user) {
        const next = safeNext(c.req.query("next"));
        const suffix = next ? `?next=${encodeURIComponent(next)}` : "";
        const links = [
          html`<li><a href="/auth/password/login${suffix}">${m.signInWithPassword}</a></li>`,
          ...[...providers.values()].map(
            (p) => html`<li><a href="/auth/${p.id}/start${suffix}">${m.signInWith(p.label)}</a></li>`,
          ),
        ];
        // The way to a first account, only where the operator opened it (#147).
        const signup = config.signupEnabled ? html`<p><a href="/signup">${m.createAccount}</a></p>` : "";
        return c.html(html`<h1>wave-mesh</h1><ul>${links}</ul>${signup}`);
      }
      const membership = await db
        .select({ name: waves.name, dnsSuffix: waves.dnsSuffix })
        .from(waveMembers)
        .innerJoin(waves, eq(waves.id, waveMembers.waveId))
        .where(eq(waveMembers.userId, user.id));
      const rows = membership.map((w) => html`<li>${w.name} — <code>${w.dnsSuffix}</code></li>`);
      const { linkable } = await accountView(db, user, providers);
      // Nothing to show is the state of a fresh account: it has no network
      // until its owner makes one, and this is the only way there.
      const body = membership.length > 0 ? html`<ul>${rows}</ul>` : html`<p>${raw(m.noWaveYetHtml)}</p>`;
      return c.html(html`<h1>wave-mesh</h1>
        <p>${m.signedInAs(user.email ?? user.name ?? user.id)}</p>
        ${linkable ? html`<p><a href="/account/link">${m.linkTitle}</a></p>` : ""}
        ${body}
        <form method="post" action="/auth/logout"><button type="submit">${m.logOut}</button></form>`);
    });
  }

  // The sign-up page and its registration with email and password (#147, #150).
  // With a frontend the proxy takes the page requests to the pages there, which
  // ask /api/auth/providers whether sign-up is on and whether the form is. Off,
  // the page does not exist -- 404, like any other address nobody serves --
  // and neither do the two endpoints behind the form.
  app.route("/", signupRoutes({ db, config, providers, mailer, throttles: signupThrottles }));

  // "Forgot password" (#159): a mailed one-time link to choose a new password.
  // Not there -- 404 -- without a mailer, whatever WAVE_SIGNUP_ENABLED says.
  app.route(
    "/",
    passwordResetRoutes({ db, config, mailer, throttles: resetThrottles, minDurationMs: resetMinDurationMs }),
  );

  // Whether a user may create a wave is decided per user, in one place, and every
  // answer below -- /api/me, the login redirect -- takes it from there (ticket #117).
  const creationPolicy = creationPolicyOf(config);
  const denialOf = (userId: string) => waveCreationDenial(db, creationPolicy, userId);

  app.get("/api/me", async (c) => {
    const user = c.get("user");
    if (!user) return c.json({ error: "unauthenticated" }, 401);
    const denial = await denialOf(user.id);
    return c.json({
      user: { id: user.id, email: user.email, emailVerified: user.emailVerified, name: user.name },
      // Which logins this account has, and whether the guided link of a split-off
      // account is on offer (a provider that did not vouch for the address).
      //
      // On a hosted server it also carries the customer account's plan, limits,
      // usage and overhang (ticket #117): what the owner holds against what the
      // plan allows. Absent on a self-hosted server.
      account: {
        ...(await accountView(db, user, providers)),
        ...(creationPolicy.hosted ? await accountOverviewOf(db, user.id, creationPolicy.limits) : {}),
      },
      waves: await wavesOf(db, user.id),
      // Why an account can sit here without a wave of its own: it was invited
      // into someone else's and has not opened the link yet. Without this the
      // empty dashboard would claim a wave appears on first login.
      invites: (await invitesFor(db, user.email)).map((invite) => ({
        wave: invite.waveName,
        role: invite.role,
        invitedBy: invite.invitedBy,
        expiresAt: invite.expiresAt,
      })),
      // What the create form starts with, so the frontend never has to invent
      // a name or guess what the placeholder domain is called.
      suggestion: suggestWave(user.email ?? user.name),
      // False where this user may not create one: the frontend then explains
      // instead of offering a form whose POST would be refused anyway. The code
      // says why (`placeholder`, `unverified-email`, `email-domain`, `wave-limit`).
      canCreateWave: denial === null,
      waveCreation: { allowed: denial === null, reason: denial, limit: creationPolicy.limits.waves },
    });
  });

  /** What the login page has to offer besides the password form. */
  app.get("/api/auth/providers", (c) =>
    c.json({
      providers: [...providers.keys()],
      // Whether /signup exists (ticket #147). An older server leaves the field
      // out, and a frontend reads a missing field as off. When on, the plan
      // limits ride along so the page never states a number of its own.
      signup: config.signupEnabled,
      // Whether the form for email and password is on offer (ticket #150):
      // sign-up is on and the server can send the confirmation mail. Without
      // that no address can be confirmed, so there is no registration at all.
      passwordSignup: passwordSignupOffered(config, mailer),
      // Whether "forgot password" exists (ticket #159): the server can send
      // mail. A missing field is off, for the frontend and for an older server.
      passwordReset: passwordResetOffered(mailer),
      ...(config.signupEnabled ? { freePlan: freeLimitsOf(config) } : {}),
      // Beside the ids rather than instead of them: an older frontend reads
      // only the list. An OIDC provider is named by whoever set it up.
      labels: Object.fromEntries([...providers.values()].map((p) => [p.id, p.label])),
    }),
  );

  app.get("/api/waves/:id/nodes", async (c) => {
    const user = c.get("user");
    if (!user) return c.json({ error: "unauthenticated" }, 401);

    const waveId = c.req.param("id");
    const member = await db
      .select({ waveId: waveMembers.waveId })
      .from(waveMembers)
      .where(and(eq(waveMembers.waveId, waveId), eq(waveMembers.userId, user.id)))
      .limit(1);
    // Same answer as a wave that does not exist: who is a member is not public.
    if (member.length === 0) return c.json({ error: "unknown wave" }, 404);

    // The same list the feed pushes on every change, built in one place so a
    // page and its updates cannot disagree.
    return c.json({ nodes: await listDevices(db, waveId, hub.onlineNodeIds(waveId)) });
  });

  app.get("/auth/:provider/start", async (c) => {
    const provider = providers.get(c.req.param("provider"));
    if (!provider) return c.json({ error: "unknown provider" }, 404);

    let target: URL;
    try {
      target = await beginProviderFlow(c, config, provider, { next: safeNext(c.req.query("next")) });
    } catch (error) {
      // The provider is down or misconfigured. Said here, where someone is
      // looking, rather than as a redirect into nowhere.
      console.error(
        `auth: ${provider.id} could not start: ${error instanceof Error ? error.message : error}`,
      );
      return c.json({ error: "identity provider unavailable" }, 502);
    }
    return c.redirect(target.toString());
  });

  // Stand-in for a provider's consent screen; only mounted when dev auth is on.
  app.get("/auth/dev/login", (c) => {
    if (!providers.has("dev")) return c.json({ error: "unknown provider" }, 404);
    const state = c.req.query("state") ?? "";
    const m = pageMessages(localeOf(c));
    return c.html(html`<h1>${m.devLogin}</h1>
      <form method="get" action="/auth/dev/callback">
        <input type="hidden" name="state" value="${state}" />
        <input type="email" name="code" placeholder="you@example.com" required />
        <button type="submit">${m.signIn}</button>
      </form>`);
  });

  app.get("/auth/:provider/callback", async (c) => {
    const providerId = c.req.param("provider");
    const provider = providers.get(providerId);
    if (!provider) return c.json({ error: "unknown provider" }, 404);

    const code = c.req.query("code");
    const state = c.req.query("state");
    const expectedState = getCookie(c, STATE_COOKIE);
    const verifier = getCookie(c, VERIFIER_COOKIE) ?? "";
    const flow = getCookie(c, FLOW_COOKIE);
    deleteCookie(c, FLOW_COOKIE, { path: "/auth" });
    deleteCookie(c, STATE_COOKIE, { path: "/auth" });
    deleteCookie(c, VERIFIER_COOKIE, { path: "/auth" });

    if (!code) return c.json({ error: "missing code" }, 400);
    if (!sameToken(state, expectedState)) return c.json({ error: "state mismatch" }, 400);
    if (provider.usesPkce && !verifier) return c.json({ error: "missing PKCE verifier" }, 400);

    let claims: Awaited<ReturnType<OAuthProvider["fetchClaims"]>>;
    try {
      claims = await provider.fetchClaims(code, verifier);
    } catch (err) {
      const message = err instanceof Error ? err.message : "authorization failed";
      return c.json({ error: "authorization failed", detail: message }, 400);
    }

    // The guided account link is not a sign-in: its two logins only prove
    // something about the session that is already there, and neither makes
    // an account nor a session of its own.
    if (isLinkFlow(flow)) return links.callback(c, flow, providerId, claims);

    const { userId } = await resolveUser(db, claims);
    await autoAcceptOnLogin(db, userId);
    const setup = await waveSetup(db, userId, claims.email, (await denialOf(userId)) === null);

    const { token, expiresAt } = await createSession(db, userId, {
      userAgent: c.req.header("user-agent") ?? null,
      ip: clientAddress(c) ?? null,
    });
    setSessionCookie(c, config, token, expiresAt);

    const next = safeNext(getCookie(c, NEXT_COOKIE));
    deleteCookie(c, NEXT_COOKIE, { path: "/" });

    // Signing in no longer conjures a network. The suffix every device name
    // hangs under is the owner's to choose, and a wave nobody asked for is
    // exactly what the invitation rule exists to prevent -- so a first login
    // lands on the form, carrying whatever it was on its way to. Without the
    // detour that destination could not work anyway: approving a device needs
    // a wave to put it in. Where nobody may create one (`closed`), the same
    // page says so instead of showing the form.
    if (setup.state !== "ready") {
      const query = next ? `?next=${encodeURIComponent(next)}` : "";
      return c.redirect(`/waves/new${query}`);
    }
    return c.redirect(next ?? "/");
  });

  app.post("/auth/logout", async (c) => {
    const token = readSessionCookie(c);
    if (token) await destroySession(db, token);
    clearSessionCookie(c);
    return c.redirect("/");
  });

  /**
   * Everything this server does not own itself is the frontend's. It stays a
   * plain request proxy: a WebSocket cannot be upgraded through `fetch`, which
   * is why every socket route -- `/v1/control` -- lives here and not there.
   */
  if (config.webUrl) {
    const frontend = new URL(config.webUrl);
    app.all("*", async (c) => {
      const target = new URL(c.req.url);
      target.protocol = frontend.protocol;
      target.host = frontend.host;
      try {
        return await proxy(target, {
          raw: c.req.raw,
          customFetch: webFetch,
          // Redirects belong to the browser. Following them here would leave
          // it on the old address showing the new page.
          redirect: "manual",
          headers: {
            ...c.req.header(),
            // The frontend sees our loopback socket, not the browser's; these
            // are the only way it can build a correct absolute link.
            "x-forwarded-host": c.req.header("host"),
            "x-forwarded-proto": new URL(config.baseUrl).protocol.replace(":", ""),
          },
        });
      } catch (err) {
        // Say which half is down. The node API above is unaffected either way.
        console.error(`frontend at ${config.webUrl} is unreachable:`, err);
        return c.text("frontend unavailable", 502);
      }
    });
  }

  return Object.assign(app, { websocket, hub, feed, releases: updates, sweepBilling });
}
