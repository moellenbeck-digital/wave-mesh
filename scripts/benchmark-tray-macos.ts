/**
 * Real Cocoa allocation/layout workload, without changing the running tray or
 * a tunnel. Run each mode in a fresh process so AppKit caches do not cross runs.
 */

import { appendFileSync } from "node:fs";
import { parseArgs } from "node:util";
import type { Id } from "../apps/tray/src/objc.ts";
import type { WindowView } from "../apps/tray/src/window-view.ts";

if (process.platform !== "darwin") throw new Error("this benchmark needs macOS/AppKit");

const { values } = parseArgs({
  options: {
    iterations: { type: "string", default: "300" },
    interval: { type: "string", default: "0" },
    mode: { type: "string", default: "unchanged" },
    peers: { type: "string", default: "14" },
    services: { type: "string", default: "60" },
    output: { type: "string" },
  },
});
const iterations = Number(values.iterations);
const interval = Number(values.interval);
const mode = values.mode;
const peers = Number(values.peers);
const services = Number(values.services);
if (!Number.isInteger(peers) || peers < 1 || !Number.isInteger(services) || services < 0)
  throw new Error("invalid workload size");
if (!Number.isInteger(iterations) || iterations < 1 || !Number.isFinite(interval) || interval < 0) {
  throw new Error("iterations must be positive and interval must be nonnegative milliseconds");
}
if (!["unchanged", "rtt", "structure", "hidden", "open", "interactive"].includes(mode)) {
  throw new Error("mode must be unchanged, rtt, structure, hidden, open, or interactive");
}

const importedAt = performance.now();
const { MacosWindow } = await import("../apps/tray/src/window-macos.ts");
const { msg, msg1, msgGetDouble, cls, nsString, sharedApplication, nextEvent, withAutoreleasePool } =
  await import("../apps/tray/src/objc.ts");
const app = sharedApplication();
const runMode = withAutoreleasePool(() => msg(nsString("kCFRunLoopDefaultMode"), "retain"));
const constructedAt = performance.now();
const card = new MacosWindow({ onToggle: () => {} });
const readyAt = performance.now();
const native = card as unknown as { window: Id; expanded: Set<string> };
native.expanded.add("peer-0");
const content = msg(native.window, "contentView");
const view: WindowView = {
  title: "Benchmark Mac",
  subtitle: "Connected",
  connections: [
    {
      controlUrl: "https://control.example",
      server: "https://control.example",
      label: "Test Wave",
      connected: true,
      busy: false,
      detail: "10.64.0.2",
    },
  ],
  machines: Array.from({ length: peers }, (_, index) => ({
    key: `peer-${index}`,
    hostname: `peer-${index}`,
    address: `10.64.0.${index + 3}`,
    dnsName: `peer-${index}.example`,
    path: "direct · 12 ms",
    online: true,
    waveLabel: "Test Wave",
    services:
      index === 0
        ? Array.from({ length: services }, (_, service) => ({
            key: `service-${service}`,
            label: `service-${service}.example`,
            url: `https://service-${service}.example`,
            address: `10.64.1.${service + 1}`,
          }))
        : [],
  })),
  labelMachines: false,
  emptyMachines: "No machines",
};

