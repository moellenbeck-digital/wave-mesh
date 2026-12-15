import { describe, expect, test } from "bun:test";
import { readResources, withIcon } from "../../../scripts/windows-icon.ts";

const VA = 0x1000;
const RAW = 0x200;

/** A PE32+ file with one section, holding one icon the way Bun's does. */
function exe(sectionSize: number): Buffer {
  const out = Buffer.alloc(RAW + sectionSize + 4);
  out.write("MZ", 0, "latin1");
  out.writeUInt32LE(0x80, 0x3c);
  out.write("PE\0\0", 0x80, "latin1");
  out.writeUInt16LE(1, 0x86); // sections
  out.writeUInt16LE(240, 0x94); // size of the optional header
  out.writeUInt16LE(0x20b, 0x98);
  out.writeUInt32LE(VA, 0x98 + 128);
  out.writeUInt32LE(sectionSize, 0x98 + 132);
  const header = 0x98 + 240;
  out.writeUInt32LE(sectionSize, header + 8);
  out.writeUInt32LE(VA, header + 12);
  out.writeUInt32LE(sectionSize, header + 16);
  out.writeUInt32LE(RAW, header + 20);
  out.write("next", RAW + sectionSize, "latin1");

  const s = out.subarray(RAW, RAW + sectionSize);
  const directory = (at: number, named: number, entries: Array<[number, number]>) => {
    s.writeUInt16LE(named, at + 12);
    s.writeUInt16LE(entries.length - named, at + 14);
    entries.forEach(([id, target], i) => {
      s.writeUInt32LE(id >>> 0, at + 16 + i * 8);
      s.writeUInt32LE(target >>> 0, at + 20 + i * 8);
    });
  };
  const sub = 0x80000000;
  directory(0, 0, [
    [14, sub + 0x40],
    [16, sub + 0x80],
  ]);
  directory(0x40, 1, [[sub + 0xc0, sub + 0x60]]);
  directory(0x60, 0, [[1033, 0xd0]]);
  directory(0x80, 0, [[1, sub + 0xa0]]);
  directory(0xa0, 0, [[1033, 0xe0]]);
  s.writeUInt16LE(3, 0xc0);
  s.write("BUN", 0xc2, "utf16le");
  for (const at of [0xd0, 0xe0]) {
    s.writeUInt32LE(VA + 0xf0, at);
    s.writeUInt32LE(4, at + 4);
  }
  s.write("data", 0xf0, "latin1");
  return out;
}

describe("the icon of wave.exe", () => {
  test("replaces the one that was there and keeps every other resource", () => {
    const original = exe(0x8000);
    expect(readResources(original).map(({ type, name }) => [type, name])).toEqual([
      [14, "BUN"],
      [16, 1],
    ]);
    const resources = readResources(withIcon(original));
    const groups = resources.filter(({ type }) => type === 14);
    expect(groups.map(({ name }) => name)).toEqual([1]);
    expect(resources.find(({ type }) => type === 16)?.data.toString()).toBe("data");

    // Each entry of the group names an image that is there, at its length.
    const group = groups[0]?.data ?? Buffer.alloc(0);
    const count = group.readUInt16LE(4);
    expect(count).toBe(9);
    for (let i = 0; i < count; i++) {
      const image = resources.find(
        ({ type, name }) => type === 3 && name === group.readUInt16LE(6 + i * 14 + 12),
      );
      expect(image?.data.length).toBe(group.readUInt32LE(6 + i * 14 + 8));
      expect(image?.data.toString("latin1", 1, 4)).toBe("PNG");
    }
  });

  test("moves nothing else in the file", () => {
    const original = exe(0x8000);
    const changed = withIcon(original);
    expect(changed.length).toBe(original.length);
    expect(changed.toString("latin1", RAW + 0x8000)).toBe("next");
  });

  test("ends the build rather than writing past the section", () => {
    expect(() => withIcon(exe(0x400))).toThrow("resource section has 1024");
    expect(() => withIcon(Buffer.from("wave"))).toThrow("not a Windows executable");
  });
});
