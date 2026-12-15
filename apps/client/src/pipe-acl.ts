/**
 * Who may open the daemon's named pipe on Windows.
 *
 * `node:net` creates the pipe and sets no ACL, so what it gets is the default:
 * full control for SYSTEM and Administrators, read for Everyone -- and read is
 * not enough to connect, which needs write as well. An ordinary account, and
 * an Administrator under UAC who did not ask to be elevated (their token has
 * the group switched off), are therefore turned away, and so is the tray, which
 * runs at `LeastPrivilege` on purpose.
 *
 * The daemon therefore replaces the pipe's DACL once it is listening: full
 * control for SYSTEM and Administrators, read and write for the local group
 * `wave`, nothing for anybody else. The ACL is *protected* so that it does
 * not inherit anything. Where the group does not exist or the call fails, the
 * default ACL stays and the reason is logged -- the pipe is never more open
 * than it was before, only more specific.
 *
 * What is pure (the SDDL, the SID text) is tested. What touches Windows
 * ({@link windowsPipeNative}) can only be exercised on Windows.
 */

/** The group the install creates and the daemon trusts. */
export const WAVE_GROUP = "wave";

/** A SID in its text form, `S-1-5-21-...`; anything else never reaches an SDDL string. */
const SID_TEXT = /^S-1-\d+(-\d+)+$/;

/**
 * The security descriptor for the pipe.
 *
 * `D:P` is a protected DACL; SY and BA are SYSTEM and the built-in
 * Administrators, FA is full access, and GRGW is generic read plus generic
 * write -- what a client asks for when it opens a pipe. There is no entry for
 * Everyone, for Users or for Authenticated Users, so no entry opens it wider.
 */
export function pipeSddl(groupSid: string): string {
  if (!SID_TEXT.test(groupSid)) throw new Error(`not a SID: ${groupSid}`);
  return `D:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;GRGW;;;${groupSid})`;
}

/**
 * The descriptor of the administrators' pipe: nobody but SYSTEM and the
 * built-in Administrators. Under UAC an Administrator who did not ask to be
 * elevated has that group for denying only, and is turned away like anyone.
 */
export const ADMIN_PIPE_SDDL = "D:P(A;;FA;;;SY)(A;;FA;;;BA)";

/**
 * A SID's binary form as its text: revision, the 48-bit authority (big
 * endian), then the sub-authorities (little endian). `LookupAccountNameW`
 * hands the first back; the SDDL needs the second.
 */
export function sidToString(bytes: Uint8Array): string | null {
  if (bytes.byteLength < 8) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const revision = view.getUint8(0);
  const count = view.getUint8(1);
  if (revision !== 1 || count < 1 || bytes.byteLength < 8 + 4 * count) return null;
  const authority = view.getUint16(2, false) * 2 ** 32 + view.getUint32(4, false);
  const parts = [`S-${revision}-${authority}`];
  for (let index = 0; index < count; index++) parts.push(String(view.getUint32(8 + 4 * index, true)));
  return parts.join("-");
}

/** What the real thing has to be able to do; a test passes a fake. */
export interface PipeNative {
  /**
   * The SID of a *group* by that name (a local group or an alias), as text.
   * Null when there is none -- or when the name belongs to something that is
   * not a group, because granting a user of that name access would be
   * granting the wrong thing.
   */
  groupSid(name: string): string | null;
  /** Replaces the pipe's DACL with the SDDL's. Throws when it cannot. */
  setDacl(path: string, sddl: string): void;
}

/**
 * Puts the ACL on the pipe, or leaves the default and says why.
 * Returns whether the group's ACL is in place.
 */
export function applyPipeAcl(
  path: string,
  group: string | undefined,
  native: PipeNative | null,
  log: (message: string) => void,
): boolean {
  const keep = (reason: string): false => {
    log(`control channel is a named pipe; ${reason}, so the default ACL stays (SYSTEM and Administrators)`);
    return false;
  };
  if (!native) return keep("there is no way to set an ACL here");
  if (!group) return keep("no group was configured");
  let sid: string | null;
  try {
    sid = native.groupSid(group);
  } catch (error) {
    return keep(`looking up group ${group} failed (${errorText(error)})`);
  }
  if (!sid) return keep(`the local group ${group} does not exist`);
  try {
    native.setDacl(path, pipeSddl(sid));
  } catch (error) {
    return keep(`setting the ACL failed (${errorText(error)})`);
  }
  log(`control pipe ${path}: SYSTEM and Administrators full access, group ${group} read and write`);
  return true;
}

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

// ---- the real thing (Windows only) -----------------------------------------

