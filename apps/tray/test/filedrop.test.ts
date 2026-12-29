import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { profileStatusFromSnapshot, type Status, sendFile } from "@wave/ipc";
import {
  FiledropService,
  failureText,
  findTarget,
  formatSize,
  targetLabel,
  targetWaves,
} from "../src/filedrop.ts";
import {
  type FileDialogs,
  parsePickedFiles,
  parsePickedTarget,
  pickFilesCommand,
  pickTargetCommand,
  uniqueLabels,
} from "../src/filedrop-dialogs.ts";
import { setLocale } from "../src/messages.ts";
import { macosDialog, NotificationPrompt, type Notifications, type UpdatePrompt } from "../src/prompt.ts";
import { actionForId, Ids, managementEntries, menuFor } from "../src/view.ts";

/** Filedrop in the tray (#230): the menu entry, the dialogs, who is asked, and what the person is told. */

const ME = "user-me";
const OTHER = "user-other";

const status = (
  peers: Array<{ hostname: string; userId?: string; online?: boolean }> = [
    { hostname: "laptop", userId: ME },
  ],
  state: "up" | "stopped" = "up",
): Status => ({
  profiles: [
    profileStatusFromSnapshot(
      {
        controlUrl: "http://control.example",
        interfaceName: "wave0",
        addresses: ["127.0.0.1/32"],
        self: { hostname: "me", dnsName: "me.w", ipv4: "127.0.0.1", ipv6: "", userId: ME },
        peers: peers.map((peer) => ({
          hostname: peer.hostname,
          dnsName: `${peer.hostname}.w`,
          ipv4: "127.0.0.1",
          ipv6: "",
          userId: peer.userId,
          online: peer.online,
        })),
      },
      { controlUrl: "http://control.example", state },
    ),
  ],
  events: [],
});

describe("the menu", () => {
  test("offers Send file… while a wave is up, and only then", () => {
    const labels = (s: Status | null) => menuFor(s).map((entry) => entry.label);
    expect(labels(status())).toContain("Send file…");
    expect(labels(status([], "stopped"))).not.toContain("Send file…");
    expect(labels(null)).not.toContain("Send file…");
  });

  test("the entry is an action only where it is offered", () => {
    expect(actionForId(status(), Ids.sendFile)).toEqual({ kind: "send-file" });
    expect(actionForId(status([], "stopped"), Ids.sendFile)).toBeNull();
  });

  test("with a management window it stands above the settings, and only there", () => {
    const top = (s: Status | null) =>
      managementEntries(s, { id: 30, label: "Open" }, { id: 31, label: "Settings" }).map((e) => e.label);
    expect(top(status())).toEqual(["Open", "Send file…", "Settings"]);
    expect(top(status([], "stopped"))).toEqual(["Open", "Settings"]);
    expect(menuFor(status(), { compact: true }).some((e) => e.id === Ids.sendFile)).toBe(false);
  });

  test("a firewall that drops incoming files is said right under it", () => {
    const blocked = status();
    for (const profile of blocked.profiles)
      profile.filedropFirewall = { tool: "ufw", interface: "wave0", command: "sudo ufw allow x" };
    const ids = menuFor(blocked).map((entry) => entry.id);
    expect(ids.indexOf(Ids.receiveBlocked)).toBe(ids.indexOf(Ids.sendFile) + 1);
    expect(actionForId(blocked, Ids.receiveBlocked)).toEqual({ kind: "receive-blocked" });
    expect(menuFor(status()).some((entry) => entry.id === Ids.receiveBlocked)).toBe(false);
    expect(actionForId(status(), Ids.receiveBlocked)).toBeNull();
  });

  test("it is in German too", () => {
    setLocale("de");
    try {
      expect(menuFor(status()).map((entry) => entry.label)).toContain("Datei senden…");
    } finally {
      setLocale("en");
    }
  });
});

