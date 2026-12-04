/**
 * Renders the two Play Store graphics from what the app already ships.
 *
 *   bun mobile/android/store/generate-graphics.ts
 *
 * - icon-512.png         512 x 512, 32-bit PNG (RGBA), full square: Play applies the mask itself.
 * - feature-graphic.png  1024 x 500, 24-bit PNG, no alpha channel.
 *
 * The mark is the launcher foreground (res/drawable/ic_launcher_foreground.xml)
 * on the launcher background (`brand`, design/product-colors.json); the wordmark
 * is the checked-in design/wordmark-dark.png. Nothing is drawn by hand: change
 * the product files and run this again. The output is deterministic.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync, inflateSync } from "node:zlib";
import { concat, crc32, pngFromPixmap } from "../../../apps/tray/src/png.ts";

const ROOT = join(import.meta.dir, "..", "..", "..");
const OUT = import.meta.dir;
const PALETTE = JSON.parse(readFileSync(join(ROOT, "design", "product-colors.json"), "utf8")) as {
  brand: string;
  dark: { background: string; raised: string };
};

type RGB = [number, number, number];
const rgb = (hex: string): RGB => {
  const v = Number.parseInt(hex.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
};

// --- the mark, in the 108 dp space of the launcher foreground -----------------

type Point = [number, number];
const TRANSLATE: Point = [22, 24];
const TOP: Point = [32, 12];
const LEFT: Point = [13, 43];
const RIGHT: Point = [51, 43];
const STROKE = 4;
const NODE_RADIUS = 5.5;
/** The same sine the vector spells out point by point: dips 5 below, then 5 under the baseline. */
const WAVE: Point[] = Array.from({ length: 33 }, (_, i): Point => {
  const x = LEFT[0] + ((RIGHT[0] - LEFT[0]) * i) / 32;
  return [x, 43 - 5 * Math.sin((2 * Math.PI * (x - LEFT[0])) / 38)];
});

/** A signed distance: negative inside the shape. */
type Distance = (x: number, y: number) => number;
type Shape = { distance: Distance; colour: RGB; alpha: number };

const toSegment =
  ([ax, ay]: Point, [bx, by]: Point): Distance =>
  (x, y) => {
    const dx = bx - ax;
    const dy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
    return Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
  };
const stroke = (a: Point, b: Point, width: number): Distance => {
  const d = toSegment(a, b);
  return (x, y) => d(x, y) - width / 2;
};
const disc =
  ([cx, cy]: Point, r: number): Distance =>
  (x, y) =>
    Math.hypot(x - cx, y - cy) - r;
const roundedSquare =
  ([cx, cy]: Point, half: number, radius: number): Distance =>
  (x, y) => {
    const qx = Math.abs(x - cx) - (half - radius);
    const qy = Math.abs(y - cy) - (half - radius);
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
  };
const union =
  (parts: Distance[]): Distance =>
  (x, y) => {
    let best = Number.POSITIVE_INFINITY;
    for (const part of parts) best = Math.min(best, part(x, y));
    return best;
  };

/** The white mark as one shape, mapped from launcher space to pixels: centre, pixels per dp. */
function mark(centre: Point, scale: number): Distance {
  const at = ([x, y]: Point): Point => [
    centre[0] + (x + TRANSLATE[0] - 54) * scale,
    centre[1] + (y + TRANSLATE[1] - 54) * scale,
  ];
  const width = STROKE * scale;
  const parts: Distance[] = [
    stroke(at(LEFT), at(TOP), width),
    stroke(at(TOP), at(RIGHT), width),
    ...WAVE.slice(1).map((p, i) => stroke(at(WAVE[i] as Point), at(p), width)),
    ...[TOP, LEFT, RIGHT].map((p) => disc(at(p), NODE_RADIUS * scale)),
  ];
  return union(parts);
}

// --- a tiny rasteriser: 4 x 4 samples per pixel, source-over ------------------

const SAMPLES = 4;

