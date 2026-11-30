/** Exercise the packaged CLI through a real D-Bus StatusNotifier host. No daemon. */
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(new URL("../../../apps/tray/package.json", import.meta.url));
const dbus = require("dbus-next");
const bus = dbus.sessionBus();
let service = "";
class Watcher extends dbus.interface.Interface {
  constructor() {
    super("org.kde.StatusNotifierWatcher");
  }
  RegisterStatusNotifierItem(name: string) {
    service = name;
  }
}
Watcher.configureMembers({ methods: { RegisterStatusNotifierItem: { inSignature: "s", outSignature: "" } } });
bus.export("/StatusNotifierWatcher", new Watcher());
await bus.requestName("org.kde.StatusNotifierWatcher", 0);
const binary =
  process.env.WAVE_UI_BINARY ?? `/repo/dist/wave-linux-${process.arch === "arm64" ? "arm64" : "amd64"}`;
const child = Bun.spawn([binary, "tray"], {
  env: { ...process.env, WAVE_SOCKET: "/tmp/wavemesh-missing-test-daemon.sock", WAVE_LANG: "en" },
  stdout: "pipe",
  stderr: "pipe",
});
const stdout = new Response(child.stdout).text(),
  stderr = new Response(child.stderr).text();
async function visible() {
  const p = Bun.spawn(["xdotool", "search", "--onlyvisible", "--name", "^wavemesh$"], {
    stdout: "pipe",
    stderr: "ignore",
  });
  const text = await new Response(p.stdout).text();
  await p.exited;
  return text.trim().split("\n").filter(Boolean);
}
try {
  for (let i = 0; i < 80 && !service; i++) await Bun.sleep(100);
  assert.ok(service, "Compiled tray registers with the real D-Bus host");
  const proxy = await bus.getProxyObject(service, "/StatusNotifierItem");
  const item = proxy.getInterface("org.kde.StatusNotifierItem");
  await item.Activate(0, 0);
  let ids: string[] = [];
  for (let i = 0; i < 30 && !ids.length; i++) {
    await Bun.sleep(100);
    ids = await visible();
  }
  assert.equal(ids.length, 1, "Tray activation opens one management window");
  const id = ids[0];
  assert.ok(id);
  const p = Bun.spawn([
    "import",
    "-window",
    id,
    `${process.env.WAVE_UI_OUTPUT ?? "/artifacts"}/linux-compiled-no-daemon.png`,
  ]);
  await p.exited;
  await item.Activate(0, 0);
  await Bun.sleep(200);
  assert.deepEqual(await visible(), ids, "Repeated activation reuses that window");
  assert.equal(child.exitCode, null, "Compiled tray remains alive");
  console.log("Compiled Linux binary: D-Bus registration, one main window, repeated activation passed");
} finally {
  child.kill("SIGTERM");
  await child.exited;
  const error = await stderr;
  await stdout;
  bus.disconnect();
  assert.ok(!/Gtk-(CRITICAL|ERROR)|Segmentation fault/.test(error), error);
}
