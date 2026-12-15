/**
 * Gives a compiled Windows binary the wavemesh mark instead of Bun's.
 *
 *   bun scripts/windows-icon.ts dist/wave-windows-amd64.exe
 *
 * `bun build --windows-icon` does the same and only runs on Windows: anywhere
 * else it ends the build, and the releases are built on a Mac. So the resource
 * section is rewritten here. Bun's own icon is one uncompressed 256 px image of
 * 270 kB and ours is a few PNGs, so the new section fits where the old one was
 * and nothing else in the file moves.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { BRAND_COLOUR, markPixmap } from "../apps/tray/src/icon.ts";
import { pngFromPixmap } from "../apps/tray/src/png.ts";

/** What Explorer and the taskbar ask for, at 100 to 250 %. */
const SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256];

const RT_ICON = 3;
const RT_GROUP_ICON = 14;
/** Neutral: the mark is the same in every language. */
const LANG_NEUTRAL = 0;

interface Resource {
  type: number | string;
  name: number | string;
  lang: number | string;
  codePage: number;
  data: Buffer;
}

interface Section {
  va: number;
  offset: number;
  size: number;
  /** Where the optional header keeps the directory's address and size. */
  directory: number;
}

function resourceSection(exe: Buffer): Section {
  const header = exe.length >= 0x40 && exe.toString("latin1", 0, 2) === "MZ" ? exe.readUInt32LE(0x3c) : -1;
  if (header < 0 || exe.toString("latin1", header, header + 4) !== "PE\0\0")
    throw new Error("not a Windows executable");
  const optional = header + 24;
  if (exe.readUInt16LE(optional) !== 0x20b) throw new Error("not a 64-bit Windows executable");
  // The third entry of the data directory, which starts at 112 in PE32+.
  const directory = optional + 112 + 2 * 8;
  const va = exe.readUInt32LE(directory);
  const first = optional + exe.readUInt16LE(header + 20);
  for (let i = 0; i < exe.readUInt16LE(header + 6); i++) {
    const at = first + i * 40;
    if (va === 0 || exe.readUInt32LE(at + 12) !== va) continue;
    // No more than is mapped: what lies past the virtual size may not be.
    const size = Math.min(exe.readUInt32LE(at + 8), exe.readUInt32LE(at + 16));
    return { va, offset: exe.readUInt32LE(at + 20), size, directory };
  }
  throw new Error("the executable has no resource section");
}

/** Every resource, flat. The tree is always three deep: type, name, language. */
export function readResources(exe: Buffer): Resource[] {
  const { va, offset, size } = resourceSection(exe);
  const section = exe.subarray(offset, offset + size);
  const entries = (at: number): Array<{ id: number | string; target: number }> => {
    const count = section.readUInt16LE(at + 12) + section.readUInt16LE(at + 14);
    return Array.from({ length: count }, (_, i) => {
      const raw = section.readUInt32LE(at + 16 + i * 8);
      const text = raw & 0x7fffffff;
      const id =
        raw >>> 31 ? section.toString("utf16le", text + 2, text + 2 + section.readUInt16LE(text) * 2) : raw;
      return { id, target: section.readUInt32LE(at + 20 + i * 8) & 0x7fffffff };
    });
  };
  return entries(0).flatMap((type) =>
    entries(type.target).flatMap((name) =>
      entries(name.target).map((lang) => {
        const start = section.readUInt32LE(lang.target) - va;
        return {
          type: type.id,
          name: name.id,
          lang: lang.id,
          codePage: section.readUInt32LE(lang.target + 8),
          data: Buffer.from(section.subarray(start, start + section.readUInt32LE(lang.target + 4))),
        };
      }),
    ),
  );
}

type Tree = Map<number | string, Tree | Resource>;

