import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { STOP_WAIT_MS } from "../src/engine.ts";
import { XTABLES_WAIT_SECONDS } from "../src/netfilter.ts";

/**
 * A container killed while the daemon is still shutting forwarding leaves the
 * gate open. The compose file's grace period has to cover the daemon's own
 * worst case, and the two live in different files.
 */
describe("the time deploy/synology gives the daemon to stop", () => {
  test("covers both waits and both times the gate is shut behind a held lock", () => {
    const compose = readFileSync(
      join(import.meta.dir, "../../../deploy/synology/docker-compose.yml"),
      "utf8",
    );
    const daemon = /\n {2}daemon:\n([\s\S]*?)\n {2}\w+:\n/.exec(compose)?.[1] ?? "";
    const grace = Number(/stop_grace_period: (\d+)s/.exec(daemon)?.[1]);
    // One shutting: two families, each a listing and a restore that wait for the lock.
    const shutting = 2 * 2 * XTABLES_WAIT_SECONDS;
    expect(grace).toBeGreaterThanOrEqual((2 * STOP_WAIT_MS) / 1000 + 2 * shutting);
  });
});
