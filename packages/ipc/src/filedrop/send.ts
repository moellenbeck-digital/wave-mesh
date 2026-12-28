import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createConnection, type Socket } from "node:net";
import { basename } from "node:path";
import { SocketReader, writeAll } from "./reader.ts";
import {
  Answer,
  encodeLine,
  FILEDROP_ANSWER_GRACE_MS,
  FILEDROP_ANSWER_TIMEOUT_MS,
  FILEDROP_PORT,
  MAX_LINE_BYTES,
  Outcome,
} from "./wire.ts";

/**
 * Why a send did not arrive, in words a tray can map to its language.
 *
 * - `declined`: the person said no, or `timeout`: nobody answered in time --
 *   the receiver's word either way.
 * - `offline`: the control server says the target is not connected.
 * - `unreachable`: nothing answered. Either it is off the wave's network, or
 *   its policy does not let this device in.
 * - `no-receiver`: the device is there but nothing listens -- no tray running.
 * - `unknown-peer`, `busy`, `no-space`: the receiver's own refusals.
 */
export type SendFailure =
  | "declined"
  | "timeout"
  | "offline"
  | "unreachable"
  | "no-receiver"
  | "unknown-peer"
  | "busy"
  | "no-space"
  | "not-a-file"
  | "changed"
  | "failed";

export type SendResult = { ok: true; bytes: number } | { ok: false; reason: SendFailure; detail?: string };

export interface SendOptions {
  /** The target's wave address. */
  host: string;
  port?: number;
  path: string;
  /** What the receiver should call it; the file's own name by default. */
  name?: string;
  /**
   * What the control server last said about the target being connected. Not a
   * gate -- the netmap can be a little behind, and a device that just came back
   * should receive -- only the word for a failure: an attempt that finds nothing
   * on a target reported offline fails as `offline`, not as `unreachable`.
   */
  online?: boolean;
  connectTimeoutMs?: number;
  answerTimeoutMs?: number;
  onProgress?(sent: number, total: number): void;
}

const CHUNK = 1 << 20;
const REFUSALS: ReadonlySet<string> = new Set(["declined", "timeout", "unknown-peer", "busy", "no-space"]);

export async function sendFile(options: SendOptions): Promise<SendResult> {
  let size: number;
  try {
    const info = await stat(options.path);
    if (!info.isFile()) return { ok: false, reason: "not-a-file" };
    size = info.size;
  } catch (error) {
    return {
      ok: false,
      reason: "not-a-file",
      detail: error instanceof Error ? error.message : String(error),
    };
  }

  const connected = await connect(
    options.host,
    options.port ?? FILEDROP_PORT,
    options.connectTimeoutMs ?? (options.online === false ? 5_000 : 10_000),
  );
  if ("reason" in connected) {
    return {
      ok: false,
      reason: connectFailureWord(connected.detail, options.online),
      detail: connected.detail,
    };
  }
  const socket = connected.socket;
  const reader = new SocketReader(socket);
  const answerLimit = (options.answerTimeoutMs ?? FILEDROP_ANSWER_TIMEOUT_MS) + FILEDROP_ANSWER_GRACE_MS;

  try {
    await writeAll(
      socket,
      encodeLine({ type: "offer", v: 1, name: options.name ?? basename(options.path), size }),
    );
    const answer = Answer.safeParse(
      JSON.parse(await timed(reader.line(MAX_LINE_BYTES), answerLimit, "no answer")),
    );
    if (!answer.success) return { ok: false, reason: "failed", detail: "the receiver answered nonsense" };
    if (answer.data.type === "reject") {
      const reason = answer.data.reason;
      return { ok: false, reason: REFUSALS.has(reason) ? (reason as SendFailure) : "failed", detail: reason };
    }

    const hash = createHash("sha256");
    let sent = 0;
    if (size > 0) {
      for await (const chunk of createReadStream(options.path, {
        start: 0,
        end: size - 1,
        highWaterMark: CHUNK,
      })) {
        const bytes = chunk as Buffer;
        hash.update(bytes);
        await writeAll(socket, bytes);
        sent += bytes.length;
        options.onProgress?.(sent, size);
      }
    }
    // A file that shrank while it was read is not the file that was offered.
    if (sent !== size) {
      socket.destroy();
      return { ok: false, reason: "changed" };
    }
    await writeAll(socket, hash.digest());

    const outcome = Outcome.safeParse(
      JSON.parse(await timed(reader.line(MAX_LINE_BYTES), 5 * 60_000, "no confirmation")),
    );
    if (outcome.success && outcome.data.type === "done") return { ok: true, bytes: size };
    return {
      ok: false,
      reason: "failed",
      detail: outcome.success && outcome.data.type === "error" ? outcome.data.reason : "no confirmation",
    };
  } catch (error) {
    return { ok: false, reason: "failed", detail: error instanceof Error ? error.message : String(error) };
  } finally {
    socket.destroy();
  }
}

type Connected = { socket: Socket } | { reason: "failed"; detail?: string };

/**
 * What a failed connect means. "Connection refused" is the one answer that
 * proves the device is there -- something replied, and nothing listens: no
 * tray is running. Every other failure is silence or a network that says there
 * is no way: the device is off the wave's network (offline, when the control
 * server said so) or its policy does not let this one in.
 */
export function connectFailureWord(code: string | undefined, online?: boolean): SendFailure {
  if (code === "ECONNREFUSED") return "no-receiver";
  return online === false ? "offline" : "unreachable";
}

function connect(host: string, port: number, timeoutMs: number): Promise<Connected> {
  return new Promise((resolve) => {
    const socket = createConnection({ host, port });
    socket.setNoDelay(true);
    const timer = setTimeout(() => {
      socket.destroy();
      resolve({ reason: "failed", detail: "no answer" });
    }, timeoutMs);
    socket.once("connect", () => {
      clearTimeout(timer);
      socket.removeAllListeners("error");
      resolve({ socket });
    });
    socket.once("error", (error: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      socket.destroy();
      resolve({ reason: "failed", detail: error.code });
    });
  });
}

function timed<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(what)), ms);
  });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}
