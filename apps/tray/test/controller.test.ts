import { expect, test } from "bun:test";
import { DAEMON_CLOSED, type Response, Status } from "@wave/ipc";
import { TrayController } from "../src/controller.ts";
import { windowView } from "../src/window-view.ts";

const snapshot = Status.parse({ profiles: [{ controlUrl: "https://control.example", state: "up" }] });

test("a closed update socket is unconfirmed until the new daemon version is observed", async () => {
  const controller = new TrayController(
    async () => {
      throw new Error(DAEMON_CLOSED);
    },
    () => {},
  );
  const before = Status.parse({ daemon: { version: "1.0.0", platform: "darwin-arm64" } });
  controller.accept(before);
  await controller.execute("device", { command: "update", install: true });
  expect(controller.errors.get("device")?.message).toContain("verify the version");
  controller.accept(before);
  expect(controller.errors.has("device")).toBe(true);
  controller.accept(Status.parse({ daemon: { version: "1.1.0", platform: "darwin-arm64" } }));
  expect(controller.errors.has("device")).toBe(false);
});

test("old UAPI measurements are visible independently of the control socket", () => {
  const status = Status.parse({
    profiles: [
      { controlUrl: "https://control.example", state: "up", wireguardUpdatedAt: Date.now() - 30_000 },
    ],
  });
  expect(windowView(status, "Mac").connections[0]?.detail).toContain("out of date");
});

test("disconnect preserves the last snapshot and disables stale controls", () => {
  const controller = new TrayController(
    async () => ({ type: "ok" }),
    () => {},
  );
  controller.accept(snapshot);
  controller.disconnect("unreachable");
  expect(controller.status).toBe(snapshot);
  const view = windowView(controller.status, "Mac", controller);
  expect(view.subtitle).toContain("last known state");
  expect(view.connections[0]?.busy).toBe(true);
  controller.accept(snapshot);
  expect(windowView(snapshot, "Mac", controller).connections[0]?.busy).toBe(false);
});

test("a double click shares one action; another profile stays independent", async () => {
  const response = Promise.withResolvers<Response>();
  let calls = 0;
  const controller = new TrayController(
    () => {
      calls++;
      return response.promise;
    },
    () => {},
  );
  controller.accept(snapshot);
  const first = controller.execute("one", { command: "up", controlUrl: "one" });
  const duplicate = controller.execute("one", { command: "up", controlUrl: "one" });
  const other = controller.execute("two", { command: "up", controlUrl: "two" });
  expect(duplicate).toBe(first);
  expect(controller.pending.size).toBe(2);
  await Promise.resolve();
  expect(calls).toBe(2);
  response.resolve({ type: "ok" });
  await Promise.all([first, other]);
  expect(controller.pending.size).toBe(0);
});

test("a refusal stays visible through status pushes, and a retry clears it", async () => {
  let refused = true;
  const controller = new TrayController(
    async () => (refused ? { type: "error", message: "port already used", notice: null } : { type: "ok" }),
    () => {},
  );
  const key = "https://control.example";
  controller.accept(snapshot);
  await controller.execute(key, { command: "up", controlUrl: key });
  controller.accept(snapshot);
  expect(windowView(snapshot, "Mac", controller).connections[0]?.detail).toBe("port already used");
  refused = false;
  const retried = controller.execute(key, { command: "up", controlUrl: key });
  expect(windowView(snapshot, "Mac", controller).connections[0]?.detail).toBe("Working…");
  await retried;
  expect(controller.errors.size).toBe(0);
});

test("transport exceptions become visible errors and release the busy state", async () => {
  const controller = new TrayController(
    async () => {
      throw new Error("socket lost");
    },
    () => {},
  );
  expect((await controller.execute("device", { command: "certs" })).type).toBe("error");
  expect(controller.pending.size).toBe(0);
  expect(windowView(null, "Mac", controller).subtitle).toContain("service");
  controller.accept(snapshot);
  expect(windowView(snapshot, "Mac", controller).subtitle).toBe("socket lost");
});
