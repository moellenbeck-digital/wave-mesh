import { expect, test } from "bun:test";
import { type Request, Status } from "@wave/ipc";
import { TrayController } from "../src/controller.ts";
import { DEVICES, ManagementController, SERVICES } from "../src/management.ts";
import { DesktopManagement } from "../src/management-desktop.ts";

function setup() {
  const requests: Request[] = [],
    opened: string[] = [],
    copied: string[] = [];
  const tray = new TrayController(
    async (request) => {
      requests.push(request);
      return { type: "ok" };
    },
    () => {},
  );
  tray.accept(
    Status.parse({
      daemon: { version: "test", platform: "win32-x64", capabilities: ["private-services"] },
      profiles: [
        {
          id: "a",
          label: "First",
          controlUrl: "https://control.example",
          state: "up",
          peers: [
            {
              hostname: "server",
              dnsName: "server.first",
              ipv4: "10.1.1.1",
              ipv6: "fd00::1",
              services: [
                { name: "Demo", dnsName: "demo.first", url: "https://demo.first", ipv4: "10.1.1.2" },
              ],
            },
          ],
        },
        { id: "b", label: "Second", controlUrl: "https://control.example", state: "up" },
      ],
    }),
  );
  const model = new ManagementController(tray, () => {});
  const view = new DesktopManagement(
    model,
    (url) => opened.push(url),
    (text) => copied.push(text),
  );
  model.section = SERVICES;
  view.controls(1100, 820);
  return { requests, opened, copied, tray, model, view };
}

test("Windows directory retains selection through pushes and opens only the daemon URL", async () => {
  const { view, tray, opened, copied } = setup();
  const selection = view.row;
  tray.accept(Status.parse(tray.status));
  view.controls(1100, 820);
  expect(view.row).toBe(selection);
  await view.activate("open");
  await view.activate("copy");
  expect(opened).toEqual(["https://demo.first"]);
  expect(copied).toEqual(opened);
  view.change("search", "absent");
  view.controls(1100, 820);
  await view.activate("open");
  expect(opened).toHaveLength(1);
});

test("devices and services are separate pages, each with its own list and search", async () => {
  const { view, model } = setup();
  const control = (id: string) => view.controls(1100, 820).find((c) => c.id === id);
  view.change("search", "demo");
  expect(control("directory")?.items).toHaveLength(1);
  await view.activate(`nav:${DEVICES}`);
  expect(control("search")?.text).toBe("");
  expect(control("heading")?.text).toBe("Devices");
  expect(control("directory")?.items?.[0]?.text).toContain("server");
  await view.activate(`nav:${SERVICES}`);
  expect(control("search")?.text).toBe("demo");
  expect(control("heading")?.text).toBe("Services");
  // Connection details belong to the directory they were opened from.
  await view.activate("nav:7");
  expect(control(`nav:${SERVICES}`)?.value).toBe("true");
  expect(control(`nav:${DEVICES}`)?.value).toBe("false");
  expect(model.directory).toBe(SERVICES);
});

test("the three sharing pages are sidebar entries below their group", async () => {
  const { view, model } = setup();
  const sidebar = () => view.controls(1100, 820).filter((c) => c.x < 240);
  const ids = sidebar().map((c) => c.id);
  const group = ids.indexOf("nav:4:group");
  expect(ids.slice(group + 1, group + 5)).toEqual(["nav:4", "nav:2", "nav:3", "nav:6"]);
  await view.activate("nav:4:group");
  expect(model.section).toBe(4);
  for (const [section, title] of [
    [4, "Inside the wave"],
    [2, "Public via pier"],
    [3, "Certificates"],
  ] as const) {
    await view.activate(`nav:${section}`);
    expect(model.section).toBe(section);
    const marked = sidebar().filter((c) => c.value === "true");
    expect(marked.map((c) => c.id)).toEqual([`nav:${section}`]);
    expect(view.controls(1100, 820).find((c) => c.id === "heading")?.text).toBe(title);
  }
});

