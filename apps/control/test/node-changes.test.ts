import { describe, expect, test } from "bun:test";
import { deviceText, NodeChangeLimiter } from "../src/net/node-changes.ts";

/** A limiter whose clock and timers the test moves by hand. */
function limiter(limit = 2, windowMs = 1000) {
  let now = 0;
  const timers: Array<{ at: number; run: () => void }> = [];
  const changes = new NodeChangeLimiter(
    limit,
    windowMs,
    () => now,
    (run, ms) => timers.push({ at: now + ms, run }),
  );
  const advance = async (ms: number) => {
    now += ms;
    for (const timer of timers.splice(0)) {
      if (timer.at <= now) timer.run();
      else timers.push(timer);
    }
    // The flush is async; let it finish before the test looks.
    await Bun.sleep(0);
  };
  return { changes, advance };
}

describe("the per-node change limiter", () => {
  test("applies changes at once while the node has budget", async () => {
    const { changes } = limiter();
    const applied: number[] = [];
    for (const value of [1, 2]) {
      await changes.run("n_1", "capabilities", async () => {
        applied.push(value);
        return true;
      });
    }
    expect(applied).toEqual([1, 2]);
  });

  test("past the budget only the last state is applied, once the window is over", async () => {
    const { changes, advance } = limiter();
    const applied: number[] = [];
    const say = (value: number) =>
      changes.run("n_1", "capabilities", async () => {
        applied.push(value);
        return true;
      });
    for (const value of [1, 2, 3, 4, 5]) await say(value);
    // Two went through; three, four and five wait as one.
    expect(applied).toEqual([1, 2]);
    expect(changes.pendingCount("n_1")).toBe(1);

    await advance(999);
    expect(applied).toEqual([1, 2]);
    await advance(1);
    // Never dropped: the final state is what holds in the end.
    expect(applied).toEqual([1, 2, 5]);
    expect(changes.pendingCount("n_1")).toBe(0);
  });

  test("what is flushed counts against the new window", async () => {
    const { changes, advance } = limiter(1);
    const applied: string[] = [];
    const say = (value: string) =>
      changes.run("n_1", "capabilities", async () => {
        applied.push(value);
        return true;
      });
    await say("a");
    await say("b");
    await advance(1000);
    expect(applied).toEqual(["a", "b"]);
    // The flush was this window's one change.
    await say("c");
    expect(applied).toEqual(["a", "b"]);
    await advance(1000);
    expect(applied).toEqual(["a", "b", "c"]);
  });

  test("a change that moved nothing costs no budget", async () => {
    const { changes } = limiter(1);
    let ran = 0;
    for (let i = 0; i < 10; i++) {
      await changes.run("n_1", "endpoints", async () => {
        ran++;
        return false;
      });
    }
    expect(ran).toBe(10);
  });

  test("kinds wait separately, nodes are counted separately", async () => {
    const { changes, advance } = limiter(1);
    const applied: string[] = [];
    const say = (node: string, kind: string, value: string) =>
      changes.run(node, kind, async () => {
        applied.push(value);
        return true;
      });
    await say("n_1", "capabilities", "caps-1");
    await say("n_1", "capabilities", "caps-2");
    await say("n_1", "endpoints", "endpoints-1");
    await say("n_2", "capabilities", "other");
    expect(applied).toEqual(["caps-1", "other"]);
    await advance(1000);
    expect(applied.sort()).toEqual(["caps-1", "caps-2", "endpoints-1", "other"]);
  });

  test("a later change of a waiting kind does not overtake it", async () => {
    const { changes, advance } = limiter(1, 1000);
    const applied: string[] = [];
    const say = (value: string) =>
      changes.run("n_1", "capabilities", async () => {
        applied.push(value);
        return true;
      });
    await say("a");
    await say("b");
    // The flush is late: the window is over, the timer has not run yet.
    await advance(0);
    await say("c");
    await advance(1000);
    expect(applied).toEqual(["a", "c"]);
  });

  test("a delayed change that throws is logged, not thrown into the void", async () => {
    const { changes, advance } = limiter(1);
    const errors: unknown[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => errors.push(args);
    try {
      await changes.run("n_1", "capabilities", async () => true);
      await changes.run("n_1", "capabilities", async () => {
        throw new Error("database away");
      });
      await advance(1000);
    } finally {
      console.error = original;
    }
    expect(errors).toHaveLength(1);
  });

  test("take() is the budget for a change that cannot wait", () => {
    const { changes } = limiter(2);
    expect([changes.take("n_1"), changes.take("n_1"), changes.take("n_1")]).toEqual([true, true, false]);
    expect(changes.take("n_2")).toBe(true);
  });
});

describe("what a device says about itself", () => {
  test("loses its control characters and is cut to length", () => {
    const esc = String.fromCharCode(0x1b);
    const nul = String.fromCharCode(0);
    expect(deviceText(`1.2.3${esc}[2J${nul}\r\n`, 64)).toBe("1.2.3[2J");
    expect(deviceText(`safe${String.fromCharCode(0x202e)}txt`, 64)).toBe("safetxt");
    expect(deviceText(`a${String.fromCharCode(0x9b)}b`, 64)).toBe("ab");
    expect(deviceText("x".repeat(500), 32)).toHaveLength(32);
    expect(deviceText("linux-arm64", 32)).toBe("linux-arm64");
    expect(deviceText("Grüße, 世界", 64)).toBe("Grüße, 世界");
  });
});
