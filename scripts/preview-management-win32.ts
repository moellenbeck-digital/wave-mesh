/** Isolated native Windows acceptance fixture. It never contacts a daemon or server. */

import { createTrayBackend } from "../apps/tray/src/backend.ts";
import { TrayController } from "../apps/tray/src/controller.ts";
import { ManagementController } from "../apps/tray/src/management.ts";
import { createManagementWindow, type ManagementWindow } from "../apps/tray/src/management-window.ts";
import { setLocale } from "../apps/tray/src/messages.ts";
import { ExposedList, Status } from "../packages/ipc/src/index.ts";

import { previewStatus as status } from "./management-preview-data.ts";

if (process.platform !== "win32") throw new Error("Run this acceptance fixture on Windows");
setLocale(process.argv.includes("--en") ? "en" : "de");
let window: ManagementWindow | null = null;
const tray = new TrayController(
  async () => ({ type: "error", message: "PREVIEW: no daemon connected", notice: null }),
  () => window?.update(),
);
tray.accept(status);
const model = new ManagementController(tray, () => window?.update());
model.piers.set("preview-one", {
  checkedAt: Date.now(),
  list: ExposedList.parse({
    controlUrl: "https://control.example",
    profileId: "preview-one",
    zone: "demo.example",
    allowed: true,
    pier: { publicIpv4: "192.0.2.1", publicIpv6: null },
    names: [],
  }),
});
window = await createManagementWindow(model, () => {
  /* No browser navigation from sample data. */
});
const backend = await createTrayBackend({ onClick: () => window?.open(), onActivate: () => window?.open() });
await backend.start();
window?.open();
setInterval(() => {
  tray.accept(Status.parse(status));
  model.sync();
  window?.update();
}, 1000);
