import type { Pointer } from "bun:ffi";
import { afterAll, describe, expect, test } from "bun:test";
import type { GtkWindow } from "../src/window-gtk.ts";
import type { WindowView } from "../src/window-view.ts";

/** Run with WAVE_TEST_GTK=1 under Xvfb or a real desktop; no display in ordinary CI. */
describe.if(process.platform === "linux" && process.env.WAVE_TEST_GTK === "1")("GTK native lifecycle", () => {
  let window: GtkWindow;
  const input: WindowView = {
    title: "Test",
    subtitle: "Connected",
    connections: [],
    machines: [
      {
        key: "peer",
        hostname: "peer",
        dnsName: "peer.wave.internal",
        address: "10.64.0.2",
        path: "direct · 1 ms",
        online: true,
        waveLabel: "test",
        services: [],
      },
    ],
    labelMachines: false,
    emptyMachines: "No machines",
  };
  const rows = () => (window as unknown as { machineRows: Array<{ widget: Pointer }> }).machineRows;
  afterAll(() => window?.destroy());
  test("hidden updates allocate no rows; identical and RTT-only pushes retain widgets", async () => {
    const { GtkWindow: NativeWindow } = await import("../src/window-gtk.ts");
    window = new NativeWindow({ onToggle: () => {} });
    window.update(input);
    expect(rows()).toHaveLength(0);
    window.open();
    const before = rows()[0]?.widget;
    expect(before).toBeTruthy();
    window.update({ ...input, machines: input.machines.map((row) => ({ ...row, path: "direct · 15 ms" })) });
    await Bun.sleep(20);
    expect(rows()[0]?.widget).toBe(before);
    window.close();
    window.update({ ...input, machines: [] });
    await Bun.sleep(20);
    expect(rows()[0]?.widget).toBe(before);
    window.open();
    expect(rows()[0]?.widget).not.toBe(before);
  });
});
