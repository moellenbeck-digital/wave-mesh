import { describe, expect, test } from "bun:test";
import { devicePickerCommand, parseDevicePick } from "../src/device-picker.ts";
import type { TargetWave } from "../src/filedrop-dialogs.ts";

/**
 * The device window of macOS and Windows (#230). Neither opens here: what is
 * checked is what goes in, what comes out, and -- for macOS, whose script is
 * JavaScript -- that the script itself answers with the right device, against
 * a stand-in for AppKit.
 */
const waves: TargetWave[] = [
  {
    name: "home",
    devices: [
      { index: 4, label: "nas" },
      { index: 7, label: "nas" },
    ],
  },
  { name: "work", devices: [{ index: 2, label: 'pi"; $(id)' }] },
];

describe("the device window", () => {
  test("exists for macOS and Windows, with every text in the environment", () => {
    expect(devicePickerCommand("linux", "t", "b", waves, "c")).toBeNull();
    for (const platform of ["darwin", "win32"] as const) {
      const command = devicePickerCommand(platform, "Send $(id)", "Who?", waves, "Cancel");
      expect(command?.argv.join(" ")).not.toContain("$(id)");
      expect(command?.env.WAVE_DLG_TITLE).toBe("Send $(id)");
      const data = JSON.parse(command?.env.WAVE_DLG_DATA ?? "");
      expect(data.waves[0].devices.map((d: { label: string }) => d.label)).toEqual(["nas", "nas (2)"]);
      expect(data.waves[1]).toEqual({ name: "work", devices: [{ index: 2, label: 'pi"; $(id)' }] });
    }
  });

  test("the Windows script fits on a command line", () => {
    const command = devicePickerCommand("win32", "t", "b", waves, "c");
    // 32,767 characters is what CreateProcess takes.
    expect(command?.argv.join(" ").length).toBeLessThan(16_000);
  });

  test("an answer, a cancel, and no answer at all are three things", () => {
    expect(parseDevicePick("picked:12\r\n")).toBe(12);
    expect(parseDevicePick("cancelled\n")).toBeNull();
    expect(parseDevicePick("")).toBeUndefined();
    expect(parseDevicePick("picked:")).toBeUndefined();
  });

  test("the macOS script answers with the device of the wave that is shown", () => {
    expect(runMacos(waves, (ui) => ui.send())).toBe("picked:4");
    expect(
      runMacos(waves, (ui) => {
        ui.select(1);
        ui.send();
      }),
    ).toBe("picked:7");
    expect(
      runMacos(waves, (ui) => {
        ui.select(1);
        ui.wave(1);
        expect(ui.rows()).toEqual(['pi"; $(id)']);
        ui.send();
      }),
    ).toBe("picked:2");
    expect(runMacos(waves, (ui) => ui.cancel())).toBe("cancelled");
    expect(runMacos(waves.slice(1), (ui) => ui.send())).toBe("picked:2");
  });
});

interface Ui {
  select(row: number): void;
  wave(index: number): void;
  rows(): string[];
  send(): void;
  cancel(): void;
}

/** Runs the osascript program with an AppKit that draws nothing and lets `act` click. */
function runMacos(shown: TargetWave[], act: (ui: Ui) => void): string {
  const command = devicePickerCommand("darwin", "Send", "Who?", shown, "Cancel");
  type Method = { implementation: (...args: unknown[]) => unknown };
  let methods: Record<string, Method> = {};
  const call = (name: string, ...args: unknown[]) => methods[name]?.implementation(...args);

  // Anything not named answers with something that can be called, read and set.
  const stub = (own: Record<string, unknown> = {}): unknown =>
    new Proxy(() => {}, {
      get: (_t, key) => {
        if (typeof key === "symbol") return undefined;
        const value = Object.getOwnPropertyDescriptor(own, key);
        if (value) return value.get ? value.get.call(own) : value.value;
        own[key] = stub();
        return own[key];
      },
      set: (_t, key, value) => {
        own[key as string] = value;
        return true;
      },
      apply: () => stub(),
    });

  let labels: string[] = [];
  const table = {
    selectedRow: -1,
    get reloadData() {
      this.selectedRow = -1;
      const count = Number(call("numberOfRowsInTableView:"));
      labels = Array.from({ length: count }, (_, row) => {
        const view = call("tableView:viewForTableColumn:row:", null, null, row);
        expect(view).toBeDefined();
        return texts.at(-1) ?? "";
      });
      return undefined;
    },
    selectRowIndexesByExtendingSelection(row: number) {
      this.selectedRow = row;
      call("tableViewSelectionDidChange:", null);
    },
    respondsToSelector: () => true,
  };
  const texts: string[] = [];
  const field = () => stub();
  const ui: Ui = {
    select: (row) => table.selectRowIndexesByExtendingSelection(row),
    wave: (index) => call("waveChanged:", { indexOfSelectedItem: index }),
    rows: () => labels,
    send: () => call("send:", null),
    cancel: () => call("cancel:", null),
  };
  const known: Record<string, unknown> = {
    NSProcessInfo: { processInfo: { environment: { objectForKey: (key: string) => command?.env[key] } } },
    NSIndexSet: { indexSetWithIndex: (row: number) => row },
    NSTableView: { alloc: { initWithFrame: () => stub(table) } },
    NSTextField: { alloc: { initWithFrame: field } },
    NSApplication: { sharedApplication: stub({ runModalForWindow: () => act(ui) }) },
  };
  const bridge = new Proxy(
    (value: unknown) => {
      if (typeof value === "string") texts.push(value);
      return value;
    },
    {
      get: (target, key) => known[key as string] ?? Reflect.get(target, key) ?? stub(),
    },
  );
  const objc = {
    import: () => {},
    unwrap: (value: unknown) => value,
    registerSubclass: (spec: { methods: typeof methods }) => {
      methods = spec.methods;
    },
  };
  return new Function("$", "ObjC", `${command?.argv.at(-1)}\nreturn run();`)(bridge, objc);
}
