import { describe, expect, test } from "bun:test";
import { DARWIN_TRAY_PLIST } from "../src/install.ts";
import {
  consoleUserId,
  restartTrayForVersion,
  TRAY_MARKER,
  trayRestartCommands,
} from "../src/tray-restart.ts";

/** @t238 -- the macOS tray follows the daemon's version. */

describe("consoleUserId", () => {
  test("is the owner of /dev/console", () => {
    expect(consoleUserId(() => ({ uid: 501 }))).toBe(501);
  });

  test("is nobody at the login window, where root owns the console", () => {
    expect(consoleUserId(() => ({ uid: 0 }))).toBeUndefined();
  });

  test("is nobody where there is no console to look at", () => {
    expect(
      consoleUserId(() => {
        throw new Error("ENOENT");
      }),
    ).toBeUndefined();
  });
});

describe("trayRestartCommands", () => {
  test("loads the job into the user's session, then restarts it from the binary on disk", () => {
    expect(trayRestartCommands(501)).toEqual([
      ["launchctl", "bootstrap", "gui/501", DARWIN_TRAY_PLIST],
      ["launchctl", "kickstart", "-k", "gui/501/net.wave.tray"],
    ]);
  });
});

describe("restartTrayForVersion", () => {
  const STATE = "/var/lib/wave/state.json";
  const MARKER = `/var/lib/wave/${TRAY_MARKER}`;

  const harness = (answer: (command: string[]) => { code: number; output: string } = () => ok) => {
    const files = new Map<string, string>();
    const commands: string[][] = [];
    const logs: string[] = [];
    return {
      files,
      commands,
      logs,
      options: {
        statePath: STATE,
        version: "0.25.2",
        platform: "darwin" as NodeJS.Platform,
        uid: 501 as number | undefined,
        run: async (command: string[]) => {
          commands.push(command);
          return answer(command);
        },
        log: (message: string) => logs.push(message),
        read: (path: string) => files.get(path) ?? null,
        write: (path: string, content: string) => void files.set(path, content),
      },
    };
  };
  const ok = { code: 0, output: "" };

  test("restarts the tray of the console user on the first start of a version", async () => {
    const h = harness();
    expect(await restartTrayForVersion(h.options)).toBe(true);
    expect(h.commands).toEqual(trayRestartCommands(501));
    expect(h.files.get(MARKER)).toBe("0.25.2\n");
    expect(h.logs).toEqual(["restarted the tray for 0.25.2"]);
  });

  test("does it once per version, not on every start of the daemon", async () => {
    const h = harness();
    await restartTrayForVersion(h.options);
    h.commands.length = 0;
    expect(await restartTrayForVersion(h.options)).toBe(false);
    expect(h.commands).toEqual([]);
  });

  test("does it again when the version changes (the next update)", async () => {
    const h = harness();
    await restartTrayForVersion(h.options);
    h.commands.length = 0;
    expect(await restartTrayForVersion({ ...h.options, version: "0.25.3" })).toBe(true);
    expect(h.commands).toEqual(trayRestartCommands(501));
    expect(h.files.get(MARKER)).toBe("0.25.3\n");
  });

  test("restarts a tray that has no marker yet, an installation from before this existed", async () => {
    const h = harness();
    h.files.set(MARKER, "0.25.1\n");
    expect(await restartTrayForVersion(h.options)).toBe(true);
  });

  test("a job that is already loaded is no failure: bootstrap answers 5", async () => {
    const h = harness((command) =>
      command[1] === "bootstrap" ? { code: 5, output: "Bootstrap failed: 5" } : ok,
    );
    expect(await restartTrayForVersion(h.options)).toBe(true);
    expect(h.commands.map((command) => command[1])).toEqual(["bootstrap", "kickstart"]);
    expect(h.logs).toEqual(["restarted the tray for 0.25.2"]);
  });

  test("says so when the restart fails, and does not try again at every start", async () => {
    const h = harness((command) =>
      command[1] === "kickstart" ? { code: 113, output: "Could not find service" } : ok,
    );
    await restartTrayForVersion(h.options);
    expect(h.logs).toHaveLength(1);
    expect(h.logs[0]).toContain("kickstart -k gui/501/net.wave.tray failed (113): Could not find service");
    expect(h.files.get(MARKER)).toBe("0.25.2\n");
  });

  test("with nobody at the console there is nothing to restart; the next login starts a new tray", async () => {
    const h = harness();
    expect(await restartTrayForVersion({ ...h.options, uid: undefined })).toBe(false);
    expect(h.commands).toEqual([]);
    expect(h.files.get(MARKER)).toBe("0.25.2\n");
  });

  test("Linux and Windows are left alone", async () => {
    for (const platform of ["linux", "win32"] as const) {
      const h = harness();
      expect(await restartTrayForVersion({ ...h.options, platform })).toBe(false);
      expect(h.commands).toEqual([]);
      expect(h.files.size).toBe(0);
    }
  });

  test("a marker that cannot be written is reported, not thrown", async () => {
    const h = harness();
    const failing = {
      ...h.options,
      write: () => {
        throw new Error("read-only");
      },
    };
    expect(await restartTrayForVersion(failing)).toBe(true);
    expect(h.logs.some((line) => line.includes("could not remember the tray restart"))).toBe(true);
  });
});
