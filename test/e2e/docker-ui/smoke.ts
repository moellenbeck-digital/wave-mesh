/** Real GTK/X11 interaction in an isolated container; all identities are examples. */

import { dlopen, FFIType, type Pointer, ptr } from "bun:ffi";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { cstr, gtk, layerShell } from "../../../apps/tray/src/gtk.ts";
import { setLocale } from "../../../apps/tray/src/messages.ts";
import { GtkWindow } from "../../../apps/tray/src/window-gtk.ts";
import type { WindowView } from "../../../apps/tray/src/window-view.ts";

const output = process.env.WAVE_UI_OUTPUT ?? "/artifacts";
mkdirSync(output, { recursive: true });
const inspect = dlopen("libgtk-4.so.1", {
  gtk_widget_get_first_child: { args: [FFIType.ptr], returns: FFIType.ptr },
  gtk_widget_get_next_sibling: { args: [FFIType.ptr], returns: FFIType.ptr },
  gtk_widget_has_css_class: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.bool },
  gtk_widget_compute_bounds: {
    args: [FFIType.ptr, FFIType.ptr, FFIType.ptr],
    returns: FFIType.bool,
  },
});
const opened: string[] = [];
const copied: string[] = [];
const toggled: Array<[string, boolean]> = [];
const checks: string[] = [];
setLocale("de");
const window = new GtkWindow({
  onOpen: (url) => opened.push(url),
  onCopy: (text) => copied.push(text),
  onToggle: (key, connected) => toggled.push([key, connected]),
});
// Test-only access to actual widget pointers. No production hooks or signal mocks.
const native = window as unknown as {
  window: Pointer;
  connectionRows: Array<{ widget: Pointer }>;
  machineRows: Array<{ widget: Pointer }>;
};
const view: WindowView = {
  title: "Linux-Test · Beispieldaten",
  subtitle: "10.77.0.2",
  connections: [
    {
      controlUrl: "https://control.example.com",
      label: "team.example.com",
      server: "https://control.example.com",
      connected: true,
      busy: false,
      detail: "10.77.0.2",
    },
  ],
  machines: [
    {
      key: "connector",
      hostname: "Team-Connector",
      dnsName: "connector.team.example.com",
      address: "10.77.0.9",
      path: "Direkt · 3 ms",
      online: true,
      waveLabel: "team.example.com",
      services: [
        {
          key: "docs",
          label: "docs.team.example.com",
          url: "https://docs.team.example.com",
          address: "10.77.0.9",
        },
      ],
    },
    {
      key: "workstation",
      hostname: "Workstation",
      dnsName: "workstation.team.example.com",
      address: "10.77.0.4",
      path: "Über Relay · 61 ms",
      online: true,
      waveLabel: "team.example.com",
      services: [],
    },
  ],
  labelMachines: false,
  emptyMachines: "Keine Geräte",
};

