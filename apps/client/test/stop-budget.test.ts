import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { STOP_DEADLINE_MS, STOP_WAIT_MS } from "../src/engine.ts";
import { STOP_TIMEOUT_SECONDS, systemdService } from "../src/install.ts";
import { XTABLES_WAIT_SECONDS } from "../src/netfilter.ts";
import { UAPI_TIMEOUT_MS } from "../src/wgctl.ts";

/**
 * A daemon killed while it is still shutting forwarding leaves the gate open and
 * the peers in place. What a service manager gives it to stop has to cover its
 * own worst case, and the two live in different files.
 */

// A stop stays at the gate until its deadline, however many calls one try takes
// -- with the INPUT fallback and a lock held between them it can be far more
// than the deadline, and is then left there. What may still follow is one
// removal of the peers that began just before it: the device read and written.
const removing = (2 * UAPI_TIMEOUT_MS) / 1000;
const worstCase = STOP_DEADLINE_MS / 1000 + removing;
// What is not part of that sum: names taken back, sockets closed, the exit.
const MARGIN_SECONDS = 15;

// One try against a held lock: each family's first listing waits, and fails.
const heldTry = 2 * XTABLES_WAIT_SECONDS;

describe("the time the daemon is given to stop", () => {
  test("leaves several tries at a held lock after the wait for a netmap", () => {
    expect(STOP_DEADLINE_MS / 1000).toBeGreaterThanOrEqual(STOP_WAIT_MS / 1000 + 4 * heldTry);
  });

  test("in deploy/synology covers the deadline and the last removal of the peers", () => {
    const compose = readFileSync(
      join(import.meta.dir, "../../../deploy/synology/docker-compose.yml"),
      "utf8",
    );
    const daemon = /\n {2}daemon:\n([\s\S]*?)\n {2}\w+:\n/.exec(compose)?.[1] ?? "";
    const grace = Number(/stop_grace_period: (\d+)s/.exec(daemon)?.[1]);
    expect(grace).toBeGreaterThanOrEqual(worstCase + MARGIN_SECONDS);
  });

  test("in the systemd unit covers the same", () => {
    const unit = systemdService("/usr/local/bin/wave");
    const service = /\n\[Service\]\n([\s\S]*?)\n\[/.exec(unit)?.[1] ?? "";
    expect(Number(/^TimeoutStopSec=(\d+)$/m.exec(service)?.[1])).toBe(STOP_TIMEOUT_SECONDS);
    expect(STOP_TIMEOUT_SECONDS).toBeGreaterThanOrEqual(worstCase + MARGIN_SECONDS);
  });
});