function paint(width: number, height: number, background: RGB, shapes: Shape[]): Float32Array {
  const rgba = new Float32Array(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let [r, g, b] = background;
      for (const shape of shapes) {
        let inside = 0;
        for (let sy = 0; sy < SAMPLES; sy++) {
          for (let sx = 0; sx < SAMPLES; sx++) {
            if (shape.distance(x + (sx + 0.5) / SAMPLES, y + (sy + 0.5) / SAMPLES) <= 0) inside++;
          }
        }
        if (inside === 0) continue;
        const a = (inside / (SAMPLES * SAMPLES)) * shape.alpha;
        r += (shape.colour[0] - r) * a;
        g += (shape.colour[1] - g) * a;
        b += (shape.colour[2] - b) * a;
      }
      const o = (y * width + x) * 3;
      rgba[o] = r;
      rgba[o + 1] = g;
      rgba[o + 2] = b;
    }
  }
  return rgba;
}

// --- PNG in, PNG out ------------------------------------------------------------

type Raster = { width: number; height: number; rgba: Uint8Array };

/** Reads an 8-bit RGBA, non-interlaced PNG: the form design/wordmark-dark.png has. */
function decodePng(bytes: Uint8Array): Raster {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;
  let width = 0;
  let height = 0;
  const data: Uint8Array[] = [];
  while (offset < bytes.length) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    const body = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = view.getUint32(offset + 8);
      height = view.getUint32(offset + 12);
      if (body[8] !== 8 || body[9] !== 6 || body[12] !== 0)
        throw new Error("expected 8-bit RGBA, no interlace");
    }
    if (type === "IDAT") data.push(body);
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(data));
  const stride = width * 4;
  const out = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)] as number;
    for (let i = 0; i < stride; i++) {
      const byte = raw[y * (stride + 1) + 1 + i] as number;
      const left = i >= 4 ? (out[y * stride + i - 4] as number) : 0;
      const up = y > 0 ? (out[(y - 1) * stride + i] as number) : 0;
      const upLeft = y > 0 && i >= 4 ? (out[(y - 1) * stride + i - 4] as number) : 0;
      let predictor = 0;
      if (filter === 1) predictor = left;
      else if (filter === 2) predictor = up;
      else if (filter === 3) predictor = (left + up) >> 1;
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        predictor = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
      }
      out[y * stride + i] = (byte + predictor) & 255;
    }
  }
  return { width, height, rgba: out };
}

/** Lays a transparent raster over the canvas, scaled by `scale`, bilinear, top-left at (x0, y0). */
function overlay(canvas: Float32Array, width: number, image: Raster, x0: number, y0: number, scale: number) {
  const w = Math.round(image.width * scale);
  const h = Math.round(image.height * scale);
  const sample = (u: number, v: number, c: number): number => {
    const x = Math.max(0, Math.min(image.width - 1, u));
    const y = Math.max(0, Math.min(image.height - 1, v));
    const xi = Math.min(image.width - 2, Math.floor(x));
    const yi = Math.min(image.height - 2, Math.floor(y));
    const fx = x - xi;
    const fy = y - yi;
    const at = (px: number, py: number) => image.rgba[(py * image.width + px) * 4 + c] as number;
    return (
      at(xi, yi) * (1 - fx) * (1 - fy) +
      at(xi + 1, yi) * fx * (1 - fy) +
      at(xi, yi + 1) * (1 - fx) * fy +
      at(xi + 1, yi + 1) * fx * fy
    );
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / scale - 0.5;
      const v = (y + 0.5) / scale - 0.5;
      const a = sample(u, v, 3) / 255;
      if (a === 0) continue;
      const o = ((y0 + y) * width + (x0 + x)) * 3;
      for (let c = 0; c < 3; c++) {
        canvas[o + c] = (canvas[o + c] as number) + (sample(u, v, c) - (canvas[o + c] as number)) * a;
      }
    }
  }
}

const byte = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

/** RGBA, 8 bit: colour type 6, what Play calls a 32-bit PNG. */
function png32(width: number, height: number, canvas: Float32Array): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = 255; // alpha, ARGB order as pngFromPixmap takes it
    data[i * 4 + 1] = byte(canvas[i * 3] as number);
    data[i * 4 + 2] = byte(canvas[i * 3 + 1] as number);
    data[i * 4 + 3] = byte(canvas[i * 3 + 2] as number);
  }
  return pngFromPixmap({ width, height, data });
}

