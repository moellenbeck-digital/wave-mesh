import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { install, planInstall, type Runner, uninstall } from "../src/install.ts";
import {
  addPathEntry,
  addToMachinePath,
  hasPathEntry,
  type MachinePath,
  normalizePathEntry,
  parseMachinePath,
  pathEntryFor,
  readMachinePathCommand,
  removeFromMachinePath,
  removePathEntry,
  writeMachinePathCommand,
} from "../src/windows-path.ts";

const DIR = "C:\\Program Files\\wave";
const SYSTEM = "%SystemRoot%\\system32;%SystemRoot%;C:\\Windows\\System32\\Wbem";

describe("@t217 PATH entries", () => {
  test("add appends once and leaves the rest byte for byte", () => {
    const added = addPathEntry(SYSTEM, DIR);
    expect(added.changed).toBe(true);
    expect(added.value).toBe(`${SYSTEM};${DIR}`);
    // Variables stay variables.
    expect(added.value).toContain("%SystemRoot%\\system32");
  });

  test("add to an empty PATH or one that ends in a semicolon makes no empty segment", () => {
    expect(addPathEntry("", DIR).value).toBe(DIR);
    expect(addPathEntry("C:\\a;", DIR).value).toBe(`C:\\a;${DIR}`);
  });

  test("a duplicate is not added again", () => {
    const once = addPathEntry(SYSTEM, DIR).value;
    const twice = addPathEntry(once, DIR);
    expect(twice.changed).toBe(false);
    expect(twice.value).toBe(once);
  });

  test("case, a trailing backslash, slashes and quotes do not make a different entry", () => {
    for (const spelling of [
      "c:\\program files\\WAVE",
      `${DIR}\\`,
      `${DIR}\\\\`,
      "C:/Program Files/wave",
      `"${DIR}"`,
    ]) {
      expect(hasPathEntry(`C:\\a;${spelling}`, DIR)).toBe(true);
      expect(addPathEntry(`C:\\a;${spelling}`, DIR).changed).toBe(false);
    }
    expect(hasPathEntry("C:\\a;C:\\Program Files\\wave2", DIR)).toBe(false);
    expect(hasPathEntry("C:\\a;C:\\Program Files", DIR)).toBe(false);
  });

  test("a drive root keeps its backslash and is not confused with the drive", () => {
    expect(normalizePathEntry("C:\\")).toBe("c:\\");
    expect(normalizePathEntry("C:")).toBe("c:");
  });

  test("an empty entry is never added or matched", () => {
    expect(hasPathEntry("C:\\a;;C:\\b", "")).toBe(false);
    expect(removePathEntry("C:\\a;;C:\\b", "  ").changed).toBe(false);
  });

  test("remove takes out every spelling of the entry and nothing else", () => {
    const path = `%SystemRoot%\\system32;${DIR};C:\\Tools;c:\\program files\\wave\\;%USERPROFILE%\\bin`;
    const removed = removePathEntry(path, DIR);
    expect(removed.changed).toBe(true);
    expect(removed.value).toBe("%SystemRoot%\\system32;C:\\Tools;%USERPROFILE%\\bin");
  });

  test("remove from a PATH that does not have it changes nothing", () => {
    const removed = removePathEntry(SYSTEM, DIR);
    expect(removed.changed).toBe(false);
    expect(removed.value).toBe(SYSTEM);
  });

  test("add then remove gives back the original", () => {
    for (const original of [SYSTEM, `${SYSTEM};`, "", "C:\\only"]) {
      expect(removePathEntry(addPathEntry(original, DIR).value, DIR).value).toBe(original.replace(/;$/, ""));
    }
  });

  test("the entry is the directory of the binary, in Windows spelling", () => {
    expect(pathEntryFor("C:\\Program Files\\wave\\wave.exe")).toBe(DIR);
    expect(pathEntryFor("D:/apps/wave/wave.exe")).toBe("D:/apps/wave");
  });
});

