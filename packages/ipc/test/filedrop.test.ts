import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash, randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { joinCommands } from "../src/filedrop/firewall.ts";
import {
  claimFile,
  connectFailureWord,
  downloadsDir,
  encodeLine,
  FILEDROP_PORT,
  FiledropReceiver,
  finishClaim,
  type IncomingOffer,
  isSameUser,
  listenAddresses,
  numberedName,
  type ReceiveContext,
  type ReceiveEvent,
  receiveContextFor,
  type Status,
  sanitizeFileName,
  sendFile,
  sendTargets,
  withFiledropRules,
} from "../src/index.ts";

/**
 * Filedrop (#230), the core: who gets asked, what lands where, and what the
 * sender is told. The wire is a real TCP connection on loopback; only the
 * tunnel under it is not here.
 */

let work: string;
let inbox: string;
let outbox: string;

beforeEach(async () => {
  work = await mkdtemp(join(tmpdir(), "wave-filedrop-"));
  inbox = join(work, "Downloads");
  outbox = join(work, "out");
  await mkdir(outbox, { recursive: true });
});
afterEach(() => rm(work, { recursive: true, force: true }));

const ME = "user-me";
const OTHER = "user-other";

interface Harness {
  receiver: FiledropReceiver;
  events: ReceiveEvent[];
  asked: IncomingOffer[];
  aborted: boolean[];
  port: number;
  answer: (yes: boolean) => void;
}

/**
 * A receiver on loopback. `peers` says who 127.0.0.1 is, as the receiver's
 * netmap would; `ask` waits until the test answers, unless told to hang.
 */
async function receiving(options: {
  context: ReceiveContext | null;
  ask?: "wait" | "hang";
  answerTimeoutMs?: number;
  maxConcurrent?: number;
}): Promise<Harness> {
  const events: ReceiveEvent[] = [];
  const asked: IncomingOffer[] = [];
  const aborted: boolean[] = [];
  let release: ((yes: boolean) => void) | undefined;
  const receiver = new FiledropReceiver({
    port: 0,
    lookup: () => options.context,
    directory: async () => inbox,
    ask: (offer, signal) => {
      asked.push(offer);
      return new Promise<boolean>((resolve) => {
        signal.addEventListener("abort", () => aborted.push(true));
        if (options.ask === "hang") return;
        release = resolve;
      });
    },
    onEvent: (event) => events.push(event),
    answerTimeoutMs: options.answerTimeoutMs ?? 5000,
    maxConcurrent: options.maxConcurrent,
  });
  await receiver.reconcile(["127.0.0.1"]);
  const port = receiver.boundPort("127.0.0.1");
  if (port === null) throw new Error("not listening");
  cleanups.push(() => receiver.close());
  return {
    receiver,
    events,
    asked,
    aborted,
    port,
    answer: (yes) => {
      // The question is asked a moment after the offer arrives.
      const poll = setInterval(() => {
        if (!release) return;
        clearInterval(poll);
        release(yes);
      }, 5);
    },
  };
}

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

const file = async (name: string, content: Buffer | string): Promise<string> => {
  const path = join(outbox, name);
  await writeFile(path, content);
  return path;
};

const sameUser: ReceiveContext = { peer: { hostname: "laptop", userId: ME }, self: { userId: ME } };
const otherUser: ReceiveContext = { peer: { hostname: "guest", userId: OTHER }, self: { userId: ME } };

