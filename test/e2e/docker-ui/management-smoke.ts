/** Native management workflows, with an isolated fake daemon at the IPC boundary. */
import { CString, dlopen, FFIType, type Pointer, ptr } from "bun:ffi";
import assert from "node:assert/strict";
import { TrayController } from "../../../apps/tray/src/controller.ts";
import { gtk } from "../../../apps/tray/src/gtk.ts";
import { ManagementController } from "../../../apps/tray/src/management.ts";
import { GtkManagementWindow } from "../../../apps/tray/src/management-gtk.ts";
import { setLocale } from "../../../apps/tray/src/messages.ts";
import {
  ExposedList,
  ExposedName,
  type LocalServiceView,
  type Request,
  Status,
  UpdateStatus,
} from "../../../packages/ipc/src/index.ts";

const output = process.env.WAVE_UI_OUTPUT ?? "/artifacts";
const checks: string[] = [];
const requests: Request[] = [],
  opened: string[] = [];
let window: GtkManagementWindow;
const status = Status.parse({
  daemon: {
    version: "0.19.1-test",
    platform: "linux-arm64",
    capabilities: ["private-services", "service-probe"],
    update: UpdateStatus.parse({ state: "idle", autoUpdate: false }),
  },
  profiles: [
    {
      id: "team",
      label: "team.example.com",
      controlUrl: "https://control.example.com",
      state: "up",
      self: { hostname: "Linux-Test", dnsName: "linux.team.example.com", ipv4: "10.77.0.2", ipv6: "fd77::2" },
      events: ["netmap v42: 2 peer(s), 0 changed, 0 removed (applied in 4ms)"],
      peers: [
        {
          hostname: "Team-Connector",
          dnsName: "connector.team.example.com",
          ipv4: "10.77.0.9",
          ipv6: "fd77::9",
          services: [
            {
              name: "Documentation",
              dnsName: "docs.team.example.com",
              url: "https://docs.team.example.com",
              ipv4: "10.77.0.9",
            },
          ],
        },
        {
          hostname: "Workstation",
          dnsName: "workstation.team.example.com",
          ipv4: "10.77.0.4",
          ipv6: "fd77::4",
        },
      ],
    },
    { id: "other", label: "other.example.com", controlUrl: "https://control.example.com", state: "stopped" },
  ],
});
const pier = ExposedList.parse({
  profileId: "team",
  controlUrl: "https://control.example.com",
  allowed: true,
  zone: "public.example.com",
  pier: { publicIpv4: "192.0.2.1", publicIpv6: null },
  names: [],
});
const shared: LocalServiceView[] = [];
const tray = new TrayController(
  async (request) => {
    requests.push(request);
    if (request.command === "exposed") return { type: "exposed-list", list: pier };
    if (request.command === "certs") return { type: "certs", certs: [] };
    if (request.command === "serve") {
      const { name, localUrl = "" } = request;
      const url = `http://${name}.team.example.com`;
      shared.push({
        profileId: "team",
        name,
        localUrl,
        url,
        ipv4: null,
        ipv6: null,
        state: "listening",
        detail: null,
      });
      return { type: "local-services", services: [...shared] };
    }
    if (request.command === "expose") {
      const exposed = ExposedName.parse({
        profileId: "team",
        controlUrl: "https://control.example.com",
        name: request.name,
        dnsName: `${request.name}.public.example.com`,
        port: request.port,
        localUrl: request.localUrl,
        state: "listening",
      });
      pier.names = [exposed];
      return { type: "exposed", exposed };
    }
    if (request.command === "cert") return { type: "certs", certs: [] };
    if (request.command === "status") return { type: "status", status };
    return { type: "ok" };
  },
  () => window?.update(),
);
tray.accept(status);
const model = new ManagementController(tray, () => window?.update());
setLocale("de");
window = new GtkManagementWindow(model, (url) => opened.push(url));
type NativeWidget = {
  widget: Pointer;
  control: Pointer;
  rows: { widget: Pointer }[];
  items: { key: string }[];
};
const native = window as unknown as {
  window: Pointer;
  result: Pointer;
  body: { widgets: Map<string, NativeWidget> };
  header: { widgets: Map<string, NativeWidget> };
  sidebar: { widgets: Map<string, NativeWidget> };
};
const inspect = dlopen("libgtk-4.so.1", {
  gtk_label_get_text: { args: [FFIType.ptr], returns: FFIType.ptr },
  gtk_widget_compute_bounds: { args: [FFIType.ptr, FFIType.ptr, FFIType.ptr], returns: FFIType.bool },
});
const widget = (name: string) => {
  const w =
    native.body.widgets.get(name) ?? native.header.widgets.get(name) ?? native.sidebar.widgets.get(name);
  assert.ok(w, `Widget ${name} exists`);
  return w;
};
async function command(...args: string[]) {
  const p = Bun.spawn(args, { stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([
    new Response(p.stdout).text(),
    new Response(p.stderr).text(),
    p.exited,
  ]);
  assert.equal(code, 0, err);
  return out.trim();
}
const settle = () => Bun.sleep(300);
let id = "";
async function click(name: string, target?: Pointer) {
  const w = target ? { control: target } : widget(name);
  gtk.symbols.gtk_widget_grab_focus(w.control);
  await settle();
  const r = Buffer.alloc(16);
  assert.ok(inspect.symbols.gtk_widget_compute_bounds(w.control, native.window, ptr(r)));
  const x = Math.round(r.readFloatLE(0) + r.readFloatLE(8) / 2),
    y = Math.round(r.readFloatLE(4) + r.readFloatLE(12) / 2);
  await command("xdotool", "mousemove", "--window", id, "2", "2");
  await command("xdotool", "mousemove", "--window", id, String(x), String(y));
  await Bun.sleep(80);
  await command("xdotool", "mousedown", "1");
  await Bun.sleep(80); // Let GTK observe a pressed frame before releasing.
  await command("xdotool", "mouseup", "1");
  await settle();
}
async function type(name: string, value: string) {
  await click(name);
  await command("xdotool", "key", "ctrl+a", "BackSpace");
  await command("xdotool", "type", "--clearmodifiers", "--delay", "1", value);
  await settle();
}
const screenshot = async (name: string) => {
  await settle();
  await command("import", "-window", id, `${output}/${name}.png`);
  if (name.endsWith("-de")) {
    setLocale("en");
    window.update();
    await settle();
    await command("import", "-window", id, `${output}/${name.replace(/-de$/, "-en")}.png`);
    setLocale("de");
    window.update();
    await settle();
  }
};
try {
  window.open();
  await settle();
  id = (await command("xdotool", "search", "--onlyvisible", "--name", "^wavemesh$")).split("\n")[0] ?? "";
  assert.ok(id);
  await command("xdotool", "windowfocus", id);
  assert.equal(requests.length, 0);
  await click("nav:8");
  await screenshot("linux-management-services-de");
  await click("open");
  assert.deepEqual(opened, ["https://docs.team.example.com"]);
  await click("copy");
  assert.equal(await command("xclip", "-selection", "clipboard", "-o"), opened[0]);
  assert.equal(
    String(new CString(inspect.symbols.gtk_label_get_text(native.result))),
    "In die Zwischenablage kopiert",
  );
  window.update();
  await settle();
  assert.equal(
    String(new CString(inspect.symbols.gtk_label_get_text(native.result))),
    "In die Zwischenablage kopiert",
  );
  checks.push(
    "Native directory opens the exact URL, writes the real clipboard and retains copy feedback through updates",
  );
  await command("xdotool", "key", "ctrl+f");
  await command("xdotool", "type", "--clearmodifiers", "missing");
  await settle();
  assert.equal(widget("directory").rows.length, 0);
  await type("search", "");
  assert.equal(widget("directory").rows.length, 1);
  const search = widget("search").control,
    row = widget("directory").rows[0]?.widget;
  for (let i = 0; i < 100; i++) {
    tray.accept(Status.parse(status));
    window.update();
  }
  await settle();
  assert.equal(widget("search").control, search);
  assert.equal(widget("directory").rows[0]?.widget, row);
  assert.equal(requests.length, 0);
  checks.push("Ctrl+F searches; 100 status pushes retain entry and list widgets without requests");
  await click("nav:0");
  assert.equal(widget("directory").rows.length, 3);
  const connector = widget("directory").rows[1]?.widget;
  assert.ok(connector);
  await click("directory", connector);
  await click("open");
  assert.equal(widget("directory").rows.length, 4);
  await screenshot("linux-management-devices-de");
  await click("nav:8");
  assert.equal(widget("directory").rows.length, 1);
  checks.push("Device directory includes this device and expands connector services with a native row click");
  await click("wave");
  await command("xdotool", "key", "End", "Return");
  await settle();
  assert.equal(model.selected, "other");
  await click("wave");
  await command("xdotool", "key", "Home", "Return");
  await settle();
  assert.equal(model.selected, "team");
  assert.equal(requests.length, 0);
  checks.push("Native wave dropdown distinguishes two profiles at the same server without commands");
  await click("nav:4");
  await click("add-item");
  await type("name", "preview");
  await type("target", "http://localhost:3000");
  await screenshot("linux-management-private-new-de");
  await click("nav:6");
  assert.equal(model.section, 6);
  await screenshot("linux-management-diagnostics-de");
  await click("nav:4");
  assert.equal(String(new CString(gtk.symbols.gtk_editable_get_text(widget("name").control))), "preview");
  await click("save-private");
  assert.ok(requests.some((r) => r.command === "serve" && r.controlUrl === "team" && r.name === "preview"));
  assert.ok(!native.body.widgets.has("name"));
  assert.equal(widget("sharing-select").items.length, 1);
  await screenshot("linux-management-private-de");
  await click("edit-item");
  assert.equal(String(new CString(gtk.symbols.gtk_editable_get_text(widget("name").control))), "preview");
  await screenshot("linux-management-private-edit-de");
  await click("cancel-edit");
  await click("add-item");
  assert.equal(String(new CString(gtk.symbols.gtk_editable_get_text(widget("name").control))), "");
  await type("name", "second");
  await click("save-private");
  assert.deepEqual(
    widget("sharing-select").items.map((i) => i.key),
    ["preview", "second"],
  );
  await click("edit-item");
  assert.equal(model.editor("team")?.original, "second");
  await click("cancel-edit");
  await click("sharing-select");
  await screenshot("linux-management-private-dropdown-de");
  await command("xdotool", "key", "Home", "Return");
  await settle();
  await click("edit-item");
  assert.equal(model.editor("team")?.original, "preview");
  await click("cancel-edit");
  await screenshot("linux-management-private-two-de");
  checks.push("The dropdown keeps the service just saved and Edit follows the one picked in it");
  checks.push("After saving, the dropdown shows the service; Edit fills the form and + opens an empty one");
  checks.push("Private-service draft survives navigation and saves to the selected profile");
  await click("nav:2");
  await click("load-pier");
  await click("add-item");
  await type("name", "preview");
  await type("target", "http://localhost:3000");
  await click("review");
  assert.ok(model.publicationReview);
  assert.equal(requests.filter((r) => r.command === "expose").length, 0);
  await screenshot("linux-management-pier-de");
  await click("publish");
  assert.equal(requests.filter((r) => r.command === "expose").length, 1);
  assert.equal(widget("sharing-select").items.length, 1);
  await screenshot("linux-management-pier-list-de");
  checks.push("Pier publication requires review and explicit confirmation before one IPC write");
  await click("nav:3");
  await screenshot("linux-management-certificates-de");
  await click("add-item");
  await type("name", "linux.team.example.com");
  await click("certificate-request");
  assert.ok(
    requests.some(
      (r) => r.command === "cert" && r.controlUrl === "team" && r.names?.[0] === "linux.team.example.com",
    ),
  );
  checks.push("Certificate request sends the entered name for the selected profile");
  await click("nav:5");
  assert.ok(!native.header.widgets.has("wave"));
  await screenshot("linux-management-settings-de");
  await click("channel");
  await command("xdotool", "key", "End", "Return");
  await settle();
  await click("auto");
  await click("save-update");

  assert.ok(requests.some((r) => r.command === "update" && r.channel === "develop" && r.autoUpdate === true));
  checks.push("Native update channel and checkbox save device-wide preferences");
  await click("nav:0");
  await click("nav:7");
  assert.equal(model.section, 7);
  await screenshot("linux-management-identity-de");
  checks.push("Certificates, device-wide settings and labelled connection identity are reachable");
  await click("leave");
  assert.equal(requests.filter((r) => r.command === "logout").length, 0);
  await click("cancel-confirm");
  await click("leave");
  assert.equal(requests.filter((r) => r.command === "logout").length, 0);
  await click("leave");
  assert.equal(requests.filter((r) => r.command === "logout").length, 1);
  checks.push("Leaving a wave requires confirmation; cancelling does not remove it");
  await click("nav:1");
  await type("server", "bad-server");
  await click("join");
  assert.equal(requests.filter((r) => r.command === "login").length, 0);
  assert.equal(model.resultSections.get("join"), 1);
  await type("server", "https://join.example.com");
  await screenshot("linux-management-join-de");
  await click("join");
  assert.ok(requests.some((r) => r.command === "login" && r.controlUrl === "https://join.example.com"));
  checks.push("Joining validates the server, displays the error and sends only a valid URL");
  await click("nav:8");
  setLocale("en");
  window.update();
  await screenshot("linux-management-services-en");
  const before = requests.length;
  tray.disconnect("unreachable");
  await settle();
  await click("toggle");
  assert.equal(requests.length, before);
  await screenshot("linux-management-offline-en");
  checks.push("Daemon outage displays stale state and blocks connection writes");
  tray.accept(status);
  await settle();
  await command("xdotool", "key", "Escape");
  await settle();
  assert.equal(gtk.symbols.gtk_widget_get_visible(native.window), false);
  window.open();
  await settle();
  assert.equal(gtk.symbols.gtk_widget_get_visible(native.window), true);
  checks.push("Escape hides and reopening reuses the same native window");
  await command("xdotool", "windowsize", id, "820", "520");
  await settle();
  await screenshot("linux-management-small-en");
  const openedBefore = opened.length;
  await click("open");
  assert.equal(opened.length, openedBefore + 1);
  checks.push("Keyboard focus scrolls service actions into reach at 820 × 520");
  await Bun.write(
    `${output}/management-results.json`,
    JSON.stringify(
      {
        environment: "Linux ARM64 / GTK4 / Xvfb X11 / Docker",
        checks,
        passed: checks.length,
        limits: [
          "Fake IPC daemon; no real VPN or publication",
          "No Hyprland, Omarchy or Wayland compositor",
          "No screenreader acceptance",
        ],
      },
      null,
      2,
    ),
  );
  console.log(`${checks.length} management interaction checks passed`);
} catch (error) {
  await screenshot("linux-management-failure");
  console.log(
    JSON.stringify({
      requests,
      section: model.section,
      selected: model.selected,
      results: [...model.results],
    }),
  );
  throw error;
} finally {
  window.destroy();
  inspect.close();
}
