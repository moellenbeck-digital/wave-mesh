import { describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Daemon } from "../src/daemon.ts";
import type { Tunnel } from "../src/engine.ts";
import { ensureProfile } from "../src/state.ts";
import { harness, latch, netmapWith, rules, until } from "./gate-harness.ts";

/**
 * @t177 `down` and `stop` of the daemon: what a SIGTERM during a `down` must
 * wait for, and whose interface a stopped tunnel may take away.
 */

async function daemonWith(bringUp: (options: never) => Promise<Tunnel>, link: unknown) {
  const statePath = join(await mkdtemp(join(tmpdir(), "wave-stop-")), "state.json");
  await ensureProfile(statePath, "http://c.example");
  return new Daemon({ statePath, log: () => {}, link: link as never, bringUp: bringUp as never });
}

/** A tunnel as the daemon sees it, which stops when told to. */
const tunnelOf = (stop: () => Promise<void>) =>
  ({
    state: { controlUrl: "http://c.example" },
    linkName: "wave0",
    currentNetmap: () => undefined,
    snapshot: async () => undefined,
    stop,
  }) as unknown as Tunnel;

describe("@t177 a SIGTERM while `down` stops the tunnel", () => {
  test("@t177 stop() ends only when the tunnel is stopped and its gate is shut", async () => {
    const shut = latch();
    let stopCalls = 0;
    const tunnel = tunnelOf(async () => {
      stopCalls++;
      await shut.waiting;
    });
    const daemon = await daemonWith(async () => tunnel, { remove: async () => {} });
    await daemon.up();

    const downing = daemon.down();
    await until(() => stopCalls === 1);
    let ended = false;
    const stopping = daemon.stop().then(() => {
      ended = true;
    });
    await Bun.sleep(40);
    // `down` has forgotten the tunnel by now; `stop` must not.
    expect(ended).toBe(false);

    shut.release();
    await Promise.all([downing, stopping]);
    expect(ended).toBe(true);
    expect(stopCalls).toBe(1);
  });

  test("@t177 a stop that failed does not hold stop() up for good", async () => {
    const tunnel = tunnelOf(async () => {
      throw new Error("wireguard-go is gone");
    });
    const daemon = await daemonWith(async () => tunnel, { remove: async () => {} });
    await daemon.up();
    await expect(daemon.down()).rejects.toThrow("wireguard-go is gone");
    await daemon.stop();
  });
});

describe("@t177 `down` and the interface a newer tunnel holds", () => {
  /** A real tunnel, so that it is known to the engine as the owner of its interface. */
  const realTunnel = (tunnel: Tunnel) => Object.assign(tunnel, { snapshot: async () => undefined });

  test("@t177 removes the interface when no newer tunnel holds it", async () => {
    const { tunnel, link, removed } = harness(() => ({ enforced: true }));
    await tunnel.apply(netmapWith(rules(80)));
    const daemon = await daemonWith(async () => realTunnel(tunnel), link);
    await daemon.up();
    await daemon.down();
    expect(removed).toEqual(["wave0"]);
  });

  test("@t177 leaves it to the newer tunnel that holds it", async () => {
    const { tunnel, make, link, removed } = harness(() => ({ enforced: true }));
    await tunnel.apply(netmapWith(rules(80)));
    const daemon = await daemonWith(async () => realTunnel(tunnel), link);
    await daemon.up();
    // `up` again for the interface, while the old tunnel is still being stopped.
    const fresh = make();
    await fresh.apply(netmapWith(rules(443), 2));
    await daemon.down();
    expect(removed).toEqual([]);
    await fresh.stop();
  });
});