describe("the same user", () => {
  test("is decided from the two netmap entries and nothing else", () => {
    expect(isSameUser({ userId: ME }, { userId: ME })).toBe(true);
    expect(isSameUser({ userId: ME }, { userId: OTHER })).toBe(false);
    // An older control server, an older peer, a tagged device: ask.
    expect(isSameUser({ userId: ME }, {})).toBe(false);
    expect(isSameUser({}, { userId: ME })).toBe(false);
    expect(isSameUser({}, {})).toBe(false);
    expect(isSameUser({ userId: "" }, { userId: "" })).toBe(false);
  });

  test("gets the file in Downloads without a question", async () => {
    const h = await receiving({ context: sameUser });
    const path = await file("report.pdf", "hello wave");
    const result = await sendFile({ host: "127.0.0.1", port: h.port, path });

    expect(result).toEqual({ ok: true, bytes: 10 });
    expect(h.asked).toEqual([]);
    expect(await readFile(join(inbox, "report.pdf"), "utf8")).toBe("hello wave");
    expect(h.events).toEqual([
      expect.objectContaining({ type: "received", name: "report.pdf", auto: true, size: 10 }),
    ]);
  });

  test("an empty file arrives too", async () => {
    const h = await receiving({ context: sameUser });
    const result = await sendFile({ host: "127.0.0.1", port: h.port, path: await file("empty", "") });
    expect(result.ok).toBe(true);
    expect((await stat(join(inbox, "empty"))).size).toBe(0);
  });

  test("without a user id on either side the person is asked", async () => {
    const h = await receiving({ context: { peer: { hostname: "laptop" }, self: { userId: ME } } });
    const sending = sendFile({ host: "127.0.0.1", port: h.port, path: await file("a.txt", "x") });
    h.answer(true);
    expect((await sending).ok).toBe(true);
    expect(h.asked).toHaveLength(1);
  });
});

describe("another user", () => {
  test("is asked, and Accept puts the file in Downloads", async () => {
    const h = await receiving({ context: otherUser });
    const sending = sendFile({ host: "127.0.0.1", port: h.port, path: await file("photo.jpg", "jpeg") });
    h.answer(true);

    expect(await sending).toEqual({ ok: true, bytes: 4 });
    expect(h.asked).toEqual([{ name: "photo.jpg", size: 4, from: { hostname: "guest", userId: OTHER } }]);
    expect(await readFile(join(inbox, "photo.jpg"), "utf8")).toBe("jpeg");
    expect(h.events[0]).toMatchObject({ type: "received", auto: false });
  });

  test("Decline stores nothing, and the sender sees the refusal", async () => {
    const h = await receiving({ context: otherUser });
    const sending = sendFile({ host: "127.0.0.1", port: h.port, path: await file("photo.jpg", "jpeg") });
    h.answer(false);

    expect(await sending).toEqual({ ok: false, reason: "declined", detail: "declined" });
    expect(await readdir(inbox)).toEqual([]);
    expect(h.events).toEqual([expect.objectContaining({ type: "declined", reason: "declined" })]);
  });

  test("no answer within the limit counts as declined, and the question goes away", async () => {
    const h = await receiving({ context: otherUser, ask: "hang", answerTimeoutMs: 150 });
    const result = await sendFile({
      host: "127.0.0.1",
      port: h.port,
      path: await file("photo.jpg", "jpeg"),
      answerTimeoutMs: 150,
    });

    expect(result).toEqual({ ok: false, reason: "timeout", detail: "timeout" });
    expect(await readdir(inbox)).toEqual([]);
    expect(h.aborted).toEqual([true]);
    expect(h.events).toEqual([expect.objectContaining({ type: "declined", reason: "timeout" })]);
  });

  test("a sender that hangs up while the question stands withdraws it", async () => {
    const h = await receiving({ context: otherUser, ask: "hang" });
    const socket = createConnection({ host: "127.0.0.1", port: h.port });
    await new Promise((resolve) => socket.once("connect", resolve));
    socket.write(encodeLine({ type: "offer", v: 1, name: "a", size: 1 }));
    while (h.asked.length === 0) await Bun.sleep(5);
    socket.destroy();
    while (h.aborted.length === 0) await Bun.sleep(5);
    expect(await readdir(inbox).catch(() => [])).toEqual([]);
  });
});