const wide = (text: string): Buffer => Buffer.from(`${text}\0`, "utf16le");

const WRITE_DAC = 0x00040000;
const READ_CONTROL = 0x00020000;
const SHARE_READ_WRITE = 0x3;
const OPEN_EXISTING = 3;
const SE_KERNEL_OBJECT = 6;
const DACL_SECURITY_INFORMATION = 0x4;
const PROTECTED_DACL_SECURITY_INFORMATION = 0x80000000;
const SDDL_REVISION_1 = 1;
/** SidTypeGroup and SidTypeAlias: a domain or global group, and a local one. */
const GROUP_SID_TYPES = new Set([2, 4]);
const INVALID_HANDLE = 2n ** 64n - 1n;

/**
 * Loads Windows' own functions on first use.
 *
 * The pipe is opened by name with only WRITE_DAC and READ_CONTROL, as a client
 * would, and its DACL replaced through that handle: libuv holds the server end
 * and exposes no way to reach it. That consumes one waiting pipe instance for
 * the moment it takes, which the server sees as a client that connected and
 * left.
 */
export async function windowsPipeNative(): Promise<PipeNative> {
  const { dlopen, FFIType, ptr } = await import("bun:ffi");
  const { ptr: P, u32, i32 } = FFIType;
  const kernel32 = dlopen("kernel32.dll", {
    CreateFileW: { args: [P, u32, u32, P, u32, u32, P], returns: P },
    CloseHandle: { args: [P], returns: i32 },
    LocalFree: { args: [P], returns: P },
  });
  const advapi32 = dlopen("advapi32.dll", {
    LookupAccountNameW: { args: [P, P, P, P, P, P, P], returns: i32 },
    ConvertStringSecurityDescriptorToSecurityDescriptorW: { args: [P, u32, P, P], returns: i32 },
    GetSecurityDescriptorDacl: { args: [P, P, P, P], returns: i32 },
    SetSecurityInfo: { args: [P, u32, u32, P, P, P, P], returns: u32 },
  });

  return {
    groupSid(name) {
      const sid = new Uint8Array(68); // SECURITY_MAX_SID_SIZE
      const sidSize = new Uint32Array([sid.byteLength]);
      const domain = new Uint16Array(256);
      const domainSize = new Uint32Array([domain.length]);
      const use = new Uint32Array(1);
      const found = advapi32.symbols.LookupAccountNameW(
        null,
        ptr(wide(name)),
        ptr(sid),
        ptr(sidSize),
        ptr(domain),
        ptr(domainSize),
        ptr(use),
      );
      if (!found) return null;
      const type = use[0] ?? 0;
      if (!GROUP_SID_TYPES.has(type)) return null;
      return sidToString(sid.subarray(0, sidSize[0] ?? 0));
    },

    setDacl(path, sddl) {
      const descriptor = new BigUint64Array(1);
      if (
        !advapi32.symbols.ConvertStringSecurityDescriptorToSecurityDescriptorW(
          ptr(wide(sddl)),
          SDDL_REVISION_1,
          ptr(descriptor),
          null,
        )
      ) {
        throw new Error("the security descriptor was not accepted");
      }
      const descriptorPtr = descriptor[0] ?? 0n;
      try {
        const present = new Int32Array(1);
        const dacl = new BigUint64Array(1);
        const defaulted = new Int32Array(1);
        if (
          !advapi32.symbols.GetSecurityDescriptorDacl(
            descriptorPtr,
            ptr(present),
            ptr(dacl),
            ptr(defaulted),
          ) ||
          !present[0] ||
          !dacl[0]
        ) {
          throw new Error("the security descriptor has no DACL");
        }
        const handle = kernel32.symbols.CreateFileW(
          ptr(wide(path)),
          WRITE_DAC | READ_CONTROL,
          SHARE_READ_WRITE,
          null,
          OPEN_EXISTING,
          0,
          null,
        );
        if (!handle || BigInt(handle) === INVALID_HANDLE) throw new Error("the pipe could not be opened");
        try {
          const status = advapi32.symbols.SetSecurityInfo(
            handle,
            SE_KERNEL_OBJECT,
            DACL_SECURITY_INFORMATION | PROTECTED_DACL_SECURITY_INFORMATION,
            null,
            null,
            dacl[0] ?? 0n,
            null,
          );
          if (status !== 0) throw new Error(`SetSecurityInfo returned ${status}`);
        } finally {
          kernel32.symbols.CloseHandle(handle);
        }
      } finally {
        kernel32.symbols.LocalFree(descriptorPtr);
      }
    },
  };
}