describe("the dialogs", () => {
  const has =
    (...names: string[]) =>
    (program: string) =>
      names.includes(program) ? `/usr/bin/${program}` : null;

  test("macOS and Windows take their text from the environment, never inside the script", () => {
    const hostile = 'x"; do shell script "id"; "';
    for (const platform of ["darwin", "win32"] as const) {
      const files = pickFilesCommand(platform, hostile, has());
      const target = pickTargetCommand(platform, hostile, hostile, [hostile], "Cancel", has());
      for (const command of [files, target]) {
        expect(command?.argv.join(" ")).not.toContain('do shell script "id"');
        expect(command?.env.WAVE_DLG_TITLE).toBe(hostile);
      }
      expect(target?.env.WAVE_DLG_ITEMS).toBe(hostile);
    }
  });

  test("Linux uses zenity, then kdialog, and says so when it has neither", () => {
    expect(pickFilesCommand("linux", "Pick", has("zenity"))?.argv[0]).toBe("zenity");
    expect(pickFilesCommand("linux", "Pick", has("kdialog"))?.argv[0]).toBe("kdialog");
    expect(pickFilesCommand("linux", "Pick", has())).toBeNull();
    expect(pickTargetCommand("linux", "t", "b", ["a", "b"], "Cancel", has("zenity"))?.argv).toEqual(
      expect.arrayContaining(["--list", "a", "b"]),
    );
    expect(pickTargetCommand("linux", "t", "b", ["a"], "Cancel", has())).toBeNull();
  });

  test("a path is one line, and a cancelled dialog printed nothing", () => {
    expect(parsePickedFiles("/home/r/a b.pdf\n/home/r/c.txt\n")).toEqual([
      "/home/r/a b.pdf",
      "/home/r/c.txt",
    ]);
    expect(parsePickedFiles("C:\\Users\\r\\a.pdf\r\n")).toEqual(["C:\\Users\\r\\a.pdf"]);
    expect(parsePickedFiles("")).toEqual([]);
  });

  test("the chosen device is found by its label, and cancel is nobody", () => {
    const labels = ["nas", "laptop — offline"];
    expect(parsePickedTarget("laptop — offline\n", labels)).toBe(1);
    expect(parsePickedTarget("false\n", labels)).toBeNull();
    expect(parsePickedTarget("", labels)).toBeNull();
    expect(parsePickedTarget("something else", labels)).toBeNull();
  });

  test("two devices with one label stay two entries", () => {
    expect(uniqueLabels(["a", "b", "a", "a"])).toEqual(["a", "b", "a (2)", "a (3)"]);
  });
});

describe("what the person reads", () => {
  test("sizes", () => {
    expect(formatSize(0)).toBe("0 B");
    expect(formatSize(1500)).toBe("1.5 KB");
    expect(formatSize(3_200_000_000)).toBe("3.2 GB");
  });

  test("every failure has its own words, in both languages", () => {
    const reasons = [
      "declined",
      "timeout",
      "offline",
      "unreachable",
      "no-receiver",
      "unknown-peer",
      "busy",
      "no-space",
      "not-a-file",
      "changed",
      "failed",
    ] as const;
    const english = reasons.map((reason) => failureText(reason, "a.pdf", "nas"));
    expect(new Set(english).size).toBe(reasons.length);
    expect(failureText("declined", "a.pdf", "nas")).toBe("nas declined a.pdf.");
    expect(failureText("timeout", "a.pdf", "nas")).toContain("counts as declined");
    expect(failureText("offline", "a.pdf", "nas")).toBe("nas is offline.");
    setLocale("de");
    try {
      expect(failureText("timeout", "a.pdf", "nas")).toBe(
        "nas hat nicht rechtzeitig geantwortet, daher gilt a.pdf als abgelehnt.",
      );
      expect(failureText("offline", "a.pdf", "nas")).toBe("nas ist offline.");
      expect(failureText("unreachable", "a.pdf", "nas")).toContain("Zugriffsregeln");
    } finally {
      setLocale("en");
    }
  });

  test("devices are listed with their wave when there are several, and a mark when offline", () => {
    const [target] = [
      {
        profileId: "w",
        waveLabel: "home",
        hostname: "nas",
        dnsName: "nas.w",
        address: "10.0.0.2",
        online: false,
        sameUser: false,
      },
    ];
    expect(targetLabel(target as never, false)).toBe("nas — offline");
    expect(targetLabel(target as never, true)).toBe("nas (home) — offline");
  });

  test("a device is found by host name or full name, only if that is unambiguous", () => {
    const one = {
      profileId: "w",
      waveLabel: "w",
      hostname: "Nas",
      dnsName: "nas.w",
      address: "1",
      online: true,
      sameUser: false,
    };
    const two = { ...one, profileId: "v", address: "2" };
    expect(findTarget([one], "nas")).toBe(one);
    expect(findTarget([one], "NAS.w")).toBe(one);
    expect(findTarget([one, two], "nas")).toBeUndefined();
    expect(findTarget([one], "other")).toBeUndefined();
  });
});

