import { generateKeyPair } from "@wave/crypto";
import { open, seal, sharedKey } from "@wave/disco";
import {
  ClientHandshake,
  decodeFrame,
  encodeFrame,
  KEY_LENGTH,
  MAX_PAYLOAD,
  type RelayHandshake,
} from "@wave/magicsock";

/**
 * Forwards packets between nodes that cannot reach each other directly.
 *
 * The relay learns nothing: it sees two public keys and an opaque payload. It
 * does not know which wave a node belongs to and cannot decrypt anything, so
 * the only trust placed in it is availability.
 */

interface Session {
  /**
   * Distinguishes two sockets holding the same disco key. A node that changes
   * network reconnects before the old socket has finished closing, so for a
   * moment both exist -- and `close` must then not take the live one down.
   */
  id: number;
  discoKey?: string;
  /** Random token the client has to decrypt to prove it holds the key. */
  expected?: string;
  claimed?: string;
  authenticated: boolean;
  /** The socket's own address; a proxy's, when there is one in front. */
  address?: string;
  /** Text messages so far; a handshake is two. */
  handshakes: number;
  deadline?: ReturnType<typeof setTimeout>;
  /** Token buckets for data frames, refilled by the clock (see RelayLimits). */
  frames: number;
  bytes: number;
  refilledAt: number;
}

/**
 * What one client may cost the relay.
 *
 * The relay is open by design: it knows no waves and no users, and anybody
 * who holds a disco key may connect. That is only tenable while a single
 * client cannot use it up, so everything a socket can hold or cause has a
 * ceiling. None of this changes the protocol; a client that behaves never
 * meets any of it. Zero switches a limit off.
 */
export interface RelayLimits {
  /**
   * How long a socket may take to prove its key (`WAVE_RELAY_HANDSHAKE_MS`).
   * A client answers the challenge in one round trip; ten seconds covers a
   * phone on a bad link and stops sockets that connect and say nothing.
   */
  handshakeMs: number;
  /**
   * Sockets that have not proven a key yet (`WAVE_RELAY_MAX_PENDING`). These
   * are free to open, so they get their own, smaller pool: a flood of them
   * must not use up the room of clients that did authenticate.
   */
  maxPending: number;
  /** Sockets in all (`WAVE_RELAY_MAX_CONNECTIONS`): one per device per wave. */
  maxConnections: number;
  /**
   * Sockets from one address (`WAVE_RELAY_MAX_PER_ADDRESS`), **off unless
   * set**. The address is the socket's, and nothing else: behind an ingress
   * that is the proxy, every client shares it, and a limit would close the
   * relay for everybody at once -- while a forwarded-for header is whatever
   * the client typed. Only for a relay that is reached directly; even there
   * an office or a carrier NAT is one address, so leave room.
   */
  maxPerAddress: number;
  /**
   * Data frames and bytes one socket may send per second
   * (`WAVE_RELAY_FRAMES_PER_SECOND`, `WAVE_RELAY_BYTES_PER_SECOND`), with a
   * burst of two seconds' worth. What is over is dropped, like a full queue
   * on any router -- WireGuard and what runs inside it take that as
   * congestion. 16 MiB/s is some 130 Mbit/s for one device through what is
   * meant to be a fallback path; 20,000 frames is that in small packets.
   */
  framesPerSecond: number;
  bytesPerSecond: number;
}

export const DEFAULT_RELAY_LIMITS: RelayLimits = {
  handshakeMs: 10_000,
  maxPending: 256,
  maxConnections: 4096,
  maxPerAddress: 0,
  framesPerSecond: 20_000,
  bytesPerSecond: 16 * 1024 * 1024,
};

/**
 * Text messages one socket may send. A handshake is two, a reconnect is a new
 * socket; each `hello` costs the relay an X25519 exchange, which is why they
 * are not free to repeat.
 */
const MAX_HANDSHAKE_MESSAGES = 8;

/** The limits from the environment; anything unset or unreadable is the default. */
export function relayLimitsFromEnv(env: Record<string, string | undefined> = process.env): RelayLimits {
  const read = (name: string, fallback: number): number => {
    const raw = env[name]?.trim();
    if (!raw) return fallback;
    const value = Number(raw);
    return Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback;
  };
  const defaults = DEFAULT_RELAY_LIMITS;
  return {
    handshakeMs: read("WAVE_RELAY_HANDSHAKE_MS", defaults.handshakeMs),
    maxPending: read("WAVE_RELAY_MAX_PENDING", defaults.maxPending),
    maxConnections: read("WAVE_RELAY_MAX_CONNECTIONS", defaults.maxConnections),
    maxPerAddress: read("WAVE_RELAY_MAX_PER_ADDRESS", defaults.maxPerAddress),
    framesPerSecond: read("WAVE_RELAY_FRAMES_PER_SECOND", defaults.framesPerSecond),
    bytesPerSecond: read("WAVE_RELAY_BYTES_PER_SECOND", defaults.bytesPerSecond),
  };
}

