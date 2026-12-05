import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateKeyPair } from "@wave/crypto";
import { enrol } from "../src/engine.ts";
import { isAbort } from "../src/retry.ts";
import { ensureProfile, type Profile, updateProfile } from "../src/state.ts";
import { signedNetmap } from "./fake-control.ts";

/**
 * Enrolment against a control server that is not there yet. The rule for which
 * errors are waited out is in retry.test.ts; what is checked here is that
 * `enrol` applies it to registering and to polling, and can be stopped.
 */
const cleanup: Array<() => void> = [];
afterEach(() => {
  for (const fn of cleanup.splice(0)) fn();
});

const netmapKey = generateKeyPair("ed25519");
const fast = { minBackoffMs: 5, maxBackoffMs: 20, pollMs: 5 };

type Handler = (path: string) => Response | Promise<Response>;

/** A port nobody listens on yet, and a way to start the server there later. */
function lateServer(handler: Handler) {
  const probe = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") });
  const port = probe.port;
  probe.stop(true);
  const requests: string[] = [];
  let server: ReturnType<typeof Bun.serve> | undefined;
  cleanup.push(() => server?.stop(true));
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    start: () => {
      server = Bun.serve({
        port,
        hostname: "127.0.0.1",
        fetch: (request) => {
          const path = new URL(request.url).pathname;
          requests.push(path);
          nodeKey = nodeKeys.get(`http://127.0.0.1:${port}`) ?? "";
          return handler(path);
        },
      });
    },
  };
}

// A netmap has to name the device it goes to. Which one that is follows from
// the server asked -- several run side by side in one test -- and is set just
// before its handler runs.
const nodeKeys = new Map<string, string>();
let nodeKey = "";
const authorized = () => ({
  status: "authorized",
  nodeId: "n_1",
  netmap: signedNetmap(netmapKey, { nodeKey }),
  netmapPublicKey: netmapKey.publicKey,
});
const pending = () => ({
  status: "pending",
  authUrl: "https://control.example/authorize",
  pollSecret: "s3cret",
});

async function profileFor(
  controlUrl: string,
  known = false,
): Promise<{ profile: Profile; statePath: string }> {
  const statePath = join(await mkdtemp(join(tmpdir(), "wave-enrol-")), "state.json");
  let profile = await ensureProfile(statePath, controlUrl);
  nodeKey = profile.nodeKey.publicKey;
  nodeKeys.set(controlUrl, nodeKey);
  if (known) {
    profile = { ...profile, netmapPublicKey: netmapKey.publicKey };
    await updateProfile(statePath, controlUrl, { netmapPublicKey: netmapKey.publicKey });
  }
  return { profile, statePath };
}

describe("the first connect", () => {
  test("a server that is not up yet is waited for, and the wait is in the log", async () => {
    const server = lateServer(() => Response.json(authorized()));
    const { profile, statePath } = await profileFor(server.url);
    const lines: string[] = [];
    const waits: Array<{ reason: string; delayMs: number } | null> = [];
    setTimeout(server.start, 100);

    const { netmap } = await enrol(profile, statePath, (line) => lines.push(line), undefined, undefined, {
      ...fast,
      onControlWait: (wait) => waits.push(wait),
    });

    expect(netmap.self.hostname).toBe("laptop");
    // One line per failed attempt: why, and when the next one is.
    const said = lines.filter((line) => line.startsWith("control server not reachable"));
    expect(said.length).toBeGreaterThan(0);
    expect(said[0]).toMatch(/\(.+\) — retrying in \d+ms$/);
    // The daemon is told of each wait, and once more when the server is back.
    expect(waits.length).toBe(said.length + 1);
    expect(waits.at(-1)).toBeNull();
    expect(waits[0]?.delayMs).toBe(5);
  });

  test("a poll that cannot reach the server is waited out, and approval still comes", async () => {
    let polls = 0;
    const server = lateServer((path) => {
      if (path === "/v1/machine/register") return Response.json(pending());
      polls++;
      if (polls <= 2) return new Response("starting", { status: 503 });
      return Response.json(authorized());
    });
    server.start();
    const { profile, statePath } = await profileFor(server.url);
    const lines: string[] = [];
    const links: string[] = [];

    await enrol(
      profile,
      statePath,
      (line) => lines.push(line),
      (url) => links.push(url),
      undefined,
      fast,
    );

    expect(links).toEqual(["https://control.example/authorize"]);
    expect(polls).toBe(3);
    expect(lines.filter((line) => line.startsWith("control server not reachable")).length).toBe(2);
  });

  test("an answer that is a refusal ends it at once, not after a wait", async () => {
    const server = lateServer(() => new Response("no", { status: 403 }));
    server.start();
    const { profile, statePath } = await profileFor(server.url, true);

    await expect(enrol(profile, statePath, () => {}, undefined, undefined, fast)).rejects.toThrow("403");
    expect(server.requests).toEqual(["/v1/machine/register"]);
  });

  test("an expired request is reported at once, not polled again", async () => {
    const server = lateServer((path) =>
      path === "/v1/machine/register" ? Response.json(pending()) : Response.json({ status: "expired" }),
    );
    server.start();
    const { profile, statePath } = await profileFor(server.url, true);

    await expect(enrol(profile, statePath, () => {}, undefined, undefined, fast)).rejects.toThrow("expired");
    expect(server.requests).toEqual(["/v1/machine/register", "/v1/machine/poll"]);
  });

  test("a netmap signed by another key than the pinned one is reported, not waited out", async () => {
    const server = lateServer(() => Response.json(authorized()));
    server.start();
    const { profile, statePath } = await profileFor(server.url);
    const other = { ...profile, netmapPublicKey: generateKeyPair("ed25519").publicKey };

    await expect(enrol(other, statePath, () => {}, undefined, undefined, fast)).rejects.toThrow(
      "different netmap signing key",
    );
    expect(server.requests).toEqual(["/v1/machine/register"]);
  });
});

