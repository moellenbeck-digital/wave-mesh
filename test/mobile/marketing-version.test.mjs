// The iOS app's version follows the release: package.json's `version`, cut to
// X.Y.Z (Apple takes no pre-release suffix). upload.sh hands it to xcodebuild;
// project.yml keeps only a placeholder that the build overrides. The built app
// and its extensions are checked on macOS by check-version.sh (upload.sh on the
// archive, testflight.yml on the simulator build); this file checks the wiring.
import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { marketingVersion } from "../../mobile/ios/marketing-version.mjs";

const script = new URL("../../mobile/ios/marketing-version.mjs", import.meta.url).pathname;
const read = (relative) => readFileSync(new URL(`../../${relative}`, import.meta.url), "utf8");
const parts = (version) => version.split(".").map(Number);

describe("marketingVersion", () => {
  test("a release version is taken as it is", () => {
    expect(marketingVersion("0.25.2")).toBe("0.25.2");
    expect(marketingVersion("1.10.0")).toBe("1.10.0");
  });

  test("a pre-release suffix is cut", () => {
    expect(marketingVersion("0.26.0-develop.3")).toBe("0.26.0");
    expect(marketingVersion("0.26.0-insiders.1")).toBe("0.26.0");
    expect(marketingVersion("0.26.0+build.5")).toBe("0.26.0");
  });

  test("anything else is an error, not a guess", () => {
    for (const bad of ["", undefined, "0.26", "v0.26.0", "0.26.0.1", "latest"]) {
      expect(() => marketingVersion(bad)).toThrow();
    }
  });
});

describe("marketing-version.mjs", () => {
  test("prints the root package.json's version without suffix", () => {
    const expected = marketingVersion(JSON.parse(read("package.json")).version);
    expect(execFileSync("node", [script], { encoding: "utf8" }).trim()).toBe(expected);
  });

  test("reads the file it is given", () => {
    const file = new URL("fixtures/marketing-version-package.json", import.meta.url).pathname;
    expect(execFileSync("node", [script, file], { encoding: "utf8" }).trim()).toBe("0.26.0");
  });
});

describe("project.yml and upload.sh", () => {
  const yml = read("mobile/ios/project.yml");
  const placeholder = /MARKETING_VERSION: "([^"]*)"/.exec(yml)?.[1];

  test("project.yml holds a placeholder, no release number that could go stale", () => {
    expect(placeholder).toBe("0.0.0");
    expect(yml).not.toContain("0.23.0");
    expect(yml).not.toContain(marketingVersion(JSON.parse(read("package.json")).version));
  });

  test("the upload build takes the version from the release", () => {
    const upload = read("mobile/ios/upload.sh");
    expect(upload).toContain("node marketing-version.mjs");
    expect(upload).toContain('MARKETING_VERSION="$marketing_version"');
  });

  test("the archive is checked before the upload", () => {
    const upload = read("mobile/ios/upload.sh");
    const check = upload.indexOf("./check-version.sh");
    expect(check).toBeGreaterThan(upload.indexOf("archive"));
    expect(check).toBeLessThan(upload.indexOf("-exportArchive"));
  });

  test("the iOS tests build with the release version and check the result", () => {
    const workflow = read(".github/workflows/testflight.yml");
    expect(workflow).toContain('MARKETING_VERSION="$(node marketing-version.mjs)"');
    expect(workflow).toContain("./mobile/ios/check-version.sh");
  });

  // The share extension and the tunnel must carry the app's version, or the
  // store refuses the upload. They do when none of them sets one of its own:
  // the version stands once, in the shared base settings, and no Info.plist
  // (checked in or described in project.yml) names a version.
  test("one version for app and extensions: set once, in the base settings", () => {
    const code = yml.split("\n").filter((line) => !line.trim().startsWith("#"));
    for (const key of ["MARKETING_VERSION", "CURRENT_PROJECT_VERSION"]) {
      const lines = code.filter((line) => line.includes(key));
      expect(lines).toHaveLength(1);
      expect(lines[0]).toStartWith(`    ${key}:`);
    }
    const base = /^settings:\n {2}base:\n((?: {4}.*\n|\s*\n|\s*#.*\n)+)/m.exec(yml)?.[1] ?? "";
    expect(base).toContain("MARKETING_VERSION:");
    expect(base).toContain("CURRENT_PROJECT_VERSION:");
    expect(code.join("\n")).not.toMatch(/CFBundle(Short)?Version/);
  });

  test("no checked-in Info.plist names a version", () => {
    const dir = new URL("../../mobile/ios/", import.meta.url);
    const plists = readdirSync(dir, { recursive: true }).filter((file) => String(file).endsWith(".plist"));
    for (const file of plists) {
      expect(readFileSync(new URL(String(file), dir), "utf8")).not.toMatch(/CFBundle(Short)?Version/);
    }
  });
});

describe("Android", () => {
  const gradle = read("mobile/android/app/build.gradle.kts");

  test("versionName comes from the root package.json, not from a number in the build file", () => {
    expect(gradle).toContain('file("../../package.json")');
    expect(gradle).toContain("versionName = releaseVersion.get()");
    expect(gradle).not.toMatch(/versionName = "/);
  });
});
