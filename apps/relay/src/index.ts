import { relayLimitsFromEnv, startRelayServer } from "./relay-server.ts";
import { startStunServer } from "./stun-server.ts";

/**
 * One process, two jobs: tell nodes how they look from outside (STUN, UDP) and
 * forward packets for those that cannot reach each other directly (relay, WS).
 * Both are pure infrastructure -- neither can read what it carries.
 */
// One request must not be able to end the process for everyone else. Handlers
// catch what they expect; this is for what they did not -- logged, so it gets
// fixed, and survived, because the alternative is an outage anyone can cause.
process.on("uncaughtException", (error) => console.error("uncaught exception:", error));
process.on("unhandledRejection", (reason) => console.error("unhandled rejection:", reason));

const stunPort = Number(process.env.WAVE_STUN_PORT ?? 3478);
const relayPort = Number(process.env.WAVE_RELAY_PORT ?? 3479);
const hostname = process.env.WAVE_RELAY_HOST ?? "0.0.0.0";

const stun = await startStunServer({ port: stunPort, hostname, log: console.log });
const relay = await startRelayServer({
  port: relayPort,
  hostname,
  log: console.log,
  // The ceilings and their WAVE_RELAY_* variables are described at RelayLimits.
  limits: relayLimitsFromEnv(),
});

console.log(`relay ${relay.publicKey} ready (stun ${stun.port}/udp, relay ${relay.port}/tcp)`);
