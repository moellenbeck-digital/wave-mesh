import { describe, expect, test } from "bun:test";
import { createMemoryNonceStore } from "./httpsig.ts";

describe("the in-memory nonce store", () => {
  test("a nonce is claimed once inside its window and again after it", () => {
    let now = 1_000_000;
    const store = createMemoryNonceStore({ now: () => now });
    expect(store.claim("k:n", now + 600_000)).toBe(true);
    expect(store.claim("k:n", now + 600_000)).toBe(false);
    now += 600_001;
    expect(store.claim("k:n", now + 600_000)).toBe(true);
  });

  test("expired entries leave without a claim walking the whole store", () => {
    let now = 1_000_000;
    const store = createMemoryNonceStore({ now: () => now });
    for (let i = 0; i < 5000; i++) store.claim(`k:${i}`, now + 60_000 + (i % 3) * 30_000);
    expect(store.size).toBe(5000);
    // Still inside every window: nothing may go, or a replay would pass.
    now += 59_000;
    store.claim("k:late", now + 600_000);
    expect(store.size).toBe(5001);
    expect(store.claim("k:17", now + 600_000)).toBe(false);
    // Past all of them: the next claim finds only what is still live.
    now += 200_000;
    store.claim("k:after", now + 600_000);
    expect(store.size).toBe(2);
  });

  test("a nonce claimed again after it expired is not evicted with its old bucket", () => {
    let now = 1_000_000;
    const store = createMemoryNonceStore({ now: () => now });
    store.claim("k:n", now + 10_000);
    now += 10_001;
    expect(store.claim("k:n", now + 600_000)).toBe(true);
    now += 120_000;
    store.claim("k:other", now + 600_000);
    expect(store.claim("k:n", now + 600_000)).toBe(false);
  });

  test("a full store refuses instead of growing or forgetting", () => {
    let now = 1_000_000;
    const store = createMemoryNonceStore({ limit: 3, now: () => now });
    for (const nonce of ["a", "b", "c"]) expect(store.claim(nonce, now + 60_000)).toBe(true);
    // Refused, not let in unrecorded: that would be a replay window anybody
    // could open by filling the store first.
    expect(store.claim("d", now + 60_000)).toBe(false);
    expect(store.size).toBe(3);
    expect(store.claim("a", now + 60_000)).toBe(false);
    now += 120_000;
    expect(store.claim("d", now + 60_000)).toBe(true);
    expect(store.size).toBe(1);
  });

  test("a nonce no client would send is refused rather than stored", () => {
    const store = createMemoryNonceStore();
    expect(store.claim(`k:${"x".repeat(10_000)}`, Date.now() + 60_000)).toBe(false);
    expect(store.size).toBe(0);
  });
});