describe("who may ask at all", () => {
  test("an address that is no peer of the netmap is turned away without a question", async () => {
    const h = await receiving({ context: null });
    const result = await sendFile({ host: "127.0.0.1", port: h.port, path: await file("a", "x") });
    expect(result).toMatchObject({ ok: false, reason: "unknown-peer" });
    expect(h.asked).toEqual([]);
  });

  test("what the sender calls itself in the offer changes nothing", async () => {
    // The offer has no field for identity, and extra fields are not read: a
    // sender claiming to be the same user is asked like anyone else.
    const h = await receiving({ context: otherUser });
    const socket = createConnection({ host: "127.0.0.1", port: h.port });
    await new Promise((resolve) => socket.once("connect", resolve));
    socket.write(encodeLine({ type: "offer", v: 1, name: "a", size: 1, userId: ME, sameUser: true }));
    while (h.asked.length === 0) await Bun.sleep(5);
    expect(h.asked[0]?.from.userId).toBe(OTHER);
    socket.destroy();
  });

  test("too many open offers at once are told it is busy", async () => {
    const h = await receiving({ context: otherUser, ask: "hang", maxConcurrent: 1 });
    const first = createConnection({ host: "127.0.0.1", port: h.port });
    await new Promise((resolve) => first.once("connect", resolve));
    first.write(encodeLine({ type: "offer", v: 1, name: "a", size: 1 }));
    while (h.asked.length === 0) await Bun.sleep(5);

    const second = await sendFile({ host: "127.0.0.1", port: h.port, path: await file("b", "x") });
    expect(second).toMatchObject({ ok: false, reason: "busy" });
    first.destroy();
  });
});

describe("what lands in Downloads", () => {
  test("a name that exists is never overwritten", async () => {
    await mkdir(inbox, { recursive: true });
    await writeFile(join(inbox, "a.txt"), "mine");
    const h = await receiving({ context: sameUser });

    expect((await sendFile({ host: "127.0.0.1", port: h.port, path: await file("a.txt", "one") })).ok).toBe(
      true,
    );
    expect((await sendFile({ host: "127.0.0.1", port: h.port, path: await file("a.txt", "two") })).ok).toBe(
      true,
    );

    expect(await readFile(join(inbox, "a.txt"), "utf8")).toBe("mine");
    expect(await readFile(join(inbox, "a (1).txt"), "utf8")).toBe("one");
    expect(await readFile(join(inbox, "a (2).txt"), "utf8")).toBe("two");
    expect((await readdir(inbox)).sort()).toEqual(["a (1).txt", "a (2).txt", "a.txt"]);
  });

  test("the name from the wire is only a name", async () => {
    const h = await receiving({ context: sameUser });
    const socket = createConnection({ host: "127.0.0.1", port: h.port });
    await new Promise((resolve) => socket.once("connect", resolve));
    const body = Buffer.from("x");
    socket.write(encodeLine({ type: "offer", v: 1, name: "../../etc/evil", size: 1 }));
    await Bun.sleep(100);
    socket.write(Buffer.concat([body, createHash("sha256").update(body).digest()]));
    while (h.events.length === 0) await Bun.sleep(5);
    socket.destroy();
    expect(await readdir(inbox)).toEqual(["evil"]);
    expect(await readdir(work)).not.toContain("etc");
  });

  test("a file that arrives damaged is removed", async () => {
    const h = await receiving({ context: sameUser });
    const socket = createConnection({ host: "127.0.0.1", port: h.port });
    await new Promise((resolve) => socket.once("connect", resolve));
    socket.write(encodeLine({ type: "offer", v: 1, name: "bad.bin", size: 4 }));
    await Bun.sleep(100);
    socket.write(Buffer.concat([Buffer.from("data"), Buffer.alloc(32)]));
    while (h.events.length === 0) await Bun.sleep(5);
    socket.destroy();
    expect(await readdir(inbox)).toEqual([]);
    expect(h.events[0]).toMatchObject({ type: "failed", name: "bad.bin" });
  });

  test("a connection that breaks half way leaves nothing behind", async () => {
    const h = await receiving({ context: sameUser });
    const socket = createConnection({ host: "127.0.0.1", port: h.port });
    await new Promise((resolve) => socket.once("connect", resolve));
    socket.write(encodeLine({ type: "offer", v: 1, name: "half.bin", size: 1000 }));
    await Bun.sleep(100);
    socket.write(Buffer.alloc(10));
    await Bun.sleep(50);
    socket.destroy();
    while (h.events.length === 0) await Bun.sleep(5);
    expect(await readdir(inbox)).toEqual([]);
  });

  test("a file of tens of megabytes arrives whole, through the same path as a multi-gigabyte one", async () => {
    // The code never holds more than a megabyte or two of it: it streams from
    // disk to the socket and from the socket to disk. Size is the only thing a
    // test run can not afford to scale up.
    const h = await receiving({ context: sameUser });
    const content = randomBytes(1 << 20);
    const path = join(outbox, "big.bin");
    const parts = Array.from({ length: 48 }, (_, i) =>
      Buffer.concat([content.subarray(i), content.subarray(0, i)]),
    );
    await writeFile(path, Buffer.concat(parts));
    const wanted = createHash("sha256").update(Buffer.concat(parts)).digest("hex");

    const progress: number[] = [];
    const result = await sendFile({
      host: "127.0.0.1",
      port: h.port,
      path,
      onProgress: (sent) => progress.push(sent),
    });

    expect(result).toEqual({ ok: true, bytes: 48 << 20 });
    expect(progress.at(-1)).toBe(48 << 20);
    const got = await readFile(join(inbox, "big.bin"));
    expect(got.length).toBe(48 << 20);
    expect(createHash("sha256").update(got).digest("hex")).toBe(wanted);
  });
});

