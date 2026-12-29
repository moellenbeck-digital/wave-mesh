#!/usr/bin/env node
// Prints the App Store version (CFBundleShortVersionString) of this checkout:
// the `version` of the root package.json, which the release flow sets, without
// a pre-release suffix. Apple takes only X.Y.Z -- "0.26.0-develop.3" is built
// and uploaded as 0.26.0.
//
//   node mobile/ios/marketing-version.mjs [package.json]
//
// On anything that is not a semantic version it exits non-zero rather than
// guessing one; upload.sh then stops before it builds.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** "0.26.0-develop.3" -> "0.26.0"; "0.25.2" -> "0.25.2". Throws on anything else. */
export function marketingVersion(version) {
  const match = /^(\d+\.\d+\.\d+)(?:[-+][0-9A-Za-z.+-]*)?$/.exec(String(version ?? "").trim());
  if (!match) throw new Error(`"${version}" is not a semantic version (X.Y.Z[-pre-release])`);
  return match[1];
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const file = process.argv[2] ?? fileURLToPath(new URL("../../package.json", import.meta.url));
    console.log(marketingVersion(JSON.parse(readFileSync(file, "utf8")).version));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
