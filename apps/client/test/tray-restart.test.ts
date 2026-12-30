import { describe, expect, test } from "bun:test";
import { DARWIN_TRAY_PLIST } from "../src/install.ts";
import {
  consoleUserId,
  followTrayVersion,
  MAX_TRAY_ATTEMPTS,
  readTrayMarker,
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
    expect(await restartTrayForVersion(h.options)).toBe("restarted");
    expect(h.commands).toEqual(trayRestartCommands(501));
    expect(h.files.get(MARKER)).toBe("0.25.2\n");
    expect(h.logs).toEqual(["restarted the tray for 0.25.2"]);
  });

  test("does it once per version, not on every start of the daemon", async () => {
    const h = harness();
    await restartTrayForVersion(h.options);
    h.commands.length = 0;
    expect(await restartTrayForVersion(h.options)).toBe("done");
    expect(h.commands).toEqual([]);
  });

  test("does it again when the version changes (the next update)", async () => {
    const h = harness();
    await restartTrayForVersion(h.options);
    h.commands.length = 0;
    expect(await restartTrayForVersion({ ...h.options, version: "0.25.3" })).toBe("restarted");
    expect(h.commands).toEqual(trayRestartCommands(501));
    expect(h.files.get(MARKER)).toBe("0.25.3\n");
  });

  test("restarts a tray that has no marker yet, an installation from before this existed", async () => {
    const h = harness();
    h.files.set(MARKER, "0.25.1\n");
    expect(await restartTrayForVersion(h.options)).toBe("restarted");
  });

  test("a job that is already loaded is no failure: bootstrap answers 5", async () => {
    const h = harness((command) =>
      command[1] === "bootstrap" ? { code: 5, output: "Bootstrap failed: 5" } : ok,
    );
    expect(await restartTrayForVersion(h.options)).toBe("restarted");
    expect(h.commands.map((command) => command[1])).toEqual(["bootstrap", "kickstart"]);
    expect(h.logs).toEqual(["restarted the tray for 0.25.2"]);
  });

  const failing = () =>
    harness((command) => (command[1] === "kickstart" ? { code: 113, output: "Could not find service" } : ok));

  test("a failed restart is said, counted and not taken for done", async () => {
    const h = failing();
    expect(await restartTrayForVersion(h.options)).toBe("failed");
    expect(h.logs).toHaveLength(1);
    expect(h.logs[0]).toContain("kickstart -k gui/501/net.wave.tray failed (113): Could not find service");
    expect(h.logs[0]).toContain(`attempt 1 of ${MAX_TRAY_ATTEMPTS}`);
    expect(h.files.get(MARKER)).toBe("0.25.2 failed 1\n");
  });

  test("the next start tries a failed version again, and a success marks it done", async () => {
    const h = harness();
    h.files.set(MARKER, "0.25.2 failed 2\n");
    expect(await restartTrayForVersion(h.options)).toBe("restarted");
    expect(h.files.get(MARKER)).toBe("0.25.2\n");
  });

  test(`after ${MAX_TRAY_ATTEMPTS} failed attempts it gives up on the version`, async () => {
    const h = failing();
    h.files.set(MARKER, `0.25.2 failed ${MAX_TRAY_ATTEMPTS - 1}\n`);
    expect(await restartTrayForVersion(h.options)).toBe("gave-up");
    expect(h.logs[0]).toContain("giving up");
    h.commands.length = 0;
    expect(await restartTrayForVersion(h.options)).toBe("done");
    expect(h.commands).toEqual([]);
    expect(await restartTrayForVersion({ ...h.options, version: "0.25.3" })).toBe("failed");
  });

  test("with nobody at the console nothing is restarted, counted or marked", async () => {
    const h = harness();
    expect(await restartTrayForVersion({ ...h.options, uid: undefined })).toBe("nobody");
    expect(h.commands).toEqual([]);
    expect(h.files.has(MARKER)).toBe(false);
  });

  test("Linux and Windows are left alone", async () => {
    for (const platform of ["linux", "win32"] as const) {
      const h = harness();
      expect(await restartTrayForVersion({ ...h.options, platform })).toBe("done");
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
    expect(await restartTrayForVersion(failing)).toBe("restarted");
    expect(h.logs.some((line) => line.includes("could not remember the tray restart"))).toBe(true);
  });
});

describe("readTrayMarker", () => {
  test("reads done, counted failures and anything else as not tried", () => {
    expect(readTrayMarker("0.25.2\n", "0.25.2")).toEqual({ done: true, failures: 0 });
    expect(readTrayMarker("0.25.2 failed 3\n", "0.25.2")).toEqual({ done: false, failures: 3 });
    expect(readTrayMarker(`0.25.2 failed ${MAX_TRAY_ATTEMPTS}`, "0.25.2")).toEqual({
      done: true,
      failures: MAX_TRAY_ATTEMPTS,
    });
    expect(readTrayMarker("0.25.1\n", "0.25.2")).toEqual({ done: false, failures: 0 });
    expect(readTrayMarker(null, "0.25.2")).toEqual({ done: false, failures: 0 });
    expect(readTrayMarker("0.25.2 failed nonsense", "0.25.2")).toEqual({ done: false, failures: 0 });
  });
});

describe("followTrayVersion", () => {
  const STATE = "/var/lib/wave/state.json";
  const MARKER = `/var/lib/wave/${TRAY_MARKER}`;

  const setup = (answers: Array<number | "nobody">) => {
    const files = new Map<string, string>();
    const waits: number[] = [];
    let attempt = 0;
    let current: number | "nobody" = answers[0] ?? 0;
    return {
      files,
      waits,
      options: {
        statePath: STATE,
        version: "0.25.2",
        platform: "darwin" as NodeJS.Platform,
        get uid() {
          return current === "nobody" ? undefined : 501;
        },
        run: async (command: string[]) =>
          command[1] === "kickstart" ? { code: current as number, output: "" } : { code: 0, output: "" },
        log: () => {},
        read: (path: string) => files.get(path) ?? null,
        write: (path: string, content: string) => void files.set(path, content),
        delays: [10, 20, 30],
        sleep: async (ms: number) => {
          waits.push(ms);
          attempt += 1;
          current = answers[attempt] ?? 0;
        },
      },
    };
  };

  test("tries again after a failure until the restart works", async () => {
    const h = setup([113, 113, 0]);
    expect(await followTrayVersion(h.options)).toBe("restarted");
    expect(h.waits).toEqual([10, 20]);
    expect(h.files.get(MARKER)).toBe("0.25.2\n");
  });

  test("waits for someone to sit down at the Mac", async () => {
    const h = setup(["nobody", "nobody", 0]);
    expect(await followTrayVersion(h.options)).toBe("restarted");
    expect(h.waits).toEqual([10, 20]);
  });

  test("does not wait at all when the first attempt works", async () => {
    const h = setup([0]);
    expect(await followTrayVersion(h.options)).toBe("restarted");
    expect(h.waits).toEqual([]);
  });

  test("stops after its waits and leaves the count for the next start", async () => {
    const h = setup([113, 113, 113, 113]);
    expect(await followTrayVersion(h.options)).toBe("failed");
    expect(h.waits).toEqual([10, 20, 30]);
    expect(h.files.get(MARKER)).toBe("0.25.2 failed 4\n");
  });
});