describe("what the sender is told when it cannot", () => {
  test("silence or no route is offline when the control server said so, else unreachable", () => {
    // Which of the two a network gives (a timeout, EHOSTUNREACH, ENETUNREACH)
    // depends on the network; the words must not.
    for (const code of ["ETIMEDOUT", "EHOSTUNREACH", "ENETUNREACH", undefined]) {
      expect(connectFailureWord(code, false)).toBe("offline");
      expect(connectFailureWord(code, true)).toBe("unreachable");
      expect(connectFailureWord(code)).toBe("unreachable");
    }
  });

  test("a refusal proves the device is up, whatever the netmap said", async () => {
    const h = await receiving({ context: sameUser });
    const port = h.port;
    await h.receiver.close();
    const result = await sendFile({ host: "127.0.0.1", port, path: await file("a", "x"), online: false });
    expect(result).toMatchObject({ ok: false, reason: "no-receiver" });
  });

  test("a device that is up with no receiver says so", async () => {
    const h = await receiving({ context: sameUser });
    const port = h.port;
    await h.receiver.close();
    const result = await sendFile({ host: "127.0.0.1", port, path: await file("a", "x") });
    expect(result).toMatchObject({ ok: false, reason: "no-receiver" });
  });

  test("something that is no file is refused before connecting", async () => {
    expect(await sendFile({ host: "127.0.0.1", path: outbox })).toMatchObject({ reason: "not-a-file" });
    expect(await sendFile({ host: "127.0.0.1", path: join(outbox, "missing") })).toMatchObject({
      reason: "not-a-file",
    });
  });
});

