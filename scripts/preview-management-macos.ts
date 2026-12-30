/** Native UI fixture. No daemon, network registration or certificate requests. */

import { TrayController } from "../apps/tray/src/controller.ts";
import { ManagementController } from "../apps/tray/src/management.ts";
import { MacosManagementWindow } from "../apps/tray/src/management-macos.ts";
import { setLocale } from "../apps/tray/src/messages.ts";
import {
  cls,
  type Id,
  msg,
  msg1,
  msgInt,
  msgSize,
  nextEvent,
  nsString,
  sharedApplication,
  withAutoreleasePool,
} from "../apps/tray/src/objc.ts";
import { ExposedList, Status } from "../packages/ipc/src/index.ts";

setLocale("de");
msgInt(sharedApplication(), "setActivationPolicy:", 0);
let window: MacosManagementWindow | undefined;
const tray = new TrayController(
  async () => ({ type: "error", message: "UI preview: no daemon connected", notice: null }),
  () => window?.update(),
);
tray.accept(
  Status.parse({
    daemon: {
      version: "0.0.0-dev",
      platform: "darwin-arm64",
      update: {
        autoUpdate: true,
        wish: "stable",
        state: "idle",
        available: "0.19.0",
        channels: [
          { controlUrl: "https://control.example", channel: "stable", offered: ["stable", "insiders"] },
        ],
      },
      capabilities: ["private-services", "service-probe"],
    },
    profiles: [
      {
        id: "preview-one",
        label: "team.example",
        controlUrl: "https://control.example",
        state: "up",
        addresses: ["10.64.0.2"],
        events: process.argv.includes("--diagnostics-events")
          ? Array.from(
              { length: 8 },
              (_, i) => `netmap v${120 + i}: 14 peer(s), 0 changed, 0 removed (applied in ${180 + i}ms)`,
            )
          : [],
        peers: [
          {
            hostname: "Team-Connector",
            dnsName: "team-connector.team.example",
            ipv4: "10.64.0.10",
            ipv6: "",
            via: "relay",
            services: [
              {
                name: "Projekt-Dashboard",
                dnsName: "projekt.team.example",
                ipv4: "10.64.0.10",
                url: "https://projekt.team.example",
              },
              {
                name: "Dokumentation",
                dnsName: "docs.team.example",
                ipv4: "10.64.0.10",
                url: "https://docs.team.example",
              },
              ...Array.from({ length: 10 }, (_, index) => ({
                name: `Entwicklungsumgebung ${index + 1}`,
                dnsName: `entwicklung-${index + 1}.gemeinsame-dienste.team.example`,
                ipv4: "10.64.0.10",
                url: `https://entwicklung-${index + 1}.gemeinsame-dienste.team.example`,
              })),
            ],
          },
          {
            hostname: "Bens MacBook",
            dnsName: "ben.team.example",
            ipv4: "10.64.0.11",
            ipv6: "",
            via: "idle",
            services: [],
          },
        ],
        self: {
          hostname: "MacBook",
          dnsName: "macbook.team.example",
          ipv4: "10.64.0.2",
          ipv6: "",
          services: [],
        },
      },
      { id: "preview-two", label: "family.example", controlUrl: "https://control.example", state: "stopped" },
    ],
  }),
);
const model = new ManagementController(tray, () => window?.update());
// Recording fixture only: describes an allowed pier, never publishes a service.
if (process.argv.includes("--tour")) {
  model.piers.set("preview-one", {
    checkedAt: Date.now(),
    list: ExposedList.parse({
      profileId: "preview-one",
      controlUrl: "https://control.example",
      allowed: true,
      zone: "demo.example",
      pier: { publicIpv4: "192.0.2.10", publicIpv6: null },
      names: [],
    }),
  });
}
model.section = process.argv.includes("--diagnostics")
  ? 6
  : process.argv.includes("--details")
    ? 7
    : process.argv.includes("--services")
      ? 8
      : 0;
window = new MacosManagementWindow(model, () => {});
window.open();
msg1(
  (window as unknown as { window: Id }).window,
  "setTitle:",
  nsString("wavemesh – Vorschau mit Beispieldaten"),
);
if (process.argv.includes("--compact"))
  msgSize((window as unknown as { window: Id }).window, "setContentSize:", 820, 520);
const app = sharedApplication();
const mode = withAutoreleasePool(() => msg(nsString("kCFRunLoopDefaultMode"), "retain"));
setInterval(
  () =>
    withAutoreleasePool(() => {
      const until = msg(cls("NSDate"), "distantPast");
      for (let count = 0; count < 64; count++) {
        const event = nextEvent(app, 0xffffffffffffffffn, until, mode);
        if (!event) break;
        msg1(app, "sendEvent:", event);
      }
    }),
  50,
);
setInterval(() => window?.update(), 1000);
