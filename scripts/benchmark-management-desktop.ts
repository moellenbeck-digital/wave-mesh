/** Measures the shared presentation only, never native Windows paint/IPC time. */
import { TrayController } from "../apps/tray/src/controller.ts";
import { ManagementController } from "../apps/tray/src/management.ts";
import { DesktopManagement } from "../apps/tray/src/management-desktop.ts";
import { Status } from "../packages/ipc/src/index.ts";
import { previewStatus } from "./management-preview-data.ts";

const tray = new TrayController(
  async () => ({ type: "error", message: "fixture", notice: null }),
  () => {},
);
tray.accept(previewStatus);
const model = new ManagementController(tray, () => {});
const view = new DesktopManagement(
  model,
  () => {},
  () => {},
);
const start = performance.now();
const initial = view.controls(1120, 900);
const initialMs = performance.now() - start;
const selected = view.row;
const samples: number[] = [];
for (let i = 0; i < 1000; i++) {
  const start = performance.now();
  tray.accept(Status.parse(previewStatus));
  view.controls(1120, 900);
  samples.push(performance.now() - start);
}
samples.sort((a, b) => a - b);
console.log(
  JSON.stringify(
    {
      measured: "Status parse, controller acceptance and presentation; no HWND/paint/IPC",
      host: `${process.platform}/${process.arch}`,
      runtime: Bun.version,
      peers: previewStatus.profiles[0]?.peers.length,
      services: initial.find((c) => c.id === "directory")?.items?.length,
      samples: samples.length,
      initialMs,
      pushP50Ms: samples[500],
      pushP95Ms: samples[950],
      pushMaxMs: samples.at(-1),
      selectionPreserved: view.row === selected,
    },
    null,
    2,
  ),
);