/** The section's bytes: directories, then names, then the data. */
function serialize(resources: Resource[], va: number): Buffer {
  const root: Tree = new Map();
  for (const resource of resources) {
    const level = (tree: Tree, id: number | string): Tree => {
      const next = (tree.get(id) as Tree | undefined) ?? new Map();
      tree.set(id, next);
      return next;
    };
    level(level(root, resource.type), resource.name).set(resource.lang, resource);
  }

  const chunks: Array<{ at: number; bytes: Buffer }> = [];
  let end = 0;
  const reserve = (length: number): { at: number; bytes: Buffer } => {
    const chunk = { at: end, bytes: Buffer.alloc(length) };
    chunks.push(chunk);
    end = (end + length + 7) & ~7;
    return chunk;
  };
  const write = (tree: Tree): number => {
    // Windows searches these by bisection: names first, then numbers, sorted.
    const sorted = [...tree].sort(([a], [b]) => {
      if (typeof a === "number" && typeof b === "number") return a - b;
      if (typeof a === "string" && typeof b === "string") return a < b ? -1 : 1;
      return typeof a === "string" ? -1 : 1;
    });
    const { at, bytes } = reserve(16 + sorted.length * 8);
    const named = sorted.filter(([id]) => typeof id === "string").length;
    bytes.writeUInt16LE(named, 12);
    bytes.writeUInt16LE(sorted.length - named, 14);
    sorted.forEach(([id, node], i) => {
      let key = id;
      if (typeof key === "string") {
        const text = reserve(2 + key.length * 2);
        text.bytes.writeUInt16LE(key.length, 0);
        text.bytes.write(key, 2, "utf16le");
        key = (text.at | 0x80000000) >>> 0;
      }
      bytes.writeUInt32LE(key, 16 + i * 8);
      let target: number;
      if (node instanceof Map) {
        target = (write(node) | 0x80000000) >>> 0;
      } else {
        const entry = reserve(16);
        const data = reserve(node.data.length);
        node.data.copy(data.bytes);
        entry.bytes.writeUInt32LE(va + data.at, 0);
        entry.bytes.writeUInt32LE(node.data.length, 4);
        entry.bytes.writeUInt32LE(node.codePage, 8);
        target = entry.at;
      }
      bytes.writeUInt32LE(target, 20 + i * 8);
    });
    return at;
  };
  write(root);

  const out = Buffer.alloc(end);
  for (const { at, bytes } of chunks) bytes.copy(out, at);
  return out;
}

/** The mark at every size, and the group that lists them. */
function iconResources(): Resource[] {
  const base = { lang: LANG_NEUTRAL, codePage: 0 };
  const group = Buffer.alloc(6 + SIZES.length * 14);
  group.writeUInt16LE(1, 2); // type: icon
  group.writeUInt16LE(SIZES.length, 4);
  const images = SIZES.map((size, i) => {
    const data = Buffer.from(pngFromPixmap(markPixmap(BRAND_COLOUR, size)));
    const at = 6 + i * 14;
    group[at] = size % 256; // 256 is written as 0
    group[at + 1] = size % 256;
    group.writeUInt16LE(1, at + 4); // planes
    group.writeUInt16LE(32, at + 6); // bits per pixel
    group.writeUInt32LE(data.length, at + 8);
    group.writeUInt16LE(i + 1, at + 12);
    return { ...base, type: RT_ICON, name: i + 1, data };
  });
  return [...images, { ...base, type: RT_GROUP_ICON, name: 1, data: group }];
}

/** The same executable with our icon as its only one. */
export function withIcon(exe: Buffer): Buffer {
  const { va, offset, size, directory } = resourceSection(exe);
  const kept = readResources(exe).filter(({ type }) => type !== RT_ICON && type !== RT_GROUP_ICON);
  const section = serialize([...kept, ...iconResources()], va);
  if (section.length > size)
    throw new Error(`the icon needs ${section.length} bytes and the resource section has ${size}`);
  const out = Buffer.from(exe);
  out.fill(0, offset, offset + size);
  section.copy(out, offset);
  out.writeUInt32LE(section.length, directory + 4);
  return out;
}

if (import.meta.main) {
  const [path] = process.argv.slice(2);
  if (!path) {
    console.error("usage: bun scripts/windows-icon.ts <file.exe>");
    process.exit(2);
  }
  writeFileSync(path, withIcon(readFileSync(path)));
}