/** The registry value as a machine would hold it, reached only through the commands. */
function fakeRegistry(initial: MachinePath | null) {
  const state = { path: initial, writes: [] as MachinePath[], calls: [] as string[][] };
  const run: Runner = async (command) => {
    state.calls.push(command);
    const script = command[command.length - 1] ?? "";
    if (script === readMachinePathCommand().at(-1)) {
      const value = state.path?.value ?? "";
      const kind = state.path?.kind ?? "ExpandString";
      return { code: 0, output: `WAVEPATH:${kind}:${Buffer.from(value, "utf16le").toString("base64")}` };
    }
    const base64 = /FromBase64String\('([^']*)'\)/.exec(script)?.[1];
    const kind = /RegistryValueKind\]::(\w+)/.exec(script)?.[1];
    if (base64 === undefined || kind === undefined) return { code: 0, output: "" };
    const written = {
      value: Buffer.from(base64, "base64").toString("utf16le"),
      kind: kind as MachinePath["kind"],
    };
    state.path = written;
    state.writes.push(written);
    return { code: 0, output: "" };
  };
  return { state, run };
}

describe("@t217 machine PATH through PowerShell", () => {
  test("the value survives the round trip, umlauts and variables included", async () => {
    const { state, run } = fakeRegistry({ value: "%SystemRoot%;C:\\Büro\\Tools", kind: "ExpandString" });
    expect(await addToMachinePath(run, DIR)).toEqual({ state: "changed" });
    expect(state.path).toEqual({ value: `%SystemRoot%;C:\\Büro\\Tools;${DIR}`, kind: "ExpandString" });
  });

  test("the stored type is kept", async () => {
    const { state, run } = fakeRegistry({ value: "C:\\a", kind: "String" });
    await addToMachinePath(run, DIR);
    expect(state.path?.kind).toBe("String");
  });

  test("a machine without a PATH value gets an expandable one", async () => {
    const { state, run } = fakeRegistry(null);
    await addToMachinePath(run, DIR);
    expect(state.path).toEqual({ value: DIR, kind: "ExpandString" });
  });

  test("a second add writes nothing", async () => {
    const { state, run } = fakeRegistry({ value: SYSTEM, kind: "ExpandString" });
    expect((await addToMachinePath(run, DIR)).state).toBe("changed");
    expect((await addToMachinePath(run, DIR)).state).toBe("unchanged");
    expect(state.writes).toHaveLength(1);
    expect(state.path?.value.split(";").filter((entry) => entry === DIR)).toHaveLength(1);
  });

  test("remove leaves every other entry as it was", async () => {
    const { state, run } = fakeRegistry({ value: `${SYSTEM};${DIR}`, kind: "ExpandString" });
    expect(await removeFromMachinePath(run, DIR)).toEqual({ state: "changed" });
    expect(state.path?.value).toBe(SYSTEM);
    expect((await removeFromMachinePath(run, DIR)).state).toBe("unchanged");
    expect(state.writes).toHaveLength(1);
  });

  test("a read that cannot be understood fails and writes nothing", async () => {
    const calls: string[][] = [];
    const run: Runner = async (command) => {
      calls.push(command);
      return { code: 0, output: "" };
    };
    const result = await addToMachinePath(run, DIR);
    expect(result.state).toBe("failed");
    expect(calls).toHaveLength(1);
  });

  test("a failing write is reported with the reason", async () => {
    const { run } = fakeRegistry({ value: "C:\\a", kind: "ExpandString" });
    const result = await addToMachinePath(
      async (command) =>
        command.at(-1)?.includes("SetValue") ? { code: 1, output: "Access denied" } : run(command),
      DIR,
    );
    expect(result).toEqual({ state: "failed", detail: "Access denied" });
  });

  test("a type other than the two string kinds is not touched", () => {
    expect(parseMachinePath("WAVEPATH:Binary:AAAA")).toBeNull();
  });

  test("the write script tells the running programs, bounded in time", () => {
    const script = writeMachinePathCommand({ value: DIR, kind: "ExpandString" }).at(-1) ?? "";
    expect(script).toContain("SendMessageTimeout");
    expect(script).toContain("0x1A");
    expect(script).toContain("'Environment'");
    expect(script).toContain("RegistryValueKind]::ExpandString");
    // Machine, not user.
    expect(script).toContain("LocalMachine");
    expect(script).not.toContain("CurrentUser");
  });

  test("the read script does not expand the variables", () => {
    expect(readMachinePathCommand().at(-1)).toContain("DoNotExpandEnvironmentNames");
  });
});

