import { CString, ptr } from "bun:ffi";
import { describe, expect, test } from "bun:test";
import { ExposedList, type Request, Status } from "@wave/ipc";
import { TrayController } from "../src/controller.ts";
import { ManagementController } from "../src/management.ts";
import type { Id } from "../src/objc.ts";

describe.if(process.platform === "darwin")("native management lifecycle", () => {
  test("pushes preserve native inputs, wave switching restores drafts, and disconnection disables writes", async () => {
    const { MacosManagementWindow } = await import("../src/management-macos.ts");
    const { msg, msg1, msgInt, msg1Int, msgSize, nsString, withAutoreleasePool } = await import(
      "../src/objc.ts"
    );
    const requests: Request[] = [];
    const tray = new TrayController(
      async (request) => {
        requests.push(request);
        return { type: "ok" };
      },
      () => {},
    );
    tray.accept(
      Status.parse({
        profiles: [
          {
            id: "one",
            controlUrl: "https://control.example",
            state: "up",
            label: "same",
            addresses: ["10.64.0.99/32"],
            self: { hostname: "Mac", dnsName: "mac.one.example", ipv4: "10.64.0.2", ipv6: "fd00::2" },
          },
          { id: "two", controlUrl: "https://control.example", state: "up", label: "same" },
        ],
      }),
    );
    const model = new ManagementController(tray, () => {});
    model.section = 2;
    const window = new MacosManagementWindow(model, () => {});
    const native = window as unknown as {
      window: Id;
      fields: Map<string, Id>;
      controls: Map<number, Id>;
      profiles: Id;
      tabs: Id;
      action(tag: number): void;
      updateChannel: Id;
      output: Id;
      waveHeader: Id;
      review: Id;
      rowViews: Map<string, { view: Id }>;
      directory: Id;
      leaveExplanation: Id;
      connectionFields: Map<number, { value: Id; text: string }>;
    };
    const field = native.fields.get("name") as Id;
    const value = () => new CString(msg(msg(field, "stringValue"), "UTF8String")).toString();
    try {
      withAutoreleasePool(() => {
        window.prepare();
        expect(Number(msg(native.profiles, "numberOfItems"))).toBe(2);
        expect(
          new CString(msg(msg(native.controls.get(10) as Id, "accessibilityLabel"), "UTF8String")).toString(),
        ).toBe("Disconnect");
        msg1(field, "setStringValue:", nsString("unfinished-entry"));
        for (let i = 0; i < 50; i++) window.prepare();
        expect(native.fields.get("name")).toBe(field);
        expect(value()).toBe("unfinished-entry");
        expect(Number(msg(native.tabs, "segmentCount"))).toBe(2);
        native.action(107);
        window.prepare();
        expect(model.section).toBe(7);
        expect(Number(msg(native.controls.get(100) as Id, "state"))).toBe(1);
        expect(native.connectionFields.get(122)?.text).toBe("10.64.0.2"); // Never a service's address.
        expect(native.connectionFields.get(123)?.text).toBe("fd00::2");
        expect(Number(msg(native.leaveExplanation, "isHidden"))).toBe(1);
        native.action(13);
        window.prepare();
        expect(Number(msg(native.leaveExplanation, "isHidden"))).toBe(0);
        expect(tray.pending.size).toBe(0); // First click only reveals the confirmation.
        native.action(109);
        window.prepare();
        expect(Number(msg(native.leaveExplanation, "isHidden"))).toBe(1);
        expect(requests).toHaveLength(0);
        native.action(107);
        window.prepare();
        expect(model.section).toBe(0);
        expect(value()).toBe("unfinished-entry");
        native.action(106);
        window.prepare();
        expect(model.section).toBe(3);
        expect(Number(msg(native.controls.get(106) as Id, "isEnabled"))).toBe(1);
        native.action(108);
        window.prepare();
        expect(value()).toBe("unfinished-entry");
        msgInt(native.profiles, "selectItemAtIndex:", 1);
        native.action(1);
        window.prepare();
        expect(value()).toBe("");
        tray.accept(
          Status.parse({
            ...tray.status,
            daemon: {
              version: "1.0.0",
              platform: "darwin-arm64",
              update: { autoUpdate: true, wish: "stable", state: "idle" },
            },
          }),
        );
        model.section = 5;
        window.prepare();
        msgInt(native.updateChannel, "selectItemAtIndex:", 2);
        msgInt(native.controls.get(71) as Id, "setState:", 0);
        window.prepare();
        expect(Number(msg(native.updateChannel, "indexOfSelectedItem"))).toBe(2);
        expect(Number(msg(native.controls.get(71) as Id, "state"))).toBe(0);
        expect(Number(msg(native.controls.get(73) as Id, "isEnabled"))).toBe(0);
        expect(Number(msg(native.waveHeader, "isHidden"))).toBe(1);
        msgInt(native.profiles, "selectItemAtIndex:", 0);
        native.action(1);
        window.prepare();
        expect(value()).toBe("unfinished-entry");
        model.section = 2;
        model.piers.set("one", {
          checkedAt: Date.now(),
          list: ExposedList.parse({
            controlUrl: "https://control.example",
            profileId: "one",
            allowed: true,
            zone: "pier.team.example",
            pier: { publicIpv4: "192.0.2.1", publicIpv6: null },
            names: [],
          }),
        });
        window.prepare();
        native.action(31);
        window.prepare();
        expect(requests).toHaveLength(0); // Review is not a publication.
        expect(Number(msg(native.review, "isHidden"))).toBe(0);
        msg1(field, "setStringValue:", nsString("changed-after-review"));
        native.action(36);
        window.prepare();
        expect(requests).toHaveLength(0); // Changed input requires another review.
        native.action(36);
        expect(tray.pending.has("one")).toBe(true);
        // One stable native empty-state row across heartbeat pushes.
        model.section = 0;
        window.prepare();
        const emptyRow = native.rowViews.get("empty")?.view;
        window.prepare();
        expect(native.rowViews.get("empty")?.view).toBe(emptyRow);
        tray.accept(
          Status.parse({
            ...tray.status,
            profiles: tray.status?.profiles.map((profile) => ({
              ...profile,
              peers: [
                {
                  hostname: "Cluster",
                  dnsName: "cluster.example",
                  ipv4: "10.64.0.2",
                  ipv6: "",
                  via: "relay",
                  services: Array.from({ length: 60 }, (_, i) => ({
                    name: `service-${i}`,
                    dnsName: `s${i}.example`,
                    ipv4: "10.64.0.2",
                    url: `https://s${i}.example`,
                  })),
                },
              ],
            })),
          }),
        );
        window.prepare();
        expect(native.rowViews.size).toBe(50);
        native.action(17);
        window.prepare();
        expect(native.rowViews.size).toBe(60);
        msgSize(native.window, "setContentSize:", 820, 520);
        const content = msg(native.window, "contentView");
        msg(content, "layoutSubtreeIfNeeded");
        const rect = (view: Id) => {
          const data = new Float64Array(4);
          const box = msg1(view, "valueForKey:", nsString("frame"));
          msg1Int(box, "getValue:size:", ptr(data), data.byteLength);
          return { x: data[0] ?? 0, y: data[1] ?? 0, width: data[2] ?? 0, height: data[3] ?? 0 };
        };
        expect(rect(content).width).toBe(820);
        expect(rect(content).height).toBe(520);
        const columns = [...native.rowViews.values()].slice(0, 2).map(({ view }) => {
          const row = msgInt(msg(view, "arrangedSubviews"), "objectAtIndex:", 0);
          const actions = msgInt(msg(row, "arrangedSubviews"), "objectAtIndex:", 2);
          const bounds = rect(actions);
          expect(bounds.x + bounds.width).toBeLessThanOrEqual(rect(row).width + 1);
          return bounds.x;
        });
        expect(columns[0]).toBe(columns[1]);
        msg1(native.fields.get("search") as Id, "setStringValue:", nsString("service-59"));
        native.action(14);
        window.prepare();
        expect(native.rowViews.size).toBe(1);
        expect([...native.rowViews.keys()][0]).toContain("https://s59.example");
        model.section = 2;
        msg1(field, "setStringValue:", nsString("unfinished-entry"));
        tray.disconnect("unreachable");
        window.prepare();
        expect(Number(msg(native.controls.get(31) as Id, "isEnabled"))).toBe(0);
        model.selected = "two";
        window.update(); // Still hidden: even a different profile does not touch fields.
        expect(value()).toBe("unfinished-entry");
        window.prepare();
        expect(value()).toBe("");
      });
      await Promise.all(tray.pending.values());
      expect(requests[0]).toMatchObject({
        command: "expose",
        name: "changed-after-review",
        controlUrl: "one",
      });
    } finally {
      window.destroy();
    }
    window.update(); // Late pushes after destruction are harmless.
  });
});