/** RGB, 8 bit: colour type 2, no alpha channel at all. */
function png24(width: number, height: number, canvas: Float32Array): Uint8Array {
  const raw = new Uint8Array(height * (width * 3 + 1));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (let c = 0; c < 3; c++) {
        raw[y * (width * 3 + 1) + 1 + x * 3 + c] = byte(canvas[(y * width + x) * 3 + c] as number);
      }
    }
  }
  return encodeRgb(width, height, raw);
}

function encodeRgb(width: number, height: number, raw: Uint8Array): Uint8Array {
  const chunk = (type: string, body: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + body.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, body.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(body, 8);
    view.setUint32(8 + body.length, crc32(out.subarray(4, 8 + body.length)));
    return out;
  };
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header[8] = 8;
  header[9] = 2; // colour type 2: RGB
  return concat([
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", new Uint8Array(0)),
  ]);
}

// --- the two graphics -----------------------------------------------------------

const BRAND = rgb(PALETTE.brand);
const WHITE: RGB = [255, 255, 255];

/** 512 x 512: launcher background and mark, the mark a little larger than in the launcher mask. */
export function icon512(): Uint8Array {
  const size = 512;
  const scale = (size / 108) * 1.35;
  const canvas = paint(size, size, BRAND, [
    { distance: mark([size / 2, size / 2], scale), colour: WHITE, alpha: 1 },
  ]);
  return png32(size, size, canvas);
}

/** 1024 x 500: dark brand surface, a faint mesh, the app tile and the white-on-dark wordmark. */
export function featureGraphic(): Uint8Array {
  const width = 1024;
  const height = 500;
  const background = rgb(PALETTE.dark.background);
  const shapes: Shape[] = [];

  // The mesh: fixed nodes, a line between every pair closer than 230 px. Quiet on purpose.
  const nodes: Point[] = [
    [60, 70],
    [190, 150],
    [90, 290],
    [230, 400],
    [350, 60],
    [420, 450],
    [560, 30],
    [640, 470],
    [770, 90],
    [860, 420],
    [960, 160],
    [990, 330],
    [880, 230],
    [40, 440],
    [320, 250],
    [700, 270],
  ];
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i] as Point;
      const b = nodes[j] as Point;
      if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 230) {
        shapes.push({ distance: stroke(a, b, 1.5), colour: BRAND, alpha: 0.22 });
      }
    }
  }
  for (const node of nodes) shapes.push({ distance: disc(node, 5), colour: BRAND, alpha: 0.4 });

  // The app tile, 190 px, left of the wordmark; the pair is centred.
  const tile = 190;
  const wordmarkScale = 1.05;
  const wordmark = decodePng(readFileSync(join(ROOT, "design", "wordmark-dark.png")));
  const wordmarkWidth = Math.round(wordmark.width * wordmarkScale);
  const gap = 28;
  const left = Math.round((width - (tile + gap + wordmarkWidth)) / 2);
  const centre: Point = [left + tile / 2, height / 2];
  shapes.push({ distance: roundedSquare(centre, tile / 2, tile * 0.22), colour: BRAND, alpha: 1 });
  shapes.push({ distance: mark(centre, (tile / 108) * 1.35), colour: WHITE, alpha: 1 });

  const canvas = paint(width, height, background, shapes);
  const wordmarkHeight = Math.round(wordmark.height * wordmarkScale);
  overlay(
    canvas,
    width,
    wordmark,
    left + tile + gap,
    Math.round((height - wordmarkHeight) / 2),
    wordmarkScale,
  );
  return png24(width, height, canvas);
}

if (import.meta.main) {
  writeFileSync(join(OUT, "icon-512.png"), icon512());
  writeFileSync(join(OUT, "feature-graphic.png"), featureGraphic());
  console.log(`wrote icon-512.png and feature-graphic.png to ${OUT}`);
}
