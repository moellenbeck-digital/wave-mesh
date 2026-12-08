import { looksLikeDiscoPlaintext, open, sharedKey } from "@wave/disco";
import { decodeFrame, encodeFrame, RelayHandshake } from "./relay-frame.ts";

export interface RelayClientOptions {
  /** e.g. wss://relay.example.com/relay */
  url: string;
  discoPublicKey: string;
  discoPrivateKey: string;
  onPacket: (senderDiscoKey: string, payload: Uint8Array) => void;
  log?: (message: string) => void;
  minBackoffMs?: number;
  maxBackoffMs?: number;
  /** How often the relay is asked to echo; one missing answer is a dead socket. */
  heartbeatMs?: number;
}

/**
 * What an echo carries. The relay stamps every frame with its authenticated
 * sender, so a frame from our own key can only be the echo -- the byte just has
 * to be there, a frame without payload does not decode.
 */
const ECHO = new Uint8Array([0]);

/**
 * An X25519 public key as the curve reads it, for comparing two of them.
 *
 * Not the base64 text: the same 32 bytes have more than one spelling, and the
 * curve ignores the top bit of the last byte -- a key with that bit flipped is
 * a different string and the same key.
 */
function curveKey(base64: string): string | null {
  const bytes = Buffer.from(base64, "base64");
  if (bytes.length !== 32) return null;
  bytes[31] = (bytes[31] ?? 0) & 0x7f;
  return bytes.toString("hex");
}

/**
 * Whether what the challenge opened to is something a relay would have sent:
 * a short line of printable ASCII (ours sends 32 characters of base64).
 *
 * The inside of a disco message starts with a type byte of 1, 2 or 3 and
 * carries raw addresses and txids, so it is never this -- which is the point,
 * see the challenge handling below.
 */
export function plausibleRelayToken(token: Uint8Array): boolean {
  if (token.length < 16 || token.length > 256) return false;
  return token.every((byte) => byte > 0x20 && byte < 0x7f) && !looksLikeDiscoPlaintext(token);
}

/**
 * Connection to a relay, used for peers no direct path reaches.
 *
 * Authentication is a challenge sealed to our disco key: only its owner can
 * read it back, which is enough for the relay to route by that key without
 * knowing anything about waves or users.
 */
export class RelayClient {
  private socket?: WebSocket;
  private closed = false;
  private ready = false;
  private backoff: number;
  private timer?: ReturnType<typeof setTimeout>;
  private heartbeat?: ReturnType<typeof setInterval>;
  private awaitingEcho = false;
  private peerKeys = new Set<string>();

  constructor(private readonly options: RelayClientOptions) {
    this.backoff = options.minBackoffMs ?? 500;
  }

  private get log() {
    return this.options.log ?? (() => {});
  }

  get connected(): boolean {
    return this.ready && this.socket?.readyState === WebSocket.OPEN;
  }

  /**
   * The disco keys of our peers; a relay claiming one of them as its own is
   * refused. MagicSock keeps this current, so nobody else has to.
   */
  setPeerKeys(discoKeys: string[]): void {
    this.peerKeys = new Set(discoKeys.map(curveKey).filter((key): key is string => key !== null));
  }

  connect(): void {
    if (this.closed) return;
    const socket = new WebSocket(this.options.url);
    socket.binaryType = "arraybuffer";
    this.socket = socket;
    this.ready = false;

    socket.addEventListener("open", () => {
      socket.send(JSON.stringify({ t: "hello", discoKey: this.options.discoPublicKey }));
    });

    socket.addEventListener("message", (event) => {
      if (typeof event.data !== "string") {
        const frame = decodeFrame(new Uint8Array(event.data as ArrayBuffer));
        if (!frame) return;
        // Any frame proves the relay still routes to this socket, not just the
        // echo: it only delivers to the session registered for our key.
        this.awaitingEcho = false;
        if (frame.discoKey === this.options.discoPublicKey) return;
        this.options.onPacket(frame.discoKey, frame.payload);
        return;
      }
      this.onHandshake(String(event.data));
    });

    socket.addEventListener("close", () => {
      this.stopHeartbeat();
      this.ready = false;
      if (this.closed) return;
      this.timer = setTimeout(() => this.connect(), this.backoff);
      this.backoff = Math.min(this.backoff * 2, this.options.maxBackoffMs ?? 30_000);
    });

    socket.addEventListener("error", () => {
      // Reconnecting is handled by the close event.
    });
  }

