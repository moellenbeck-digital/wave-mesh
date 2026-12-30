import type { Pointer } from "bun:ffi";
import { afterEach, describe, expect, test } from "bun:test";
import { Status } from "@wave/ipc";
import { TrayController } from "../src/controller.ts";
import { ManagementController } from "../src/management.ts";
import { DesktopManagement } from "../src/management-desktop.ts";
import type { GtkManagementWindow } from "../src/management-gtk.ts";
import { managementWords } from "../src/management-messages.ts";
import { setLocale } from "../src/messages.ts";

const status = Status.parse({
  profiles: [{ id: "one", label: "Team", controlUrl: "https://control.example", state: "up" }],
});
afterEach(() => setLocale("en"));
test("Linux uses device wording in both languages without changing Mac or Windows labels", () => {
  for (const language of ["en", "de"] as const) {
    setLocale(language);
    expect(managementWords("linux").navigation[2]).not.toContain("Mac");
    expect(managementWords("linux").navigation[2]).not.toContain("PC");
    expect(managementWords("darwin").navigation[2]).toContain("Mac");
    expect(managementWords("win32").navigation[2]).toContain("PC");
    const model = new ManagementController(
      new TrayController(
        async () => ({ type: "ok" }),
        () => {},
      ),
      () => {},
    );
    model.tray.accept(status);
    const presentation = new DesktopManagement(
      model,
      () => {},
      () => {},
      "linux",
    );
    expect(presentation.controls(1000, 700).find((c) => c.id === "nav:4:group")?.text).toBe(
      managementWords("linux").navigation[2],
    );
  }
});

describe.if(process.platform === "linux" && process.env.WAVE_TEST_GTK === "1")(
  "GTK management lifecycle",
  () => {
    let window: GtkManagementWindow | undefined;
    afterEach(() => window?.destroy());
    test("factory opens one main window; hidden updates stay lazy and visible pushes retain entries", async () => {
      const { createManagementWindow } = await import("../src/management-window.ts");
      let commands = 0;
      const tray = new TrayController(
        async () => {
          commands++;
          return { type: "ok" };
        },
        () => window?.update(),
      );
      const model = new ManagementController(tray, () => window?.update());
      tray.accept(status);
      window = (await createManagementWindow(model, () => {}, "linux")) as GtkManagementWindow;
      const native = window as unknown as {
        window: Pointer;
        body: { widgets: Map<string, { control: Pointer }> };
      };
      window.update();
      expect(native.body.widgets.size).toBe(0);
      window.open();
      const search = native.body.widgets.get("search")?.control;
      expect(search).toBeTruthy();
      const { gtk } = await import("../src/gtk.ts");
      for (let n = 0; n < 20; n++) tray.accept(Status.parse(status));
      await Bun.sleep(50);
      expect(native.body.widgets.get("search")?.control).toBe(search);
      expect(commands).toBe(0);
      gtk.symbols.gtk_widget_set_visible(native.window, false);
      model.section = 1;
      window.update();
      await Bun.sleep(50);
      expect(native.body.widgets.has("search")).toBe(true);
      window.open();
      expect(native.body.widgets.has("server")).toBe(true);
      expect(native.body.widgets.has("search")).toBe(false);
      expect(commands).toBe(0);
      window.destroy();
      window.destroy();
      window.update();
    });
  },
);