function windowsFixture() {
  const dir = mkdtempSync(join(tmpdir(), "wave-path-"));
  const self = join(dir, "new-wave.exe");
  writeFileSync(self, "x");
  // wireguard-go and wintun.dll are looked up beside the running binary.
  writeFileSync(join(dir, "wireguard.exe"), "x");
  writeFileSync(join(dir, "wintun.dll"), "x");
  const programFiles = process.env.PROGRAMFILES;
  process.env.PROGRAMFILES = dir;
  return {
    dir,
    self,
    restore: () => {
      if (programFiles === undefined) delete process.env.PROGRAMFILES;
      else process.env.PROGRAMFILES = programFiles;
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

describe("@t217 install and uninstall", () => {
  test("a second install leaves one entry, names it, and says to reopen shells", async () => {
    const { dir, self, restore } = windowsFixture();
    try {
      const entry = dir;
      const registry = fakeRegistry({ value: SYSTEM, kind: "ExpandString" });
      const options = { platform: "win32" as const, binaryPath: join(dir, "wave.exe"), selfPath: self };
      const first: string[] = [];
      expect(await install(options, registry.run, (m) => first.push(m))).toBe(0);
      const second: string[] = [];
      expect(await install(options, registry.run, (m) => second.push(m))).toBe(0);

      const path = registry.state.path?.value ?? "";
      expect(path.startsWith(`${SYSTEM};`)).toBe(true);
      expect(path.split(";").filter((part) => part.toLowerCase() === entry.toLowerCase())).toHaveLength(1);
      expect(registry.state.writes).toHaveLength(1);
      expect(registry.state.path?.kind).toBe("ExpandString");

      expect(first.join("\n")).toContain("added to the system PATH");
      expect(second.join("\n")).toContain("already in the system PATH");
      for (const said of [first, second]) {
        expect(said.join("\n")).toContain(entry);
        expect(said.join("\n")).toContain("already open do not see it");
      }
    } finally {
      restore();
    }
  });

  test("uninstall removes that entry and every other one stays", async () => {
    const { dir, self, restore } = windowsFixture();
    try {
      const registry = fakeRegistry({ value: SYSTEM, kind: "ExpandString" });
      const options = { platform: "win32" as const, binaryPath: join(dir, "wave.exe"), selfPath: self };
      await install(options, registry.run, () => {});
      expect(registry.state.path?.value).not.toBe(SYSTEM);
      const said: string[] = [];
      expect(await uninstall(options, registry.run, (m) => said.push(m))).toBe(0);
      expect(registry.state.path?.value).toBe(SYSTEM);
      expect(said.join("\n")).toContain("removed from the system PATH");
    } finally {
      restore();
    }
  });

  test("a PATH that cannot be edited is said, but the install still stands", async () => {
    const { dir, self, restore } = windowsFixture();
    try {
      const said: string[] = [];
      const code = await install(
        { platform: "win32", binaryPath: join(dir, "wave.exe"), selfPath: self },
        async (command) =>
          command.at(-1)?.includes("OpenSubKey") ? { code: 1, output: "denied" } : { code: 0, output: "" },
        (m) => said.push(m),
      );
      expect(code).toBe(0);
      expect(said.join("\n")).toContain("Could not change the system PATH");
    } finally {
      restore();
    }
  });

  test("the plan does not carry it: Linux and macOS never ask for a PATH", () => {
    for (const platform of ["linux", "darwin"] as const) {
      const plan = planInstall({ platform, binaryPath: "/usr/local/bin/wave", user: "robin" });
      const everything = JSON.stringify([plan.commands, plan.files, plan.notes, plan.optional]);
      expect(everything).not.toContain("powershell");
    }
  });
});