  private onHandshake(raw: string): void {
    // The relay is the least trusted party a node talks to. Text that is not
    // JSON, or a key that is not a key, must not be an exception in a message
    // listener: that ends the daemon.
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      return;
    }
    const parsed = RelayHandshake.safeParse(json);
    if (!parsed.success) return;
    const message = parsed.data;

    if (message.t === "challenge") {
      // Answering a challenge means decrypting what the relay sent and handing
      // back the plaintext, and the key for that is derived exactly as the one
      // that seals disco packets between peers. A relay that names a peer's
      // disco key as its own and sends a disco packet it captured would get
      // that packet's contents back as the "proof" -- addresses and txids of
      // a wave it is supposed to know nothing about. The wire format cannot
      // change under installed relays, so the client refuses both halves: a
      // relay key that is a peer's (or ours), and a plaintext that is not a
      // token.
      const relayKey = curveKey(message.relayKey);
      if (!relayKey || relayKey === curveKey(this.options.discoPublicKey) || this.peerKeys.has(relayKey)) {
        this.log("relay presented a peer's disco key as its own — refusing it");
        this.socket?.close();
        return;
      }
      let token: Uint8Array | null;
      try {
        token = open(
          sharedKey(this.options.discoPrivateKey, message.relayKey),
          Buffer.from(message.nonce, "base64"),
          Buffer.from(message.box, "base64"),
        );
      } catch {
        token = null;
      }
      if (!token) {
        this.log("relay challenge could not be opened");
        this.socket?.close();
        return;
      }
      if (!plausibleRelayToken(token)) {
        this.log("relay challenge does not hold a token — refusing it");
        this.socket?.close();
        return;
      }
      this.socket?.send(JSON.stringify({ t: "proof", token: new TextDecoder().decode(token) }));
      return;
    }
    if (message.t === "ready") {
      this.ready = true;
      this.backoff = this.options.minBackoffMs ?? 500;
      this.log(`relay ${this.options.url} ready`);
      this.startHeartbeat();
      return;
    }
    this.log(`relay refused the connection: ${message.message}`);
  }

  /**
   * A relay connection can die without either side saying so. After a laptop
   * sleeps through the relay's idle timeout, the relay has long closed its end
   * while ours still reads as open; no close event ever comes, `connected`
   * stays true, and every peer that only the relay reaches goes quiet --
   * measured on 28.09.2026 after half an hour of suspend, while the control
   * connection next to it had noticed within a minute. So the relay is asked
   * to echo a frame to our own key: it answers only if it still routes that
   * key to this very socket, which is exactly the property that matters.
   */
  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.awaitingEcho = false;
    this.heartbeat = setInterval(() => {
      if (this.awaitingEcho) {
        this.log(`relay ${this.options.url} stopped answering — reconnecting`);
        this.socket?.close();
        return;
      }
      this.awaitingEcho = true;
      this.socket?.send(encodeFrame(this.options.discoPublicKey, ECHO));
    }, this.options.heartbeatMs ?? 15_000);
  }

  private stopHeartbeat(): void {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = undefined;
  }

  /** Returns false when the relay is unavailable, so the caller can fall back. */
  send(toDiscoKey: string, payload: Uint8Array): boolean {
    if (!this.connected) return false;
    this.socket?.send(encodeFrame(toDiscoKey, payload));
    return true;
  }

  close(): void {
    this.closed = true;
    this.stopHeartbeat();
    if (this.timer) clearTimeout(this.timer);
    this.socket?.close();
  }
}