const durations: number[] = [];
if (mode === "interactive") {
  const { MacosTray } = await import("../apps/tray/src/backend-macos.ts");
  const { MacosManagementWindow } = await import("../apps/tray/src/management-macos.ts");
  const { ManagementController } = await import("../apps/tray/src/management.ts");
  const { TrayController } = await import("../apps/tray/src/controller.ts");
  const { Status } = await import("../packages/ipc/src/index.ts");
  const controller = new TrayController(
    async () => ({ type: "ok" }),
    () => {},
  );
  controller.accept(Status.parse({ profiles: [{ controlUrl: "https://benchmark.example", state: "up" }] }));
  // A persistent companion window keeps accessibility automation attached
  // after Escape hides the popover. It has no daemon or external side effects.
  card.update(view);
  const measureClick = () => {
    const event = msg(app, "currentEvent");
    const clickedAt = event ? msgGetDouble(event, "timestamp") : 0;
    const wasVisible = Number(msg(native.window, "isVisible")) !== 0;
    const start = performance.now();
    card.toggle();
    if (wasVisible || !Number(msg(native.window, "isVisible"))) return;
    msg(native.window, "displayIfNeeded");
    const uptime = msgGetDouble(msg(cls("NSProcessInfo"), "processInfo"), "systemUptime");
    const sample = {
      eventToDisplayMs: clickedAt ? (uptime - clickedAt) * 1000 : null,
      handlerToDisplayMs: performance.now() - start,
      rssMiB: process.memoryUsage().rss / 1048576,
    };
    const line = `${JSON.stringify(sample)}\n`;
    if (values.output) appendFileSync(values.output, line);
    else console.log(line.trim());
  };
  const manager = new MacosManagementWindow(new ManagementController(controller, () => {}), measureClick);
  const opener = (manager as unknown as { controls: Map<number, Id> }).controls.get(12) as Id;
  msg1(opener, "setTitle:", nsString("Open benchmark card"));
  msg1(opener, "setAccessibilityLabel:", nsString("Open benchmark card"));
  manager.open();
  const tray = new MacosTray({ onActivate: () => {}, onClick: measureClick });
  await tray.start();
  tray.update({ state: "connected", tooltip: "Wave UI benchmark — test data only", entries: [] });
  // The companion button exercises the same handler when automation cannot
  // address menu-bar extras. Records include the native input-event timestamp.
  setInterval(() => card.update(view), 1000);
  await new Promise(() => {});
}
const memory: Array<{ iteration: number; seconds: number; rssMiB: number }> = [];
const began = performance.now();
for (let index = 0; index < iterations; index++) {
  const next: WindowView = {
    ...view,
    machines: view.machines.map((row) => ({
      ...row,
      path: mode === "rtt" ? `direct · ${index} ms` : row.path,
      // Changing a visible label forces row replacement; same-data benchmarks
      // alone cannot find leaked native ownership when rows actually leave.
      hostname: mode === "structure" ? `${row.hostname}-${index % 2}` : row.hostname,
    })),
  };
  if (mode === "open") card.close();
  const start = performance.now();
  withAutoreleasePool(() => {
    card.update(next);
    if (mode !== "hidden") {
      card.prepare();
      msg(content, "layoutSubtreeIfNeeded");
      if (mode === "open") {
        card.open();
        msg(native.window, "displayIfNeeded");
      }
    }
  });
  durations.push(performance.now() - start);
  // Give AppKit its normal opportunity to retire deferred work. This is outside
  // the measured update, as it is in the tray's separate event-pump callback.
  withAutoreleasePool(() => {
    const until = msg(cls("NSDate"), "distantPast");
    for (let count = 0; count < 64; count++) {
      const event = nextEvent(app, 0xffffffffffffffffn, until, runMode);
      if (!event) break;
      msg1(app, "sendEvent:", event);
    }
  });
  if (index % 60 === 0 || index === iterations - 1) {
    const sample = {
      iteration: index,
      seconds: (performance.now() - began) / 1000,
      rssMiB: process.memoryUsage().rss / 1048576,
      heapMiB: process.memoryUsage().heapUsed / 1048576,
    };
    memory.push(sample);
    if (interval > 0) console.log(JSON.stringify(sample));
  }
  if (interval > 0) await Bun.sleep(interval);
}
const warm = durations.slice(Math.min(2, durations.length - 1)).sort((a, b) => a - b);
console.log(
  JSON.stringify({
    mode,
    iterations,
    interval,
    peers,
    services,
    importMs: constructedAt - importedAt,
    constructorMs: readyAt - constructedAt,
    firstMs: durations[0],
    medianMs: warm[Math.floor(warm.length / 2)],
    p95Ms: warm[Math.min(warm.length - 1, Math.floor(warm.length * 0.95))],
    memory,
  }),
);
card.destroy();
withAutoreleasePool(() => msg(runMode, "release"));