const skewed = () => Response.json({ error: "clock-skew" }, { status: 401 });
const badSignature = () => Response.json({ error: "bad-signature" }, { status: 401 });

describe("a clock that is not set yet", () => {
  test("registering is retried after 401 clock-skew and runs through without anyone stepping in", async () => {
    let registers = 0;
    const server = lateServer(() => (++registers <= 2 ? skewed() : Response.json(authorized())));
    server.start();
    const { profile, statePath } = await profileFor(server.url, true);
    const lines: string[] = [];
    const waits: Array<{ reason: string; delayMs: number; cause?: string } | null> = [];

    const { netmap } = await enrol(profile, statePath, (line) => lines.push(line), undefined, undefined, {
      ...fast,
      onControlWait: (wait) => waits.push(wait),
    });

    expect(netmap.self.hostname).toBe("laptop");
    expect(registers).toBe(3);
    // The cause is named, and it is not the "server not reachable" line.
    const said = lines.filter((line) => line.startsWith("system clock differs"));
    expect(said.length).toBe(2);
    expect(said[0]).toMatch(/waiting for time synchronization, retrying in \d+ms$/);
    expect(lines.filter((line) => line.startsWith("control server not reachable"))).toEqual([]);
    expect(waits.slice(0, 2).map((wait) => wait?.cause)).toEqual(["clock-skew", "clock-skew"]);
    expect(waits.at(-1)).toBeNull();
    expect(lines).toContain("control server reachable again");
  });

  test("a poll that is refused for the clock is waited out too, and approval still comes", async () => {
    let polls = 0;
    const server = lateServer((path) => {
      if (path === "/v1/machine/register") return Response.json(pending());
      return ++polls <= 2 ? skewed() : Response.json(authorized());
    });
    server.start();
    const { profile, statePath } = await profileFor(server.url);
    const lines: string[] = [];

    await enrol(profile, statePath, (line) => lines.push(line), undefined, undefined, fast);

    expect(polls).toBe(3);
    expect(lines.filter((line) => line.startsWith("system clock differs")).length).toBe(2);
  });

  test("any other 401 is reported at once, not repeated", async () => {
    const server = lateServer(() => badSignature());
    server.start();
    const { profile, statePath } = await profileFor(server.url, true);
    const lines: string[] = [];

    await expect(
      enrol(profile, statePath, (line) => lines.push(line), undefined, undefined, fast),
    ).rejects.toThrow("bad-signature");
    expect(server.requests).toEqual(["/v1/machine/register"]);
    expect(lines.filter((line) => /^(system clock|control server not)/.test(line))).toEqual([]);
  });

  test("several waves of one device recover independently of each other", async () => {
    const counts = { a: 0, b: 0, c: 0 };
    const make = (key: keyof typeof counts, skews: number) =>
      lateServer(() => (++counts[key] <= skews ? skewed() : Response.json(authorized())));
    const a = make("a", 1);
    const b = make("b", 4);
    const c = make("c", 0);
    for (const server of [a, b, c]) server.start();

    const runs = await Promise.all(
      [a, b, c].map(async (server) => {
        const { profile, statePath } = await profileFor(server.url, true);
        const lines: string[] = [];
        const result = await enrol(
          profile,
          statePath,
          (line) => lines.push(line),
          undefined,
          undefined,
          fast,
        );
        return { result, lines };
      }),
    );

    expect(runs.map((run) => run.result.state.nodeId)).toEqual(["n_1", "n_1", "n_1"]);
    expect(counts).toEqual({ a: 2, b: 5, c: 1 });
    expect(
      runs.map((run) => run.lines.filter((line) => line.startsWith("system clock differs")).length),
    ).toEqual([1, 4, 0]);
  });

  test("the signal ends the wait for a clock that never comes right", async () => {
    const server = lateServer(() => skewed());
    server.start();
    const { profile, statePath } = await profileFor(server.url, true);
    const controller = new AbortController();

    const running = enrol(profile, statePath, () => {}, undefined, undefined, {
      ...fast,
      signal: controller.signal,
    });
    await Bun.sleep(100);
    controller.abort();

    expect(isAbort(await running.catch((e) => e))).toBe(true);
    expect(server.requests.length).toBeGreaterThan(1);
  });
});

