import { createApp } from "./app.ts";
import { createProviders } from "./auth/providers.ts";
import { createDb } from "./db/client.ts";
import { loadConfig } from "./env.ts";
import { resolveSigningKey } from "./netmap/signing-key.ts";

// One request must not be able to end the process for everyone else. Handlers
// catch what they expect; this is for what they did not -- logged, so it gets
// fixed, and survived, because the alternative is an outage anyone can cause.
process.on("uncaughtException", (error) => console.error("uncaught exception:", error));
process.on("unhandledRejection", (reason) => console.error("unhandled rejection:", reason));

const config = loadConfig();
const { db } = createDb(config.databaseUrl);
const providers = createProviders(config);
const signingKey = resolveSigningKey(config);

// Said once, at start: behind a proxy and without this, every client is the
// proxy as far as the throttles are concerned (net/peer.ts).
if (config.env === "production" && config.trustedProxies.length === 0) {
  console.warn(
    "WAVE_TRUSTED_PROXIES is not set: if a reverse proxy stands in front of this server, all clients count as " +
      "one source for the sign-in and sign-up limits",
  );
}

if (providers.size === 0) {
  console.warn("no login providers configured — set GOOGLE_CLIENT_ID/SECRET or WAVE_DEV_AUTH=1");
}

const app = createApp({ db, config, providers, signingKey });
app.releases.start();

// Only a server that sells waves has ended ones to clear away. Hourly is far
// finer than a retention counted in days, and once at start catches up on
// whatever came due while the server was down.
if (config.billing) {
  console.log(`billing: on, ended waves are deleted after ${config.billing.retentionDays} days`);
  const sweep = () =>
    app.sweepBilling().catch((error) => console.error(`billing: sweep failed: ${(error as Error).message}`));
  void sweep();
  setInterval(sweep, 60 * 60 * 1000);
}
const server = Bun.serve({
  port: config.port,
  hostname: process.env.WAVE_HOST ?? "0.0.0.0",
  fetch: app.fetch,
  websocket: app.websocket,
});
console.log(
  `control server on ${config.baseUrl} (listening on :${server.port}, providers: ${[...providers.keys()].join(", ") || "none"})`,
);
