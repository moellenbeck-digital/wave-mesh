import type { Socket } from "node:net";

/**
 * Who is on the other end of the control socket, as far as the daemon needs to
 * know: root (or an elevated Administrator) or somebody else.
 *
 * On macOS and Windows the socket is open to a dedicated group, so "may talk
 * to the daemon" no longer means "may do what root may". A few requests are
 * exactly that -- installing a binary the daemon then runs as root, or turning
 * the update channel -- and those ask this. Anything that cannot be told is
 * `null`, and the caller treats `null` as "no": a check that fails open is not
 * a check.
 *
 * Linux is not asked: its socket group has always been the way in, and nothing
 * there changed.
 */

/** `true` root/Administrator, `false` another account, `null` could not tell. */
export type CallerCheck = (socket: Socket) => Promise<boolean | null>;

/**
 * The check this platform gets, or null where the group alone decides (Linux).
 * Exported as a function of the platform so a test can ask about any of them.
 */
export function callerCheckFor(platform: NodeJS.Platform = process.platform): CallerCheck | null {
  if (platform === "darwin") return (socket) => unixCaller(socket, "darwin", defaultGetsockopt("darwin"));
  if (platform === "win32") return (socket) => windowsCaller(socket, defaultWindowsApi);
  return null;
}

/**
 * The descriptor behind a connected socket: the file descriptor on unix, the
 * pipe HANDLE on Windows (libuv's `uv_fileno` gives that back for both). Null
 * for anything that does not look like one, which ends in "could not tell".
 */
export function handleOf(socket: Socket): number | null {
  const handle = (socket as unknown as { _handle?: { fd?: unknown } })._handle;
  const fd = handle?.fd;
  return typeof fd === "number" && Number.isFinite(fd) && fd > 0 ? fd : null;
}

// ---- unix: the kernel tells us who connected -------------------------------

/** `getsockopt(fd, level, option, buffer)`: the return value, 0 on success. */
export type Getsockopt = (fd: number, level: number, option: number, buffer: Uint8Array) => number;

/**
 * What to ask the kernel on each system, and how big the answer is.
 *
 * macOS: LOCAL_PEERCRED (level SOL_LOCAL = 0, option 1) answers a `struct
 * xucred` of 76 bytes, version 0 first, then `cr_uid`. Linux: SO_PEERCRED
 * (SOL_SOCKET = 1, option 17) answers a `struct ucred`: pid, uid, gid. Either
 * way the uid is the second 32-bit word. The Linux one exists so the plumbing
 * can be tested where there is a Linux and no Mac; the daemon does not use it.
 */
const PEER = {
  darwin: { level: 0, option: 1, size: 76 },
  linux: { level: 1, option: 17, size: 12 },
} as const;

/** The uid out of what the kernel wrote; null when the answer is not one. */
export function uidFromPeerCred(platform: "darwin" | "linux", bytes: Uint8Array): number | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 8) return null;
  // xucred starts with its version, and the only one there is is 0.
  if (platform === "darwin" && view.getUint32(0, true) !== 0) return null;
  return view.getUint32(4, true);
}

/** The effective uid of the process that connected, or null. */
export function peerUid(socket: Socket, platform: "darwin" | "linux", getsockopt: Getsockopt): number | null {
  const fd = handleOf(socket);
  if (fd === null) return null;
  const { level, option, size } = PEER[platform];
  const buffer = new Uint8Array(size);
  try {
    if (getsockopt(fd, level, option, buffer) !== 0) return null;
  } catch {
    return null;
  }
  return uidFromPeerCred(platform, buffer);
}

export async function unixCaller(
  socket: Socket,
  platform: "darwin" | "linux",
  getsockopt: Getsockopt | Promise<Getsockopt>,
): Promise<boolean | null> {
  let ask: Getsockopt;
  try {
    ask = await getsockopt;
  } catch {
    return null;
  }
  const uid = peerUid(socket, platform, ask);
  return uid === null ? null : uid === 0;
}