describe("the receiver's filter", () => {
  const rule = (dst: string[], ports: Array<{ proto: "tcp" | "udp" | "any"; from: number; to: number }>) => ({
    src: ["10.64.0.9/32"],
    dst,
    ports,
  });
  const own = { ipv4: "10.64.0.2", ipv6: "fd00::2" };

  test("no policy stays no filter", () => {
    expect(withFiledropRules(undefined, own)).toBeNull();
    expect(withFiledropRules(null, own)).toBeNull();
  });

  test("a rule that reaches this device gets the port, and one that does not stays as it is", () => {
    const reaching = rule(["10.64.0.2/32"], [{ proto: "tcp", from: 445, to: 445 }]);
    const elsewhere = rule(["10.64.0.7/32"], [{ proto: "tcp", from: 445, to: 445 }]);
    const [a, b] = withFiledropRules([reaching, elsewhere], own) ?? [];

    expect(a?.ports).toEqual([
      { proto: "tcp", from: 445, to: 445 },
      { proto: "tcp", from: FILEDROP_PORT, to: FILEDROP_PORT },
    ]);
    expect(b).toEqual(elsewhere);
  });

  test("a device that is in no rule gets nothing: unreachable by the ACL stays unreachable", () => {
    expect(withFiledropRules([], own)).toEqual([]);
  });

  test("a rule that already covers the port is left alone, UDP-only does not count", () => {
    const covered = rule(["10.64.0.0/24"], [{ proto: "any", from: 1, to: 65535 }]);
    expect(withFiledropRules([covered], own)).toEqual([covered]);
    const udp = rule(["10.64.0.2/32"], [{ proto: "udp", from: 1, to: 65535 }]);
    expect(withFiledropRules([udp], own)?.[0]?.ports).toHaveLength(2);
  });

  test("the IPv6 address counts as well", () => {
    const six = rule(["fd00::/64"], []);
    expect(withFiledropRules([six], own)?.[0]?.ports).toEqual([
      { proto: "tcp", from: FILEDROP_PORT, to: FILEDROP_PORT },
    ]);
  });
});

describe("the tray's view of the wave", () => {
  const status = (peers: Array<Record<string, unknown>>, state = "up"): Status =>
    ({
      profiles: [
        {
          id: "wave-1",
          controlUrl: "https://c.example.com",
          label: "home.example.com",
          state,
          self: { hostname: "me", dnsName: "me.home", ipv4: "10.64.0.2", ipv6: "fd00::2", userId: ME },
          peers,
          events: [],
        },
      ],
      events: [],
    }) as unknown as Status;
  const peer = (hostname: string, ipv4: string, extra: Record<string, unknown> = {}) => ({
    hostname,
    dnsName: `${hostname}.home`,
    ipv4,
    ipv6: "",
    ...extra,
  });

  test("only the peers of the netmap can be chosen: a device the ACL hides is not on the list", () => {
    const targets = sendTargets(
      status([peer("laptop", "10.64.0.3", { userId: ME }), peer("nas", "10.64.0.4")]),
    );
    expect(targets.map((t) => t.hostname)).toEqual(["laptop", "nas"]);
    expect(targets.map((t) => t.sameUser)).toEqual([true, false]);
    expect(sendTargets(status([]))).toEqual([]);
  });

  test("a wave that is not up offers nothing, and offline devices come last", () => {
    expect(sendTargets(status([peer("laptop", "10.64.0.3")], "stopped"))).toEqual([]);
    const targets = sendTargets(
      status([peer("a-off", "10.64.0.5", { online: false }), peer("z-on", "10.64.0.6", { online: true })]),
    );
    expect(targets.map((t) => [t.hostname, t.online])).toEqual([
      ["z-on", true],
      ["a-off", false],
    ]);
  });

  test("a connection is named by the addresses of the netmap, both ends", () => {
    const s = status([
      peer("laptop", "10.64.0.3", { userId: ME }),
      peer("guest", "10.64.0.4", { userId: OTHER }),
    ]);
    expect(receiveContextFor(s, "10.64.0.2", "10.64.0.3")).toEqual({
      peer: { hostname: "laptop", userId: ME },
      self: { userId: ME },
    });
    expect(receiveContextFor(s, "10.64.0.2", "::ffff:10.64.0.4")?.peer.userId).toBe(OTHER);
    // Not a peer, or not one of our wave addresses: nobody.
    expect(receiveContextFor(s, "10.64.0.2", "10.64.0.99")).toBeNull();
    expect(receiveContextFor(s, "192.168.1.5", "10.64.0.3")).toBeNull();
  });

  test("a peer without a user id is named without one, so the person is asked", () => {
    const context = receiveContextFor(status([peer("old", "10.64.0.8")]), "10.64.0.2", "10.64.0.8");
    expect(context).toEqual({ peer: { hostname: "old" }, self: { userId: ME } });
    expect(context && isSameUser(context.self, context.peer)).toBe(false);
  });

  test("two peers claiming one address are nobody", () => {
    const s = status([peer("a", "10.64.0.3"), peer("b", "10.64.0.3")]);
    expect(receiveContextFor(s, "10.64.0.2", "10.64.0.3")).toBeNull();
  });

  test("it listens on the address of every wave that is up", () => {
    expect(listenAddresses(status([]))).toEqual(["10.64.0.2"]);
    expect(listenAddresses(status([], "failed"))).toEqual([]);
    expect(listenAddresses(null)).toEqual([]);
  });
});

