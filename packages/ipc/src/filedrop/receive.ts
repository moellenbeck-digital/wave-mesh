import { createHash, timingSafeEqual } from "node:crypto";
import { mkdir, statfs } from "node:fs/promises";
import { createServer, type Server, type Socket } from "node:net";
import { type Claim, claimFile, dropClaim, finishClaim } from "./files.ts";
import { SocketReader, writeAll } from "./reader.ts";
import {
  DIGEST_BYTES,
  encodeLine,
  FILEDROP_ANSWER_TIMEOUT_MS,
  FILEDROP_PORT,
  MAX_LINE_BYTES,
  Offer,
  type RejectReason,
} from "./wire.ts";

/** Who is on the other end, as the receiver's own netmap names them. */
export interface KnownPeer {
  hostname: string;
  /** The member the peer's device belongs to; absent from an older server or for a tagged device. */
  userId?: string;
}

/** The netmap's view of one connection: which peer, and who this device itself belongs to. */
export interface ReceiveContext {
  peer: KnownPeer;
  self: { userId?: string };
}

/**
 * Whether the other device belongs to the same person: both entries of the
 * receiver's own netmap carry a user id and it is the same. Anything the
 * sender says about itself is never an input here. A missing id -- an older
 * control server, an older peer, a tagged device -- is "not the same", which
 * means the person is asked.
 */
export function isSameUser(self: { userId?: string }, peer: { userId?: string }): boolean {
  return !!self.userId && !!peer.userId && self.userId === peer.userId;
}

export interface IncomingOffer {
  name: string;
  size: number;
  from: KnownPeer;
}

export type ReceiveEvent =
  | { type: "received"; name: string; path: string; size: number; from: KnownPeer; auto: boolean }
  | { type: "declined"; name: string; from: KnownPeer; reason: "declined" | "timeout" }
  | { type: "failed"; name: string; from: KnownPeer; reason: string };

export interface ReceiverOptions {
  /** TCP port; the default is {@link FILEDROP_PORT}. Tests pass 0. */
  port?: number;
  /**
   * Which peer a connection came from: the address it arrived at (which wave
   * it is) and the address it came from. The tunnel decides who may use a
   * source address -- WireGuard drops a packet from an address its peer does
   * not own -- so this is where "who is it" comes from. Null for anything that
   * is not exactly one peer's own address.
   */
  lookup(localAddress: string, remoteAddress: string): ReceiveContext | null;
  /** The folder files go to, asked per file: it can move while this runs. */
  directory(): Promise<string>;
  /**
   * Asks the person. Aborted when the question no longer matters: the time ran
   * out or the sender hung up -- the notification should go away with it.
   */
  ask(offer: IncomingOffer, signal: AbortSignal): Promise<boolean>;
  onEvent?(event: ReceiveEvent): void;
  /** Defaults to {@link FILEDROP_ANSWER_TIMEOUT_MS}. */
  answerTimeoutMs?: number;
  /** Open offers and running transfers at once; more are turned away as busy. */
  maxConcurrent?: number;
  log?(message: string): void;
}

/** A connection that sends nothing for this long is dead; longer than the question can take. */
const IDLE_MS = 3 * 60_000;
/** An offer must arrive this soon after the connection opens. */
const OFFER_WAIT_MS = 10_000;
const CHUNK = 1 << 20;

/**
 * The listening side of filedrop. One server per wave address -- never
 * `0.0.0.0`, so the LAN and the internet interface do not answer.
 */
export class FiledropReceiver {
  private readonly servers = new Map<string, Server>();
  private readonly sockets = new Set<Socket>();
  private active = 0;

  constructor(private readonly options: ReceiverOptions) {}