async function command(...args: string[]): Promise<string> {
  const child = Bun.spawn(args, { stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, status] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  assert.equal(status, 0, `${args[0]} failed: ${stderr}`);
  return stdout.trim();
}
function children(widget: Pointer): Pointer[] {
  const result: Pointer[] = [];
  let child = inspect.symbols.gtk_widget_get_first_child(widget);
  while (child) {
    result.push(Number(child) as Pointer);
    child = inspect.symbols.gtk_widget_get_next_sibling(child);
  }
  return result;
}
function findClass(widget: Pointer, name: string): Pointer | undefined {
  if (inspect.symbols.gtk_widget_has_css_class(widget, cstr(name))) return widget;
  for (const child of children(widget)) {
    const found = findClass(child, name);
    if (found) return found;
  }
}
const settle = () => Bun.sleep(180);
let id: string;
async function click(widget: Pointer | undefined) {
  assert.ok(widget, "Expected native widget");
  const rect = Buffer.alloc(16);
  assert.ok(inspect.symbols.gtk_widget_compute_bounds(widget, native.window, ptr(rect)));
  const x = Math.round(rect.readFloatLE(0) + rect.readFloatLE(8) / 2);
  const y = Math.round(rect.readFloatLE(4) + rect.readFloatLE(12) / 2);
  await command("xdotool", "mousemove", "--window", id, String(x), String(y), "click", "1");
  await settle();
}

try {
  window.update(view);
  assert.equal(native.machineRows.length, 0);
  window.open();
  await settle();
  id = (await command("xdotool", "search", "--onlyvisible", "--name", "^wave$")).split("\n")[0] ?? "";
  assert.ok(id);
  await command("xdotool", "windowfocus", id);
  assert.equal(window.overlayMode(), false, "Xvfb exercises the ordinary X11 window");
  checks.push("Window opens on X11 without a layer-shell compositor");

  await click(findClass(native.machineRows[0]?.widget as Pointer, "flat"));
  assert.ok(findClass(native.machineRows[0]?.widget as Pointer, "service"));
  checks.push("Real mouse click expands the connector's services");
  await command("import", "-window", id, `${output}/linux-de.png`);

  await click(findClass(native.machineRows[0]?.widget as Pointer, "service"));
  assert.deepEqual(opened, ["https://docs.team.example.com"]);
  checks.push("Service click forwards the exact URL (browser opening is intercepted)");
  await click(findClass(native.machineRows[0]?.widget as Pointer, "copy"));
  assert.deepEqual(copied, ["connector.team.example.com"]);
  assert.equal(await command("xclip", "-selection", "clipboard", "-o"), "connector.team.example.com");
  checks.push("Copy button writes the device DNS name to the real X11 clipboard");

  const row = native.connectionRows[0]?.widget;
  assert.ok(row);
  await click(children(row).at(-1));
  assert.deepEqual(toggled, [["https://control.example.com", false]]);
  window.update(view);
  await settle();
  assert.equal(toggled.length, 1, "Status refresh must not issue connection commands");
  checks.push("Connection switch emits one command; status refresh emits none");

  const before = native.machineRows[0]?.widget;
  for (let i = 0; i < 100; i++) {
    window.update({ ...view, machines: view.machines.map((m) => ({ ...m, path: `Direkt · ${i} ms` })) });
  }
  await settle();
  assert.equal(native.machineRows[0]?.widget, before);
  assert.ok(findClass(native.machineRows[0]?.widget as Pointer, "service"));
  checks.push("100 latency updates retain the expanded row and service widgets");

  window.update({ ...view, connections: view.connections.map((c) => ({ ...c, busy: true })) });
  await settle();
  const busyRow = native.connectionRows[0]?.widget;
  assert.ok(busyRow);
  await click(children(busyRow).at(-1));
  assert.equal(toggled.length, 1);
  checks.push("Busy connection switch rejects clicks");

  setLocale("en");
  window.update({
    ...view,
    title: "Linux test · example data",
    machines: view.machines.map((m, i) => ({ ...m, path: i ? "Via relay · 61 ms" : "Direct · 3 ms" })),
  });
  await settle();
  await command("import", "-window", id, `${output}/linux-en.png`);
  checks.push("German and English native screenshots captured");

  await command("xdotool", "key", "Escape");
  await settle();
  assert.equal(gtk.symbols.gtk_widget_get_visible(native.window), false);
  window.update({ ...view, machines: [] });
  window.open();
  await settle();
  assert.equal(gtk.symbols.gtk_widget_get_visible(native.window), true);
  assert.equal(native.machineRows.length, 1); // Empty-state label.
  checks.push("Escape hides the window; reopening renders the latest empty state");
  await Bun.write(
    `${output}/results.json`,
    `${JSON.stringify(
      {
        platform: process.platform,
        arch: process.arch,
        bun: Bun.version,
        backend: "GTK4 / X11 / Xvfb",
        layerShellLoaded: layerShell !== null,
        checks,
        limitations: [
          "No Omarchy/Hyprland compositor",
          "No real VPN",
          "No tray bar or screenreader acceptance",
        ],
      },
      null,
      2,
    )}\n`,
  );
  console.log(`${checks.length} native interaction checks passed; screenshots in ${output}`);
} finally {
  window.destroy();
  inspect.close();
}
