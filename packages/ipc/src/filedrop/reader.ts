import type { Socket } from "node:net";

/**
 * Reads a socket as lines first and bytes after, with backpressure: while more
 * than `highWater` is waiting to be read the socket is paused, so a receiver
 * that writes to a slow disk does not buffer a multi-gigabyte file in memory.
 */
export class SocketReader {
  private chunks: Buffer[] = [];
  private buffered = 0;
  private ended = false;
  private failure?: Error;
  private wake?: () => void;

  constructor(
    private readonly socket: Socket,
    private readonly highWater = 1 << 20,
  ) {
    socket.on("data", (chunk: Buffer) => {
      this.chunks.push(chunk);
      this.buffered += chunk.length;
      if (this.buffered >= this.highWater) socket.pause();
      this.signal();
    });
    const end = () => {
      this.ended = true;
      this.signal();
    };
    socket.on("end", end);
    socket.on("close", end);
    socket.on("error", (error) => {
      this.failure = error;
      end();
    });
  }

  private signal(): void {
    const wake = this.wake;
    this.wake = undefined;
    wake?.();
  }

  /** Waits for more data; false when there will be none. */
  private async more(): Promise<boolean> {
    if (this.failure) throw this.failure;
    if (this.ended) return false;
    await new Promise<void>((resolve) => {
      this.wake = resolve;
    });
    if (this.failure) throw this.failure;
    return this.buffered > 0 || !this.ended;
  }

  private consumed(): void {
    if (this.buffered < this.highWater / 2) this.socket.resume();
  }

  /** The next line without its newline; throws when the peer sends more than `max` without one. */
  async line(max: number): Promise<string> {
    for (;;) {
      const all = this.chunks.length > 1 ? Buffer.concat(this.chunks) : (this.chunks[0] ?? Buffer.alloc(0));
      this.chunks = all.length ? [all] : [];
      const newline = all.indexOf(0x0a);
      if (newline >= 0) {
        const text = all.subarray(0, newline).toString("utf8");
        const rest = all.subarray(newline + 1);
        this.chunks = rest.length ? [rest] : [];
        this.buffered = rest.length;
        this.consumed();
        return text;
      }
      if (all.length > max) throw new Error("line too long");
      if (!(await this.more())) throw new Error("connection closed");
    }
  }

  /** Between 1 and `max` bytes; null at the end of the stream. */
  async take(max: number): Promise<Buffer | null> {
    while (this.buffered === 0) {
      if (!(await this.more())) return null;
    }
    const first = this.chunks[0] as Buffer;
    let out: Buffer;
    if (first.length <= max) {
      out = first;
      this.chunks.shift();
    } else {
      out = first.subarray(0, max);
      this.chunks[0] = first.subarray(max);
    }
    this.buffered -= out.length;
    this.consumed();
    return out;
  }

  /** Exactly `n` bytes, or an error if the stream ends first. */
  async exact(n: number): Promise<Buffer> {
    const parts: Buffer[] = [];
    let have = 0;
    while (have < n) {
      const part = await this.take(n - have);
      if (!part) throw new Error("connection closed");
      parts.push(part);
      have += part.length;
    }
    return Buffer.concat(parts);
  }
}

/** Writes and resolves when the bytes have left this process, so a caller cannot outrun the network. */
export function writeAll(socket: Socket, data: Buffer | string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (socket.destroyed) {
      reject(new Error("connection closed"));
      return;
    }
    socket.write(data, (error) => (error ? reject(error) : resolve()));
  });
}