  /** Brings the listeners in line with the wave addresses of the tunnels that are up. */
  async reconcile(addresses: string[]): Promise<void> {
    const wanted = new Set(addresses);
    for (const [address, server] of this.servers) {
      if (wanted.has(address)) continue;
      this.servers.delete(address);
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    for (const address of wanted) {
      if (this.servers.has(address)) continue;
      const server = createServer((socket) => void this.handle(socket));
      try {
        await new Promise<void>((resolve, reject) => {
          server.once("error", reject);
          server.listen({ host: address, port: this.options.port ?? FILEDROP_PORT }, () => resolve());
        });
      } catch (error) {
        this.options.log?.(
          `filedrop: could not listen on ${address}: ${error instanceof Error ? error.message : error}`,
        );
        continue;
      }
      server.on("error", () => {});
      this.servers.set(address, server);
    }
  }

  /** The port a listener actually holds, for tests that asked for 0. */
  boundPort(address: string): number | null {
    const bound = this.servers.get(address)?.address();
    return bound && typeof bound === "object" ? bound.port : null;
  }

  async close(): Promise<void> {
    await this.reconcile([]);
    for (const socket of this.sockets) socket.destroy();
  }

  private async handle(socket: Socket): Promise<void> {
    this.sockets.add(socket);
    socket.on("close", () => this.sockets.delete(socket));
    socket.setNoDelay(true);
    socket.setTimeout(IDLE_MS, () => socket.destroy(new Error("idle")));
    const reader = new SocketReader(socket);
    const abort = new AbortController();
    socket.on("close", () => abort.abort());

    const context = this.options.lookup(socket.localAddress ?? "", socket.remoteAddress ?? "");
    let claim: Claim | undefined;
    let offer: Offer | undefined;
    let counted = false;
    const reject = async (reason: RejectReason | string) => {
      await writeAll(socket, encodeLine({ type: "reject", reason })).catch(() => {});
      socket.end();
      // The sender may still be writing its offer; closing at once could reset
      // the connection under the answer it has not read yet.
      setTimeout(() => socket.destroy(), 5000).unref();
    };

    try {
      if (!context) {
        // Not a peer of this wave, or an address two peers share: nobody to
        // name, so nobody to ask the person about.
        await reject("unknown-peer");
        return;
      }
      const from = context.peer;
      if (this.active >= (this.options.maxConcurrent ?? 4)) {
        await reject("busy");
        return;
      }
      this.active++;
      counted = true;

      const first = await withTimeout(reader.line(MAX_LINE_BYTES), OFFER_WAIT_MS, "no offer");
      const parsed = Offer.safeParse(JSON.parse(first));
      if (!parsed.success) {
        socket.destroy();
        return;
      }
      offer = parsed.data;
      const incoming: IncomingOffer = { name: offer.name, size: offer.size, from };

      const directory = await this.options.directory();
      if (await lacksSpace(directory, offer.size)) {
        this.options.onEvent?.({ type: "failed", name: offer.name, from, reason: "no-space" });
        await reject("no-space");
        return;
      }

      const auto = isSameUser(context.self, from);
      if (!auto) {
        const answer = await this.question(incoming, abort);
        if (answer !== "yes") {
          this.options.onEvent?.({ type: "declined", name: offer.name, from, reason: answer });
          await reject(answer);
          return;
        }
      }

      claim = await claimFile(directory, offer.name);
      await writeAll(socket, encodeLine({ type: "accept" }));

      const hash = createHash("sha256");
      let remaining = offer.size;
      while (remaining > 0) {
        const chunk = await reader.take(Math.min(remaining, CHUNK));
        if (!chunk) throw new Error("connection closed before the end of the file");
        hash.update(chunk);
        await claim.handle.write(chunk);
        remaining -= chunk.length;
      }
      const digest = await reader.exact(DIGEST_BYTES);
      if (!timingSafeEqual(digest, hash.digest())) {
        await writeAll(socket, encodeLine({ type: "error", reason: "digest" })).catch(() => {});
        throw new Error("the file arrived damaged");
      }
      await claim.handle.sync();
      const path = claim.path;
      await finishClaim(claim);
      claim = undefined;
      await writeAll(socket, encodeLine({ type: "done" }));
      socket.end();
      this.options.onEvent?.({ type: "received", name: offer.name, path, size: offer.size, from, auto });
    } catch (error) {
      if (claim) await dropClaim(claim).catch(() => {});
      const reason = error instanceof Error ? error.message : String(error);
      if (offer && context)
        this.options.onEvent?.({ type: "failed", name: offer.name, from: context.peer, reason });
      this.options.log?.(`filedrop: receiving ${offer?.name ?? "a file"} failed: ${reason}`);
      socket.destroy();
    } finally {
      if (counted) this.active--;
    }
  }

  /** The person's answer, or "timeout" -- which the sender sees as a refusal. */
  private async question(
    offer: IncomingOffer,
    hungUp: AbortController,
  ): Promise<"yes" | "declined" | "timeout"> {
    const asking = new AbortController();
    hungUp.signal.addEventListener("abort", () => asking.abort());
    const limit = this.options.answerTimeoutMs ?? FILEDROP_ANSWER_TIMEOUT_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), limit);
    });
    try {
      const answer = await Promise.race([
        this.options
          .ask(offer, asking.signal)
          .then((yes) => (yes ? ("yes" as const) : ("declined" as const))),
        timeout,
      ]);
      return hungUp.signal.aborted && answer !== "yes" ? "declined" : answer;
    } catch {
      // A prompt that could not be shown is not a yes.
      return "declined";
    } finally {
      clearTimeout(timer);
      asking.abort();
    }
  }
}

async function lacksSpace(directory: string, size: number): Promise<boolean> {
  try {
    await mkdir(directory, { recursive: true });
    const stats = await statfs(directory);
    return size > stats.bavail * stats.bsize;
  } catch {
    // Not knowing is not a reason to refuse; a full disk fails the write.
    return false;
  }
}

function withTimeout<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(what)), ms);
  });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}
