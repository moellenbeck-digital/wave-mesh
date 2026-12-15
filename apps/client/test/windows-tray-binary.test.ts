import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { install } from "../src/install.ts";
import { refreshTrayBinary, withoutConsole, writeTrayBinary } from "../src/windows-tray-binary.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "wave-tray-exe-"));
  dirs.push(dir);
  return dir;
};

const HEADER = 0x80;
const FIELD = HEADER + 92;

/** As much of a PE file as anything here reads. */
function exe(payload: string, subsystem = 3): Buffer {
  const head = Buffer.alloc(0x200);
  head.write("MZ", 0, "latin1");
  head.writeUInt32LE(HEADER, 0x3c);
  head.write("PE\0\0", HEADER, "latin1");
  head.writeUInt16LE(subsystem, FIELD);
  return Buffer.concat([head, Buffer.from(payload)]);
}

describe("the tray's copy of wave.exe", () => {
  test("differs in the subsystem and in nothing else", () => {
    const original = exe("v1");
    const copy = withoutConsole(original);
    expect(copy.equals(exe("v1", 2))).toBe(true);
    expect(original.readUInt16LE(FIELD)).toBe(3);
  });

  test("is not made from something that is no console executable", () => {
    expect(() => withoutConsole(Buffer.from("wave"))).toThrow("not a Windows executable");
    expect(() => withoutConsole(exe("driver", 1))).toThrow("unexpected subsystem 1");
  });

  test("is written once and then only when wave.exe changed", () => {
    const dir = tempDir();
    const binary = join(dir, "wave.exe");
    const tray = join(dir, "wave-tray.exe");
    writeFileSync(binary, exe("v1"));
    expect(writeTrayBinary(binary)).toBe(true);
    expect(writeTrayBinary(binary)).toBe(false);

    writeFileSync(binary, exe("v2"));
    refreshTrayBinary(binary, () => {});
    expect(readFileSync(tray).equals(exe("v2", 2))).toBe(true);
  });

  test("the daemon makes none where the install set up no tray", () => {
    const dir = tempDir();
    writeFileSync(join(dir, "wave.exe"), exe("v1"));
    refreshTrayBinary(join(dir, "wave.exe"), () => {});
    expect(existsSync(join(dir, "wave-tray.exe"))).toBe(false);
  });

  test("a copy that cannot be refreshed is said and does not stop the daemon", () => {
    const dir = tempDir();
    writeFileSync(join(dir, "wave.exe"), "broken");
    writeFileSync(join(dir, "wave-tray.exe"), "old");
    const said: string[] = [];
    refreshTrayBinary(join(dir, "wave.exe"), (message) => said.push(message));
    expect(said.join()).toContain("could not refresh");
    expect(readFileSync(join(dir, "wave-tray.exe"), "utf8")).toBe("old");
  });

  test("comes with the install, and under --no-tray only where there was one", async () => {
    const programFiles = process.env.PROGRAMFILES;
    try {
      for (const [noTray, before, after] of [
        [false, false, true],
        [true, false, false],
        [true, true, true],
      ] as const) {
        const dir = tempDir();
        process.env.PROGRAMFILES = dir;
        const self = join(dir, "new-wave.exe");
        const tray = join(dir, "wave-tray.exe");
        writeFileSync(self, exe("new"));
        if (before) writeFileSync(tray, exe("old", 2));
        await install(
          { platform: "win32", binaryPath: join(dir, "wave.exe"), selfPath: self, user: "robin", noTray },
          async () => ({ code: 0, output: "" }),
          () => {},
        );
        expect(existsSync(tray)).toBe(after);
        if (after) expect(readFileSync(tray).equals(exe("new", 2))).toBe(true);
      }
    } finally {
      if (programFiles === undefined) delete process.env.PROGRAMFILES;
      else process.env.PROGRAMFILES = programFiles;
    }
  });
});
