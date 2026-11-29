import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { STOP_WAIT_MS } from "../src/engine.ts";
import { XTABLES_WAIT_SECONDS } from "../src/netfilter.ts";

/**
 * @t172 The time a container is given to stop must cover the worst case of
 * Tunnel.stop(): that is what keeps the gate from being left open by a kill.
 */

/** Tunnels of one daemon that are stopped one after the other. */
const TUNNELS = 3;
/** What is left for the DNS revert, the sockets and the container runtime. */
const RESERVE_S = 30;

const perTunnel = {
  // A netmap that is still being written.
  netmap: STOP_WAIT_MS / 1000,
  // iptables and ip6tables not remembered yet: one call each waits for the lock.
  detect: 2 * XTABLES_WAIT_SECONDS,
  // Per family: list, then write; on a kernel without conntrack both again.
  gate: 2 * 4 * XTABLES_WAIT_SECONDS,
};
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
    expect(perTunnel).toEqual({ netmap: 10, detect: 20, gate: 80 });
    expect(worstCaseS).toBe(360);
  });

  test("stop_grace_period covers the worst case", () => {
    const given = /^\s*stop_grace_period:\s*(\d+)s\s*$/m.exec(service("daemon"));
    expect(given).not.toBeNull();
    expect(Number(given?.[1])).toBeGreaterThanOrEqual(worstCaseS);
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
