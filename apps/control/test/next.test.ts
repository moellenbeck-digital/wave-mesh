import { describe, expect, test } from "bun:test";
import { safeNext } from "../src/routes/next.ts";

describe("where a detour may come back to", () => {
  test("a path on this server", () => {
    for (const path of ["/", "/waves/w_1", "/machine/authorize?request=r_1&wave=w_1", "/join/abc#x"]) {
      expect(safeNext(path)).toBe(path);
    }
  });

  test("nothing a browser would read as another site", () => {
    for (const path of [
      "//evil.example",
      "/\\evil.example/login",
      "/\\/evil.example",
      "/\t/evil.example",
      "/\n/evil.example",
      "/a\\b",
      "https://evil.example",
      "evil.example",
      "",
    ]) {
      expect(safeNext(path)).toBeUndefined();
      // What it is all for: resolved the way a browser does, a path that is
      // let through stays on the server.
    }
    expect(safeNext(undefined)).toBeUndefined();
    for (const path of ["/", "/a/b?c=//d", "/x:y"]) {
      expect(new URL(safeNext(path) as string, "https://wave.example").origin).toBe("https://wave.example");
    }
  });
});
