import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { STOP_DEADLINE_MS, STOP_WAIT_MS } from "../src/engine.ts";
import { STOP_TIMEOUT_SECONDS, systemdService } from "../src/install.ts";
import { XTABLES_WAIT_SECONDS } from "../src/netfilter.ts";
import { UAPI_TIMEOUT_MS } from "../src/wgctl.ts";

/**
 * @t172 The time a container is given to stop must cover the worst case of
 * Tunnel.stop(): that is what keeps the gate from being left open by a kill.
 */

/** Tunnels of one daemon that are stopped one after the other. */
const TUNNELS = 3;
/** What is left for the DNS revert, the sockets and the container runtime. */
const RESERVE_S = 30;

// Where the gate cannot be shut: the device is read and the peers are removed.
const removal = (2 * UAPI_TIMEOUT_MS) / 1000;

const perTunnel = {
  // Everything a stop tries, each try cut off where the deadline passes.
  deadline: STOP_DEADLINE_MS / 1000,
  // One removal of the peers may begin just before it, and runs to its end.
  removal,
};

/** What has to fit into the deadline for the retry to be worth anything. */
// Per family: list, then write; on a kernel without conntrack both again.
const gate = 2 * 4 * XTABLES_WAIT_SECONDS;
// iptables and ip6tables not remembered yet: one call each waits for the lock.
const detect = 2 * XTABLES_WAIT_SECONDS;
const worstCaseS = Object.values(perTunnel).reduce((a, b) => a + b, 0) * TUNNELS + RESERVE_S;

const compose = readFileSync(new URL("../../../deploy/synology/docker-compose.yml", import.meta.url), "utf8");

/** The text of one service: from its key to the next key at the same indent. */
const service = (name: string): string => {
  const start = compose.search(new RegExp(`^  ${name}:`, "m"));
  expect(start).toBeGreaterThanOrEqual(0);
  const rest = compose.slice(start + 1);
  const next = rest.search(/^ {2}[a-z][\w-]*:/m);
  return next < 0 ? rest : rest.slice(0, next);
};

describe("@t172 stopping the daemon in deploy/synology", () => {
  test("the worst case adds up as the compose file says", () => {
    expect(perTunnel).toEqual({ deadline: 204, removal: 4 });
    expect(worstCaseS).toBe(654);
  });

  // A netmap that hangs, and a whole second try at the gate after a first one
  // that waited the lock out on every call.
  test("the deadline holds two full tries at the gate", () => {
    expect(STOP_DEADLINE_MS / 1000).toBeGreaterThanOrEqual(STOP_WAIT_MS / 1000 + detect + 2 * gate);
  });

  test("stop_grace_period covers the worst case", () => {
    const given = /^\s*stop_grace_period:\s*(\d+)s\s*$/m.exec(service("daemon"));
    expect(given).not.toBeNull();
    expect(Number(given?.[1])).toBeGreaterThanOrEqual(worstCaseS);
  });

  // systemd kills after 90 s where the unit says nothing.
  test("the systemd unit gives the daemon the same time", () => {
    const unit = systemdService("/usr/local/bin/wave");
    const section = /\n\[Service\]\n([\s\S]*?)\n\[/.exec(unit)?.[1] ?? "";
    expect(Number(/^TimeoutStopSec=(\d+)$/m.exec(section)?.[1])).toBe(STOP_TIMEOUT_SECONDS);
    expect(STOP_TIMEOUT_SECONDS).toBeGreaterThanOrEqual(worstCaseS);
  });

  test("the comment names the same figures", () => {
    const each = Object.values(perTunnel).reduce((a, b) => a + b, 0);
    const text = service("daemon");
    expect(text).toContain(`= ${each} s`);
    expect(text).toContain(`${TUNNELS} Tunnel`);
    expect(text).toContain(`${each * TUNNELS} s`);
    expect(text).toContain(`${RESERVE_S} s`);
  });
});
