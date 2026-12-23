import { existsSync } from "node:fs";
import { createConnection, type Socket } from "node:net";
import { englishText, notice } from "./notice.ts";
import {
  DEFAULT_SOCKET_PATH,
  encodeMessage,
  LineReader,
  MAX_RESPONSE_LINE,
  type Request,
  Response,
  type Status,
} from "./protocol.ts";

/**
 * Talks to the privileged daemon; needs no privileges of its own.
 *
 * node:net rather than a Bun-specific client, so the same code reaches a unix
 * socket on Linux and macOS and a named pipe on Windows.
 */
/** Why the daemon could not be reached, so the caller can say something useful. */
export type ConnectFailure = "no-daemon" | "denied" | "unreachable";

/**
 * What a pending request gets when the daemon goes away before answering.
 * Exported because one caller expects exactly that: a successful `wave
 * update` ends the daemon before it can reply.
 */
export const DAEMON_CLOSED = "the daemon closed the connection";

/**
 * What a failed connect says about the daemon. Windows reports a pipe whose
 * ACL turns the account away as EPERM, not EACCES, and a pipe nobody serves
 * only here, as ENOENT: there is no file to look for beforehand.
 */
export function connectFailure(code: string | undefined): ConnectFailure {
  if (code === "EACCES" || code === "EPERM") return "denied";
  if (code === "ENOENT") return "no-daemon";
  return "unreachable";
}

export type ConnectResult = { ok: true; client: DaemonClient } | { ok: false; reason: ConnectFailure };

export class DaemonClient {
  private pending?: (response: Response) => void;
  private queue: Promise<unknown> = Promise.resolve();
  private disconnected?: Response;
  private stream?: DaemonClient;
  private openingWatch?: Promise<void>;
  private subscriber?: (status: Status) => void;
  private watcher?: (status: Status) => void;
  private readonly reader = new LineReader(MAX_RESPONSE_LINE);

  private constructor(
    private readonly socket: Socket,
    private readonly path: string,
  ) {}

  /**
   * Distinguishes "no daemon" from "not allowed to talk to it". Falling back
   * to doing the work here would otherwise hide a permission problem behind a
   * confusing error about whatever default the fallback happens to use.
   */
  static async open(path = DEFAULT_SOCKET_PATH): Promise<ConnectResult> {
    // A named pipe does not show up in the filesystem, so only check a path
    // that is supposed to be one.
    if (!path.startsWith("\\\\") && !existsSync(path)) return { ok: false, reason: "no-daemon" };

    return new Promise((resolve) => {
      const socket = createConnection(path);
      socket.setEncoding("utf8");
      const client = new DaemonClient(socket, path);
      const timer = setTimeout(() => {
        socket.destroy();
        resolve({ ok: false, reason: "unreachable" });
      }, 3000);

      socket.once("connect", () => {
        clearTimeout(timer);
        socket.on("data", (chunk: string) => client.onData(chunk));
        socket.on("close", () => client.fail(new Error(DAEMON_CLOSED)));
        resolve({ ok: true, client });
      });
      socket.once("error", (error: NodeJS.ErrnoException) => {
        clearTimeout(timer);
        client.fail(error);
        resolve({ ok: false, reason: connectFailure(error.code) });
      });
    });
  }

  /** Convenience for callers that only care whether they got a client. */
  static async connect(path = DEFAULT_SOCKET_PATH): Promise<DaemonClient | null> {
    const result = await DaemonClient.open(path);
    return result.ok ? result.client : null;
  }

  private onData(chunk: string): void {
    const lines = this.reader.push(chunk);
    // Whatever is on the other end, it is not a daemon of ours; retiring the
    // socket is what keeps it from growing this process (see LineReader).
    if (this.reader.overflowed) {
      this.fail(new Error("the daemon sent a line too long to be a response"));
      return;
    }
    for (const line of lines) {
      let value: unknown;
      try {
        value = JSON.parse(line);
      } catch {
        this.fail(new Error("invalid response from the daemon"));
        return;
      }
      const parsed = Response.safeParse(value);
      if (!parsed.success) continue;
      if (this.watcher) {
        if (parsed.data.type === "status") this.watcher(parsed.data.status);
        continue;
      }
      const pending = this.pending;
      this.pending = undefined;
      pending?.(parsed.data);
    }
  }

  private fail(error: Error): void {
    this.disconnect({ type: "error", message: error.message, notice: null });
  }

  private disconnect(response: Response): void {
    if (this.disconnected) return;
    this.disconnected = response;
    const pending = this.pending;
    this.pending = undefined;
    pending?.(response);
    this.watcher = undefined;
    this.stream?.close();
    this.socket.destroy();
  }

  request(request: Request, timeoutMs = 20_000): Promise<Response> {
    // The wire protocol has no request ids. Only one command may be in flight
    // on this connection; a second caller waits until its predecessor finishes.
    const response = this.queue.then(() => this.exchange(request, timeoutMs));
    this.queue = response;
    return response;
  }

  private exchange(request: Request, timeoutMs: number): Promise<Response> {
    if (this.disconnected) return Promise.resolve(this.disconnected);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        const said = notice("daemon-silent");
        // A late reply cannot be identified without ids. Retiring the socket
        // is the only way to keep it from answering a later command.
        this.disconnect({ type: "error", message: englishText(said), notice: said });
      }, timeoutMs);
      this.pending = (response) => {
        clearTimeout(timer);
        resolve(response);
      };
      this.socket.write(encodeMessage(request));
    });
  }

  /** Subscribes to status updates; they arrive until {@link close}. */
  async watch(onStatus: (status: Status) => void): Promise<void> {
    if (this.disconnected) return;
    this.subscriber = onStatus;
    if (this.stream) return;
    this.openingWatch ??= this.startWatching().finally(() => {
      this.openingWatch = undefined;
    });
    await this.openingWatch;
  }

  private async startWatching(): Promise<void> {
    // Pushes and command replies have the same shape. Keeping them on separate
    // sockets also works with already installed daemons, without a wire upgrade.
    const opened = await DaemonClient.open(this.path);
    if (!opened.ok) {
      this.fail(new Error(DAEMON_CLOSED));
      return;
    }
    if (this.disconnected) {
      opened.client.close();
      return;
    }
    this.stream = opened.client;
    this.stream.watcher = (status) => this.subscriber?.(status);
    this.stream.socket.once("close", () => this.fail(new Error(DAEMON_CLOSED)));
    this.stream.socket.write(encodeMessage({ command: "watch" }));
  }

  close(): void {
    this.fail(new Error(DAEMON_CLOSED));
  }
}
