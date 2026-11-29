/** Native directory workload, no daemon connection or network mutations. */

import { TrayController } from "../apps/tray/src/controller.ts";
import { ManagementController } from "../apps/tray/src/management.ts";
import { MacosManagementWindow } from "../apps/tray/src/management-macos.ts";
import { Status } from "../packages/ipc/src/index.ts";

const status = Status.parse({
  profiles: [
    {
      id: "benchmark",
      controlUrl: "https://control.example",
      state: "up",
      peers: Array.from({ length: 100 }, (_, i) => ({
        hostname: `Connector ${i}`,
        dnsName: `node${i}.example`,
        ipv4: `10.64.0.${i + 1}`,
        ipv6: "",
        via: "relay",
        services: Array.from({ length: 3 }, (_, j) => ({
          name: `Service ${i}-${j}`,
          dnsName: `s${i}-${j}.example`,
          ipv4: `10.64.0.${i + 1}`,
          url: `https://s${i}-${j}.example`,
        })),
      })),
    },
  ],
});
const tray = new TrayController(
  async () => ({ type: "ok" }),
  () => {},
);
tray.accept(status);
const model = new ManagementController(tray, () => {});
const started = performance.now();
const window = new MacosManagementWindow(model, () => {});
const constructed = performance.now();
window.prepare();
const prepared = performance.now();
const unchanged: number[] = [];
for (let i = 0; i < 100; i++) {
  const before = performance.now();
  window.prepare();
  unchanged.push(performance.now() - before);
}
const rttOnly: number[] = [];
for (let i = 0; i < 100; i++) {
  const before = performance.now();
  tray.accept({
    ...status,
    profiles: status.profiles.map((p) => ({ ...p, peers: p.peers.map((peer) => ({ ...peer, rttMs: i })) })),
  });
  window.prepare();
  rttOnly.push(performance.now() - before);
}
const percentile = (values: number[], p: number) =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length * p)];
console.log(
  JSON.stringify(
    {
      peers: 100,
      services: 300,
      constructMs: constructed - started,
      firstPrepareMs: prepared - constructed,
      unchangedP95Ms: percentile(unchanged, 0.95),
      rttOnlyP95Ms: percentile(rttOnly, 0.95),
      rssMiB: process.memoryUsage.rss() / 1024 ** 2,
    },
    null,
    2,
  ),
);
window.destroy();
