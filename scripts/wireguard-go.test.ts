import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// D17: the desktop binary (scripts/wireguard-go/go.mod) and the phone core
// (mobile/core/go.mod) must link the same wireguard-go. Two pins that drift
// apart would mean a hybrid handshake that works between laptops and not
// between a laptop and a phone -- or the other way round -- and nothing in
// either build would notice.

const root = join(import.meta.dir, "..");
const REPLACE = /^replace golang\.zx2c4\.com\/wireguard => (\S+) (\S+)$/m;

function replaceOf(file: string): { path: string; version: string } {
  const match = REPLACE.exec(readFileSync(join(root, file), "utf8"));
  if (!match?.[1] || !match[2]) throw new Error(`${file} has no replace for golang.zx2c4.com/wireguard`);
  return { path: match[1], version: match[2] };
}

describe("wireguard-go pin", () => {
  test("desktop and mobile core link the same fork at the same commit", () => {
    const desktop = replaceOf("scripts/wireguard-go/go.mod");
    const mobile = replaceOf("mobile/core/go.mod");
    expect(desktop.path).toBe("github.com/moellenbeck-digital/wireguard-go");
    expect(mobile).toEqual(desktop);
  });

  test("no image or workflow fetches plain upstream any more", () => {
    // `go get`/`go install golang.zx2c4.com/wireguard@…` ignores our replace
    // and ships a wireguard-go that rejects `hybrid=`.
    const files = [
      "apps/connector/Dockerfile",
      "apps/pier/Dockerfile",
      "deploy/synology/Dockerfile",
      "test/e2e/docker/Dockerfile",
      "scripts/build-clients.sh",
      ...readdirSync(join(root, ".github/workflows")).map((name) => `.github/workflows/${name}`),
    ];
    for (const file of files) {
      const text = readFileSync(join(root, file), "utf8");
      expect({ file, fetches: /go (get|install) "?golang\.zx2c4\.com\/wireguard@/.test(text) }).toEqual({
        file,
        fetches: false,
      });
    }
  });
});