/** libc's `getsockopt`, loaded on first use: bun:ffi is not something to open at import. */
export function defaultGetsockopt(platform: "darwin" | "linux"): Promise<Getsockopt> {
  return (async () => {
    const { dlopen, FFIType, ptr } = await import("bun:ffi");
    const library = dlopen(platform === "darwin" ? "libSystem.B.dylib" : "libc.so.6", {
      getsockopt: {
        args: [FFIType.i32, FFIType.i32, FFIType.i32, FFIType.ptr, FFIType.ptr],
        returns: FFIType.i32,
      },
    });
    return (fd, level, option, buffer) => {
      const length = new Uint32Array([buffer.byteLength]);
      return Number(library.symbols.getsockopt(fd, level, option, ptr(buffer), ptr(length)));
    };
  })();
}

// ---- Windows: the pipe's client is a process, and a process has a token ----

/** The two questions the check puts to Windows; faked in tests. */
export interface WindowsApi {
  /** The process id at the other end of a pipe server handle, or null. */
  clientProcessId(handle: number): Promise<number | null>;
  /**
   * Whether that process runs with an elevated token (`TokenElevation`).
   * An Administrator who did not choose "Run as administrator" has a token
   * with the group switched off, and is not elevated -- which is the point.
   */
  isElevated(pid: number): Promise<boolean | null>;
}

export async function windowsCaller(socket: Socket, api: WindowsApi): Promise<boolean | null> {
  const handle = handleOf(socket);
  if (handle === null) return null;
  try {
    const pid = await api.clientProcessId(handle);
    if (pid === null || pid <= 0) return null;
    return await api.isElevated(pid);
  } catch {
    return null;
  }
}

const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
const TOKEN_QUERY = 0x0008;
const TOKEN_ELEVATION = 20;

/** The real thing. Loads kernel32 and advapi32 on first use. */
export const defaultWindowsApi: WindowsApi = {
  async clientProcessId(handle) {
    const { kernel32 } = await windowsLibraries();
    const pid = new Uint32Array(1);
    const { ptr } = await import("bun:ffi");
    return kernel32.symbols.GetNamedPipeClientProcessId(BigInt(handle), ptr(pid)) ? (pid[0] ?? null) : null;
  },
  async isElevated(pid) {
    const { kernel32, advapi32 } = await windowsLibraries();
    const { ptr } = await import("bun:ffi");
    const proc = kernel32.symbols.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
    if (!proc) return null;
    try {
      const token = new BigUint64Array(1);
      if (!advapi32.symbols.OpenProcessToken(proc, TOKEN_QUERY, ptr(token))) return null;
      const handle = token[0] ?? 0n;
      try {
        const elevation = new Uint32Array(1);
        const returned = new Uint32Array(1);
        const ok = advapi32.symbols.GetTokenInformation(
          handle,
          TOKEN_ELEVATION,
          ptr(elevation),
          4,
          ptr(returned),
        );
        return ok ? elevation[0] === 1 : null;
      } finally {
        kernel32.symbols.CloseHandle(handle);
      }
    } finally {
      kernel32.symbols.CloseHandle(proc);
    }
  },
};

let libraries: Promise<{
  kernel32: ReturnType<typeof openKernel32>;
  advapi32: ReturnType<typeof openAdvapi32>;
}> | null = null;

type FfiModule = typeof import("bun:ffi");

function openKernel32(module: FfiModule) {
  const { dlopen, FFIType } = module;
  const { ptr: P, u32, i32 } = FFIType;
  return dlopen("kernel32.dll", {
    GetNamedPipeClientProcessId: { args: [P, P], returns: i32 },
    OpenProcess: { args: [u32, i32, u32], returns: P },
    CloseHandle: { args: [P], returns: i32 },
  });
}

function openAdvapi32(module: FfiModule) {
  const { dlopen, FFIType } = module;
  const { ptr: P, u32, i32 } = FFIType;
  return dlopen("advapi32.dll", {
    OpenProcessToken: { args: [P, u32, P], returns: i32 },
    GetTokenInformation: { args: [P, u32, P, u32, P], returns: i32 },
  });
}

function windowsLibraries() {
  libraries ??= import("bun:ffi").then((module) => ({
    kernel32: openKernel32(module),
    advapi32: openAdvapi32(module),
  }));
  return libraries;
}