describe("a name that does not resolve", () => {
  // The resolver says it cannot find this whether or not it has a network.
  const nowhere = "http://no-such-host.invalid";

  test("is reported at once for a login a person has just typed", async () => {
    const { profile, statePath } = await profileFor(nowhere, false);
    const lines: string[] = [];

    await expect(
      enrol(profile, statePath, (line) => lines.push(line), undefined, undefined, fast),
    ).rejects.toThrow();
    expect(lines.filter((line) => line.startsWith("control server not reachable"))).toEqual([]);
  });

  test("is waited out for an enrolment that was approved there before", async () => {
    const { profile, statePath } = await profileFor(nowhere, true);
    const controller = new AbortController();
    const lines: string[] = [];

    const running = enrol(profile, statePath, (line) => lines.push(line), undefined, undefined, {
      ...fast,
      signal: controller.signal,
    });
    await Bun.sleep(150);
    controller.abort();

    expect(isAbort(await running.catch((e) => e))).toBe(true);
    expect(lines.filter((line) => line.startsWith("control server not reachable")).length).toBeGreaterThan(1);
  });
});

describe("a resolver that times out", () => {
  // What a Linux client without a working resolver gets: c-ares says
  // `getaddrinfo ETIMEOUT`, which is the network, not the address.
  test("is waited out even for a login never enrolled at, and then gets through", async () => {
    const realFetch = globalThis.fetch;
    cleanup.push(() => {
      globalThis.fetch = realFetch;
    });
    let calls = 0;
    globalThis.fetch = (async () => {
      if (++calls <= 3) {
        throw Object.assign(new TypeError("getaddrinfo ETIMEOUT control.example"), { code: "ETIMEOUT" });
      }
      return Response.json(authorized());
    }) as unknown as typeof fetch;

    const { profile, statePath } = await profileFor("https://control.example", false);
    const lines: string[] = [];

    const result = await enrol(profile, statePath, (line) => lines.push(line), undefined, undefined, fast);

    expect(result.state.nodeId).toBe("n_1");
    expect(calls).toBe(4);
    expect(lines.filter((line) => line.startsWith("control server not reachable")).length).toBe(3);
    expect(lines).toContain("control server reachable again");
  });
});

describe("stopping", () => {
  test("the signal ends the wait for a server that never comes, without a timer left behind", async () => {
    const server = lateServer(() => Response.json(authorized()));
    const { profile, statePath } = await profileFor(server.url);
    const controller = new AbortController();
    const started = Date.now();

    // A minute between tries: only the abort can end this in time.
    const running = enrol(profile, statePath, () => {}, undefined, undefined, {
      minBackoffMs: 60_000,
      maxBackoffMs: 60_000,
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(), 50);

    expect(isAbort(await running.catch((e) => e))).toBe(true);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  test("the signal also ends the wait for approval", async () => {
    const server = lateServer((path) =>
      path === "/v1/machine/register" ? Response.json(pending()) : Response.json({ status: "pending" }),
    );
    server.start();
    const { profile, statePath } = await profileFor(server.url);
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 60);

    const error = await enrol(profile, statePath, () => {}, undefined, undefined, {
      ...fast,
      signal: controller.signal,
    }).catch((e) => e);

    expect(isAbort(error)).toBe(true);
  });
});