describe("names and folders", () => {
  test("a name from another machine is reduced to a name", () => {
    expect(sanitizeFileName("../../etc/passwd")).toBe("passwd");
    expect(sanitizeFileName("..\\..\\Windows\\x.dll")).toBe("x.dll");
    expect(sanitizeFileName("a<b>:c|d?.txt")).toBe("a_b__c_d_.txt");
    expect(sanitizeFileName("tab\there\u0000")).toBe("tab_here_");
    expect(sanitizeFileName("")).toBe("file");
    expect(sanitizeFileName("..")).toBe("file");
    expect(sanitizeFileName("name. . ")).toBe("name");
    expect(sanitizeFileName("CON.txt")).toBe("_CON.txt");
    expect(sanitizeFileName("Übergröße.pdf")).toBe("Übergröße.pdf");
  });

  test("a long name keeps its extension and fits", () => {
    const long = `${"ä".repeat(300)}.pdf`;
    const name = sanitizeFileName(long);
    expect(name.endsWith(".pdf")).toBe(true);
    expect(Buffer.byteLength(name)).toBeLessThanOrEqual(200);
  });

  test("numbering puts the number before the extension", () => {
    expect(numberedName("a.tar.gz", 0)).toBe("a.tar.gz");
    expect(numberedName("a.pdf", 3)).toBe("a (3).pdf");
    expect(numberedName("noext", 1)).toBe("noext (1)");
  });

  test("two claims at once never get the same name", async () => {
    const claims = await Promise.all(Array.from({ length: 8 }, () => claimFile(inbox, "same.txt")));
    expect(new Set(claims.map((claim) => claim.path)).size).toBe(8);
    for (const claim of claims) await finishClaim(claim);
  });

  test("Downloads: XDG on Linux, the home folder elsewhere", async () => {
    const home = join(work, "home");
    await mkdir(join(home, ".config"), { recursive: true });
    expect(await downloadsDir({}, "linux", home)).toBe(join(home, "Downloads"));
    await writeFile(join(home, ".config", "user-dirs.dirs"), 'XDG_DOWNLOAD_DIR="$HOME/Herunterladen"\n');
    expect(await downloadsDir({}, "linux", home)).toBe(join(home, "Herunterladen"));
    expect(await downloadsDir({}, "darwin", home)).toBe(join(home, "Downloads"));
    expect(await downloadsDir({ USERPROFILE: "C:\\Users\\robin" }, "win32", home)).toBe(
      join("C:\\Users\\robin", "Downloads"),
    );
  });
});

describe("the command against a firewall", () => {
  test("is one line for all waves", () => {
    expect(joinCommands(["sudo ufw allow a", "sudo ufw allow b"])).toBe(
      "sudo ufw allow a && sudo ufw allow b",
    );
  });

  test("creates firewalld's zone once and reloads last", () => {
    const of = (iface: string) => `new-zone && add ${iface} && port && firewall-cmd --reload`;
    expect(joinCommands([of("wave0"), of("wave1")])).toBe(
      "new-zone && add wave0 && port && add wave1 && firewall-cmd --reload",
    );
  });
});