export interface RelayServerOptions {
  port: number;
  hostname?: string;
  log?: (message: string) => void;
  /** Ed25519/X25519 pair identifying this relay; generated when omitted. */
  keyPair?: { publicKey: string; privateKey: string };
  /** Anything left out is the default; see RelayLimits. */
  limits?: Partial<RelayLimits>;
}

export interface RelayServer {
  port: number;
  publicKey: string;
  connections: () => number;
  forwarded: () => number;
  /** Open sockets, authenticated or not. */
  sockets: () => number;
  /** Frames dropped for being over a socket's rate. */
  throttled: () => number;
  stop: () => void;
}

export async function startRelayServer(options: RelayServerOptions): Promise<RelayServer> {
  const keys = options.keyPair ?? generateKeyPair("x25519");
  const log = options.log ?? (() => {});
  const clients = new Map<string, { id: number; send: (frame: Uint8Array) => void }>();
  const limits: RelayLimits = { ...DEFAULT_RELAY_LIMITS, ...options.limits };
  let forwarded = 0;
  let throttled = 0;
  let nextSessionId = 1;
  let sockets = 0;
  let pending = 0;
  const perAddress = new Map<string, number>();

  /**
   * Whether this socket may send one more frame of this size. Two buckets
   * that fill with time and hold two seconds' worth: a burst passes, a
   * sustained flood is cut to the rate.
   */
  const withinRate = (session: Session, size: number): boolean => {
    const now = Date.now();
    const elapsed = Math.max(0, now - session.refilledAt) / 1000;
    session.refilledAt = now;
    const metered = { frames: limits.framesPerSecond > 0, bytes: limits.bytesPerSecond > 0 };
    session.frames = Math.min(limits.framesPerSecond * 2, session.frames + elapsed * limits.framesPerSecond);
    session.bytes = Math.min(limits.bytesPerSecond * 2, session.bytes + elapsed * limits.bytesPerSecond);
    if (metered.frames && session.frames < 1) return false;
    if (metered.bytes && session.bytes < size) return false;
    if (metered.bytes) session.bytes -= size;
    if (limits.framesPerSecond > 0) session.frames -= 1;
    return true;
  };

  const busy = (why: string) => new Response(why, { status: 503, headers: { "Retry-After": "5" } });

  const send = (ws: { send: (data: string) => void }, message: RelayHandshake) =>
    ws.send(JSON.stringify(message));

  const server = Bun.serve<Session>({
    port: options.port,
    hostname: options.hostname ?? "0.0.0.0",
    fetch(request, server) {
      const url = new URL(request.url);
      if (url.pathname === "/healthz") {
        return Response.json({ ok: true, publicKey: keys.publicKey, connections: clients.size, forwarded });
      }
      if (url.pathname !== "/relay") return new Response("not found", { status: 404 });
      // Refused before the upgrade: a socket that is never opened costs
      // nothing, and a client reads a failed connect as "try again later".
      if (limits.maxConnections > 0 && sockets >= limits.maxConnections) return busy("relay is full");
      if (limits.maxPending > 0 && pending >= limits.maxPending) return busy("too many handshakes");
      const address = server.requestIP(request)?.address;
      if (limits.maxPerAddress > 0 && address && (perAddress.get(address) ?? 0) >= limits.maxPerAddress) {
        return busy("too many connections from this address");
      }
      const data: Session = {
        id: nextSessionId++,
        authenticated: false,
        address,
        handshakes: 0,
        frames: limits.framesPerSecond * 2,
        bytes: limits.bytesPerSecond * 2,
        refilledAt: Date.now(),
      };
      if (server.upgrade(request, { data })) return;
      return new Response("expected a websocket upgrade", { status: 426 });
    },
    websocket: {
      maxPayloadLength: KEY_LENGTH + MAX_PAYLOAD,

      open(ws) {
        sockets++;
        pending++;
        if (ws.data.address) perAddress.set(ws.data.address, (perAddress.get(ws.data.address) ?? 0) + 1);
        if (limits.handshakeMs > 0) {
          ws.data.deadline = setTimeout(() => {
            if (!ws.data.authenticated) ws.close(1008, "handshake timed out");
          }, limits.handshakeMs);
        }
      },

      message(ws, raw) {
        if (typeof raw === "string") {
          if (++ws.data.handshakes > MAX_HANDSHAKE_MESSAGES)
            return ws.close(1008, "too many handshake messages");
          // Reached before anything is proven about the sender: text that is
          // not JSON has to be an answer, not an exception -- an uncaught one
          // in this handler ends the process, and the STUN server with it.
          let json: unknown;
          try {
            json = JSON.parse(raw);
          } catch {
            return send(ws, { t: "error", message: "malformed handshake" });
          }
          const parsed = ClientHandshake.safeParse(json);
          if (!parsed.success) return send(ws, { t: "error", message: "malformed handshake" });

          if (parsed.data.t === "hello") {
            // Sealing the challenge to the claimed key means only its owner can
            // read it; nothing else here has to be trusted.
            const token = Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64");
            let boxed: { nonce: Uint8Array; ciphertext: Uint8Array };
            try {
              boxed = seal(sharedKey(keys.privateKey, parsed.data.discoKey), new TextEncoder().encode(token));
            } catch {
              return send(ws, { t: "error", message: "unusable disco key" });
            }
            ws.data.claimed = parsed.data.discoKey;
            ws.data.expected = token;
            return send(ws, {
              t: "challenge",
              relayKey: keys.publicKey,
              nonce: Buffer.from(boxed.nonce).toString("base64"),
              box: Buffer.from(boxed.ciphertext).toString("base64"),
            });
          }

          if (!ws.data.claimed || parsed.data.token !== ws.data.expected) {
            return send(ws, { t: "error", message: "challenge failed" });
          }
          ws.data.discoKey = ws.data.claimed;
          if (!ws.data.authenticated) pending--;
          ws.data.authenticated = true;
          clearTimeout(ws.data.deadline);
          // Displacing an earlier socket for the same key is the intended
          // outcome of a reconnect: the newest one is where the node is now.
          clients.set(ws.data.discoKey, { id: ws.data.id, send: (frame) => ws.send(frame) });
          log(`${ws.data.discoKey.slice(0, 8)} connected (${clients.size} client(s))`);
          return send(ws, { t: "ready" });
        }

        if (!ws.data.authenticated || !ws.data.discoKey) return;
        const frame = decodeFrame(raw instanceof Uint8Array ? raw : new Uint8Array(raw as ArrayBuffer));
        if (!frame) return;
        if (!withinRate(ws.data, frame.payload.length + KEY_LENGTH)) {
          throttled++;
          return;
        }

        const destination = clients.get(frame.discoKey);
        // Silently dropping an undeliverable frame is intended: the sender must
        // not be able to probe which keys are online.
        if (!destination) return;
        destination.send(encodeFrame(ws.data.discoKey, frame.payload));
        forwarded++;
      },

      close(ws) {
        sockets--;
        if (!ws.data.authenticated) pending--;
        clearTimeout(ws.data.deadline);
        if (ws.data.address) {
          const left = (perAddress.get(ws.data.address) ?? 1) - 1;
          if (left > 0) perAddress.set(ws.data.address, left);
          else perAddress.delete(ws.data.address);
        }
        if (!ws.data.discoKey) return;
        // Only if this socket is still the registered one. Deleting by key
        // alone meant a reconnect took itself down: the new socket registers
        // first, the old one closes second, and the entry it removed was the
        // live one. Nothing failed visibly -- the node stayed connected, the
        // relay simply dropped every frame addressed to it, which reads as a
        // peer that went quiet. Exactly the WLAN-to-LTE case D10 calls the
        // normal one.
        if (clients.get(ws.data.discoKey)?.id !== ws.data.id) return;
        clients.delete(ws.data.discoKey);
        log(`${ws.data.discoKey.slice(0, 8)} disconnected (${clients.size} client(s))`);
      },
    },
  });

  log(`relay listening on ws://${options.hostname ?? "0.0.0.0"}:${server.port}/relay`);
  return {
    port: server.port ?? options.port,
    publicKey: keys.publicKey,
    connections: () => clients.size,
    forwarded: () => forwarded,
    sockets: () => sockets,
    throttled: () => throttled,
    stop: () => server.stop(true),
  };
}

/** Helper for clients: decrypt the relay's challenge. */
export function solveChallenge(
  discoPrivateKey: string,
  challenge: { relayKey: string; nonce: string; box: string },
): string | null {
  const plaintext = open(
    sharedKey(discoPrivateKey, challenge.relayKey),
    Buffer.from(challenge.nonce, "base64"),
    Buffer.from(challenge.box, "base64"),
  );
  return plaintext ? new TextDecoder().decode(plaintext) : null;
}