test("diagnostics lead with a firewall that blocks files, and copy the command", async () => {
  const { view, tray, copied } = setup();
  const has = () => view.controls(1100, 820).some((c) => c.id === "receive-command");
  await view.activate("nav:6");
  expect(has()).toBe(false);
  const command = "sudo ufw allow in on wave0 to any port 47474 proto tcp";
  const next = Status.parse(tray.status);
  for (const profile of next.profiles.slice(0, 1))
    profile.filedropFirewall = { tool: "ufw", interface: "wave0", command };
  tray.accept(next);
  expect(has()).toBe(true);
  for (const c of view.controls(1100, 820)) expect(c.y + c.h).toBeLessThanOrEqual(820);
  await view.activate("copy-receive-command");
  expect(copied).toEqual([command]);
});

test("leaving needs a fresh confirmation after changing wave at the same server", async () => {
  const { view, requests } = setup();
  await view.activate("nav:7");
  await view.activate("leave");
  view.change("wave", "b");
  await view.activate("leave");
  expect(requests).toEqual([]);
  await view.activate("leave");
  expect(requests).toEqual([{ command: "logout", controlUrl: "b" }]);
});

test("private drafts survive navigation and a daemon outage prevents commands", async () => {
  const { view, model, tray, requests } = setup();
  await view.activate("nav:4");
  await view.activate("add-item");
  view.change("name", "preview");
  view.change("target", "http://localhost:8000");
  view.change("wave", "b");
  await view.activate("add-item");
  view.change("name", "different");
  view.change("wave", "a");
  expect(model.draft("a", true).name).toBe("preview");
  tray.disconnect("unreachable");
  await view.activate("save-private");
  await view.activate("toggle");
  expect(requests).toEqual([]);
  expect(view.controls(1100, 820).find((c) => c.id === "save-private")?.enabled).toBe(false);
  tray.accept(Status.parse({ ...tray.status }));
  await view.activate("save-private");
  expect(requests).toEqual([
    { command: "serve", controlUrl: "a", name: "preview", localUrl: "http://localhost:8000" },
  ]);
});

test("adding and editing are separate forms, and neither shows over the list", async () => {
  const { view, model } = setup();
  const control = (id: string) => view.controls(1100, 820).find((c) => c.id === id);
  model.localServices.set("a", [
    {
      profileId: "a",
      ipv4: null,
      ipv6: null,
      name: "demo",
      localUrl: "http://localhost:8080",
      state: "listening",
      url: "http://demo.first",
      detail: null,
    },
  ]);
  await view.activate("nav:4");
  expect(control("name")).toBeUndefined();
  expect(control("sharing-select")).toMatchObject({ kind: "choice", value: "demo" });
  await view.activate("edit-item");
  expect(control("heading")?.text).toBe("Edit “demo”");
  expect(control("name")).toMatchObject({ text: "demo", enabled: false });
  expect(control("target")?.text).toBe("http://localhost:8080");
  expect(control("sharing-select")).toBeUndefined();
  await view.activate("cancel-edit");
  await view.activate("add-item");
  expect(control("heading")?.text).toBe("New service");
  expect(control("name")).toMatchObject({ text: "", enabled: true });
});

test("a finished join empties its form", async () => {
  const { view } = setup();
  await view.activate("nav:1");
  view.change("server", "https://other.example");
  await view.activate("new-wave");
  await view.activate("join");
  expect(view.server).toBe("https://");
  expect(view.newWave).toBe(false);
});

test("unsupported private services do not expose an enabled save action", async () => {
  const { view, model, requests, tray } = setup();
  tray.accept(Status.parse({ ...tray.status, daemon: { version: "old", platform: "win32-x64" } }));
  await view.activate("nav:4");
  expect(view.controls(1100, 820).find((c) => c.id === "add-item")?.enabled).toBe(false);
  model.startNew("a");
  expect(view.controls(1100, 820).find((c) => c.id === "save-private")?.enabled).toBe(false);
  await view.activate("save-private");
  expect(requests).toEqual([]);
  expect(model.supports("private-services")).toBe(false);
});

test("all desktop pages have unique control IDs and stay within their logical canvas", async () => {
  const { view } = setup();
  for (const section of [0, 1, 2, 3, 4, 5, 6, 7, 8]) {
    await view.activate(`nav:${section}`);
    const controls = view.controls(1100, 820);
    expect(new Set(controls.map((c) => c.id)).size).toBe(controls.length);
    for (const c of controls) {
      expect(c.x + c.w).toBeLessThanOrEqual(1100);
      expect(c.y + c.h).toBeLessThanOrEqual(820);
    }
  }
});