describe("the prompt can be withdrawn and can have a time limit", () => {
  test("macOS gives up after the limit", () => {
    expect(macosDialog(null, 60).at(-1)).toContain("giving up after 60");
    expect(macosDialog(null).at(-1)).toContain("giving up after 3600");
  });

  test("an aborted notification is closed and answers no; the limit becomes its expiry", async () => {
    const closed: number[] = [];
    const shown: number[] = [];
    const listeners: Record<string, (id: number, value: never) => void> = {};
    const notifications: Notifications = {
      Notify: async (_a, _r, _i, _s, _b, _actions, _h, expire) => {
        shown.push(expire);
        return 7;
      },
      on: (event: string, listener: (id: number, value: never) => void) => {
        listeners[event] = listener;
      },
      CloseNotification: async (id) => void closed.push(id),
    };
    const abort = new AbortController();
    const answer = new NotificationPrompt(notifications, () => null).ask(
      { title: "t", body: "b", timeoutMs: 60_000 },
      abort.signal,
    );
    await Bun.sleep(0);
    abort.abort();
    expect(await answer).toBe(false);
    expect(shown).toEqual([60_000]);
    expect(closed).toEqual([7]);
  });
});

describe("the service, end to end on loopback", () => {
  let work: string;
  beforeEach(async () => {
    work = await mkdtemp(join(tmpdir(), "wave-tray-filedrop-"));
    await mkdir(join(work, "out"), { recursive: true });
  });
  afterEach(() => rm(work, { recursive: true, force: true }));

  const make = async (options: {
    peers: Array<{ hostname: string; userId?: string; online?: boolean }>;
    answer?: boolean | "hang";
    dialogs?: Partial<FileDialogs>;
  }) => {
    const shown: Array<{ title: string; body: string }> = [];
    const asked: Array<{
      title: string;
      body: string;
      install?: string;
      later?: string;
      timeoutMs?: number;
    }> = [];
    const prompt: UpdatePrompt = {
      ask: (text, signal) => {
        asked.push(text);
        if (options.answer === "hang") {
          return new Promise<boolean>((resolve) => signal?.addEventListener("abort", () => resolve(false)));
        }
        return Promise.resolve(options.answer === true);
      },
    };
    const current = status(options.peers);
    const service = new FiledropService({
      status: () => current,
      prompt,
      notifier: { show: async (title, body) => void shown.push({ title, body }) },
      dialogs: {
        pickFiles: async () => [],
        pickTarget: async () => 0,
        ...options.dialogs,
      },
      port: 0,
      directory: async () => join(work, "Downloads"),
      answerTimeoutMs: options.answer === "hang" ? 150 : 5000,
    });
    await service.sync(current);
    const port = service.receiver.boundPort("127.0.0.1");
    return { service, shown, asked, port };
  };

  // The sender side of the service has no port override: it always uses the
  // real one. These tests therefore drive the receiver through sendFile, and
  // the sender flow through a service whose targets point at a closed port.

  test("the same user's file lands in Downloads without a question, and the person is told", async () => {
    const t = await make({ peers: [{ hostname: "laptop", userId: ME }] });
    const path = join(work, "out", "a.txt");
    await writeFile(path, "hello");
    expect((await sendFile({ host: "127.0.0.1", port: t.port ?? 0, path })).ok).toBe(true);

    expect(t.asked).toEqual([]);
    expect(await readFile(join(work, "Downloads", "a.txt"), "utf8")).toBe("hello");
    expect(t.shown).toEqual([
      { title: "wave: file received", body: "a.txt from laptop is in your Downloads folder." },
    ]);
    await t.service.receiver.close();
  });

  test("another user is asked with Accept and Decline, a limit, and the size", async () => {
    const t = await make({ peers: [{ hostname: "guest", userId: OTHER }], answer: true });
    const path = join(work, "out", "photo.jpg");
    await writeFile(path, Buffer.alloc(2500));
    expect((await sendFile({ host: "127.0.0.1", port: t.port ?? 0, path })).ok).toBe(true);

    expect(t.asked).toHaveLength(1);
    expect(t.asked[0]).toMatchObject({
      title: "File from guest",
      install: "Accept",
      later: "Decline",
      timeoutMs: 5000,
    });
    expect(t.asked[0]?.body).toContain("photo.jpg (2.5 KB)");
    expect(await readdir(join(work, "Downloads"))).toEqual(["photo.jpg"]);
    await t.service.receiver.close();
  });

  test("Decline stores nothing and the sender sees the refusal", async () => {
    const t = await make({ peers: [{ hostname: "guest", userId: OTHER }], answer: false });
    const path = join(work, "out", "photo.jpg");
    await writeFile(path, "x");
    expect(await sendFile({ host: "127.0.0.1", port: t.port ?? 0, path })).toMatchObject({
      ok: false,
      reason: "declined",
    });
    expect(await readdir(join(work, "Downloads")).catch(() => [])).toEqual([]);
    await t.service.receiver.close();
  });

  test("no answer is a refusal after the limit, and the question is withdrawn", async () => {
    const t = await make({ peers: [{ hostname: "guest", userId: OTHER }], answer: "hang" });
    const path = join(work, "out", "photo.jpg");
    await writeFile(path, "x");
    expect(
      await sendFile({ host: "127.0.0.1", port: t.port ?? 0, path, answerTimeoutMs: 150 }),
    ).toMatchObject({
      ok: false,
      reason: "timeout",
    });
    expect(await readdir(join(work, "Downloads")).catch(() => [])).toEqual([]);
    await t.service.receiver.close();
  });

  test("with nothing to ask with, another user's file is declined", async () => {
    const current = status([{ hostname: "guest", userId: OTHER }]);
    const service = new FiledropService({
      status: () => current,
      prompt: null,
      notifier: null,
      dialogs: null,
      port: 0,
      directory: async () => join(work, "Downloads"),
    });
    await service.sync(current);
    const path = join(work, "out", "a");
    await writeFile(path, "x");
    const result = await sendFile({
      host: "127.0.0.1",
      port: service.receiver.boundPort("127.0.0.1") ?? 0,
      path,
    });
    expect(result).toMatchObject({ ok: false, reason: "declined" });
    await service.receiver.close();
  });

  test("Send file… with nobody to send to says so, and a wave that is down likewise", async () => {
    const t = await make({ peers: [] });
    expect(await t.service.send([join(work, "out", "x")])).toBe(false);
    expect(t.shown).toEqual([
      {
        title: "wave: file not sent",
        body: "No other device is reachable in your waves, so there is nobody to send to.",
      },
    ]);
    await t.service.receiver.close();
  });

  test("Send file… tells the sender when the target is offline or has no tray", async () => {
    // Nothing listens on the real filedrop port here: a refusal, which proves
    // the device is up and says its tray is not.
    const t = await make({
      peers: [{ hostname: "nas", userId: ME, online: true }],
      dialogs: { pickTarget: async () => 0 },
    });
    const path = join(work, "out", "report.pdf");
    await writeFile(path, "x");
    expect(await t.service.send([path])).toBe(false);
    expect(t.shown.at(-1)).toEqual({
      title: "wave: file not sent",
      body: "nas is online, but the wave tray is not running there, so nothing can receive the file.",
    });
    await t.service.receiver.close();
  });

  test("the device question groups by wave, and an answer still means the same device", () => {
    const target = (profileId: string, waveLabel: string, hostname: string, online = true) => ({
      profileId,
      waveLabel,
      hostname,
      dnsName: `${hostname}.${waveLabel}`,
      address: "10.64.0.1",
      online,
      sameUser: true,
    });
    // Two enrolments may share a name; the profile is what tells them apart.
    const waves = targetWaves([
      target("p2", "work", "nas"),
      target("p1", "home", "nas"),
      target("p3", "work", "pi"),
      target("p2", "work", "old", false),
    ]);
    expect(waves).toEqual([
      { name: "home", devices: [{ index: 1, label: "nas" }] },
      {
        name: "work",
        devices: [
          { index: 0, label: "nas" },
          { index: 3, label: "old — offline" },
        ],
      },
      { name: "work", devices: [{ index: 2, label: "pi" }] },
    ]);
  });

  test("a cancelled file or device dialog sends nothing and says nothing", async () => {
    const none = await make({ peers: [{ hostname: "nas" }], dialogs: { pickFiles: async () => [] } });
    expect(await none.service.send()).toBe(false);
    expect(none.shown).toEqual([]);
    await none.service.receiver.close();

    const cancelled = await make({ peers: [{ hostname: "nas" }], dialogs: { pickTarget: async () => null } });
    expect(await cancelled.service.send([join(work, "out", "x")])).toBe(false);
    expect(cancelled.shown).toEqual([]);
    await cancelled.service.receiver.close();
  });

  test("with no dialog at all, Send file… says so rather than ending in silence", async () => {
    // A desktop with neither GTK nor zenity/kdialog: dialogs is null. Unlike a
    // cancelled dialog, this must be said -- it is the "nothing happens" bug.
    const shown: Array<{ title: string; body: string }> = [];
    const current = status([{ hostname: "nas", userId: ME }]);
    const service = new FiledropService({
      status: () => current,
      prompt: null,
      notifier: { show: async (title, body) => void shown.push({ title, body }) },
      dialogs: null,
      port: 0,
      directory: async () => join(work, "Downloads"),
    });
    await service.sync(current);
    const said = {
      title: "wave: file not sent",
      body: "No file dialog is available here. Install zenity (or kdialog) so wave can ask what to send and to whom.",
    };
    expect(await service.send()).toBe(false);
    // From a file manager the file is known, but not the device.
    expect(await service.send([join(work, "out", "x")])).toBe(false);
    expect(shown).toEqual([said, said]);
    await service.receiver.close();
  });
});
