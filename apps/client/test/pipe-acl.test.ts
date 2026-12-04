import { describe, expect, test } from "bun:test";
import { applyPipeAcl, type PipeNative, pipeSddl, sidToString } from "../src/pipe-acl.ts";

/**
 * @t184 Who may open the daemon's named pipe on Windows. The SDDL and the SID
 * text are pure and tested here; the calls into Windows are not, and need a
 * Windows machine.
 */

const PIPE = "\\\\.\\pipe\\wave-waved";
const GROUP_SID = "S-1-5-21-1004336348-1177238915-682003330-1105";

/** A Windows that knows the group `wave` and records what it was asked to set. */
function fakeNative(overrides: Partial<PipeNative> = {}) {
  const set: Array<{ path: string; sddl: string }> = [];
  const native: PipeNative = {
    groupSid: (name) => (name === "wave" ? GROUP_SID : null),
    setDacl: (path, sddl) => {
      set.push({ path, sddl });
    },
    ...overrides,
  };
  return { native, set };
}

describe("@t184 the pipe's security descriptor", () => {
  test("@t184 SYSTEM and Administrators get full access, the group read and write, nobody else anything", () => {
    const sddl = pipeSddl(GROUP_SID);
    expect(sddl).toBe(`D:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;GRGW;;;${GROUP_SID})`);
    // Protected, so nothing is inherited; and exactly three entries, all allows.
    expect(sddl.startsWith("D:P(")).toBe(true);
    expect(sddl.match(/\(/g)?.length).toBe(3);
    expect(sddl).not.toContain(";WD)"); // Everyone
    expect(sddl).not.toContain(";BU)"); // Users
    expect(sddl).not.toContain(";AU)"); // Authenticated Users
    expect(sddl).not.toContain(";IU)"); // Interactive users
    expect(sddl).not.toContain("(D;"); // no deny entries to be reordered around
  });

  test("@t184 refuses anything that is not a SID, so nothing can be smuggled into the string", () => {
    for (const bad of ["", "wave", "S-1-5", "S-1-5-21-1)(A;;GA;;;WD", "S-2-5-21-1", "S-1-5-21-x"]) {
      expect(() => pipeSddl(bad)).toThrow("not a SID");
    }
  });

  test("@t184 reads a SID's bytes back into its text", () => {
    // S-1-5-21-1-2-3: revision 1, four sub-authorities, authority 5 (big endian).
    const bytes = new Uint8Array(24);
    const view = new DataView(bytes.buffer);
    bytes[0] = 1;
    bytes[1] = 4;
    view.setUint32(4, 5, false);
    [21, 1, 2, 3].forEach((value, index) => {
      view.setUint32(8 + 4 * index, value, true);
    });
    expect(sidToString(bytes)).toBe("S-1-5-21-1-2-3");
    // Truncated, or of a revision there is none: not a SID.
    expect(sidToString(bytes.subarray(0, 12))).toBeNull();
    bytes[0] = 2;
    expect(sidToString(bytes)).toBeNull();
    expect(sidToString(new Uint8Array(3))).toBeNull();
  });
});

describe("@t184 applying the ACL", () => {
  test("@t184 sets the group's ACL when the group exists", () => {
    const { native, set } = fakeNative();
    const log: string[] = [];
    expect(applyPipeAcl(PIPE, "wave", native, (line) => log.push(line))).toBe(true);
    expect(set).toEqual([{ path: PIPE, sddl: pipeSddl(GROUP_SID) }]);
    expect(log.join("\n")).toContain("group wave read and write");
  });

  test("@t184 without the group the default ACL stays, and the log says why", () => {
    const { native, set } = fakeNative();
    const log: string[] = [];
    expect(applyPipeAcl(PIPE, "no-such-group", native, (line) => log.push(line))).toBe(false);
    expect(set).toEqual([]);
    expect(log.join("\n")).toContain("no-such-group does not exist");
    expect(log.join("\n")).toContain("default ACL stays");
  });

  test("@t184 a failing call leaves the default ACL and is logged, not thrown", () => {
    const { native } = fakeNative({
      setDacl: () => {
        throw new Error("SetSecurityInfo returned 5");
      },
    });
    const log: string[] = [];
    expect(applyPipeAcl(PIPE, "wave", native, (line) => log.push(line))).toBe(false);
    expect(log.join("\n")).toContain("SetSecurityInfo returned 5");
  });

  test("@t184 a failing lookup is the same as a missing group", () => {
    const { native, set } = fakeNative({
      groupSid: () => {
        throw new Error("advapi32 is not there");
      },
    });
    const log: string[] = [];
    expect(applyPipeAcl(PIPE, "wave", native, (line) => log.push(line))).toBe(false);
    expect(set).toEqual([]);
    expect(log.join("\n")).toContain("advapi32 is not there");
  });

  test("@t184 no way to set an ACL, or no group configured: nothing is attempted", () => {
    const { native, set } = fakeNative();
    expect(applyPipeAcl(PIPE, "wave", null, () => {})).toBe(false);
    expect(applyPipeAcl(PIPE, undefined, native, () => {})).toBe(false);
    expect(set).toEqual([]);
  });
});
