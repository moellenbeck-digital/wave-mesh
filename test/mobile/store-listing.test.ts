// The Play Store package under mobile/android/store: the limits the Play
// Console enforces when the texts are pasted in, and the sizes it demands of
// the two graphics. Nothing here talks to Google; it fails here, with the field
// named, instead of in the console on release day.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const STORE = join(import.meta.dir, "..", "..", "mobile", "android", "store");

// Play Console limits, in characters (not bytes).
const LIMITS = { title: 30, shortDescription: 80, fullDescription: 4000 } as const;
const LANGUAGES = ["en-US", "de-DE"] as const;

type Listing = { title: string; shortDescription: string; fullDescription: string };
type Listings = { packageName: string; defaultLanguage: string; listings: Record<string, Listing> };

const listing = JSON.parse(readFileSync(join(STORE, "listing.json"), "utf8")) as Listings;
const length = (text: string) => [...text].length;

describe("listing.json", () => {
  test("belongs to the published application id, English is the default", () => {
    expect(listing.packageName).toBe("org.wavemesh.app");
    expect(listing.defaultLanguage).toBe("en-US");
    expect(Object.keys(listing.listings).sort()).toEqual([...LANGUAGES].sort());
  });

  for (const language of LANGUAGES) {
    describe(language, () => {
      for (const [field, limit] of Object.entries(LIMITS)) {
        test(`${field} is filled and at most ${limit} characters`, () => {
          const text = (listing.listings[language] as Listing)[field as keyof Listing];
          expect(typeof text).toBe("string");
          expect(length(text.trim())).toBeGreaterThan(0);
          expect(length(text)).toBeLessThanOrEqual(limit);
        });
      }

      test("says wavemesh the way the product spells it, and never names another platform", () => {
        const all = Object.values(listing.listings[language] as Listing).join("\n");
        expect(all).toContain("wavemesh");
        expect(all).not.toMatch(/wave-mesh|wave mesh|iphone|ipad|\bios\b/i);
      });
    });
  }
});

/** Width, height, bit depth and PNG colour type from the IHDR chunk. */
function header(file: string) {
  const bytes = readFileSync(join(STORE, file));
  expect([...bytes.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    width: view.getUint32(16),
    height: view.getUint32(20),
    depth: bytes[24],
    colourType: bytes[25],
    size: bytes.length,
  };
}

describe("graphics", () => {
  test("icon-512.png is 512 x 512, 8-bit RGBA (32-bit PNG), under 1 MB", () => {
    const png = header("icon-512.png");
    expect(png).toMatchObject({ width: 512, height: 512, depth: 8, colourType: 6 });
    expect(png.size).toBeLessThan(1024 * 1024);
  });

  test("feature-graphic.png is 1024 x 500, RGB without an alpha channel, under 15 MB", () => {
    const png = header("feature-graphic.png");
    expect(png).toMatchObject({ width: 1024, height: 500, depth: 8, colourType: 2 });
    expect(png.size).toBeLessThan(15 * 1024 * 1024);
  });
});
