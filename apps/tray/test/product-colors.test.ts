import { expect, test } from "bun:test";
import { resolve } from "node:path";
import product from "../../../design/product-colors.json";

const luminance = (hex: string): number => {
  const rgb = [1, 3, 5].map((at) => {
    const s = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return (rgb[0] ?? 0) * 0.2126 + (rgb[1] ?? 0) * 0.7152 + (rgb[2] ?? 0) * 0.0722;
};
const contrast = (a: string, b: string): number => {
  const x = luminance(a),
    y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
for (const mode of ["light", "dark"] as const) {
  test(`${mode} product colours keep normal text, actions and status readable`, () => {
    const p = product[mode];
    for (const background of [p.background, p.surface, p.sidebar, p.raised]) {
      for (const foreground of [p.text, p.muted, p.accent, p.success, p.warning, p.danger]) {
        expect(contrast(foreground, background)).toBeGreaterThanOrEqual(4.5);
      }
    }
    expect(contrast(p.onSelection, p.selection)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(p.onAction, p.actionFill)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(p.success, p.successSurface)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(p.border, p.surface)).toBeGreaterThanOrEqual(3);
  });
}
test("native generated resources agree with the product source", () => {
  const result = Bun.spawnSync([process.execPath, "run", "design:check"], {
    cwd: resolve(import.meta.dir, "../../.."),
    stdout: "pipe",
    stderr: "pipe",
  });
  expect(result.stderr.toString()).not.toContain("out of date");
  expect(result.exitCode).toBe(0);
}, 30_000);
