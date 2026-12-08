import { buildAuthorizationHeader } from "@wave/crypto";
import { PLATFORM, VERSION } from "@wave/ipc";
import {
  type Candidate,
  type ClientMessage,
  type Netmap,
  ServerMessage,
  type UpdateChannel,
} from "@wave/proto";
import { isStaleNetmap, verifyNetmap } from "./api.ts";
import type { NodeState } from "./state.ts";

/** What a device says about itself first on every connection (D13). */
export interface Hello {
  version: string;
  platform: string;
  channel?: UpdateChannel;
  autoUpdate?: boolean;
}

/** An update offer, as the server sent it. */
export type UpdateOffer = Omit<Extract<ServerMessage, { type: "update" }>, "type">;

export interface ControlSocketOptions {
  state: NodeState;
  /**
   * Asked on every connect, so a changed setting goes out with the next one
   * -- or straight away through {@link ControlSocket.hello}. Without it the
   * device still says which build it is: an operator wants to know that
   * whether or not this process can update.
   */
  hello?: () => Hello;
  /** An update offer arrived; only the daemon acts on it. */
  onUpdate?: (offer: UpdateOffer) => void;
  /** The connection is up -- what a freshly updated build has to prove. */
  onConnected?: () => void;
  onNetmap: (netmap: Netmap) => void | Promise<void>;
  onDiscoHint: (nodeId: string, candidates: Candidate[]) => void;
  /**
   * When the netmap already in use was issued -- the one from enrolment. The
   * socket refuses anything older, and without this the first message on it
   * would be taken whatever its age.
   */
  issuedAt?: string;
  log?: (message: string) => void;
  /** Reconnect backoff bounds, exposed for tests. */
  minBackoffMs?: number;
  maxBackoffMs?: number;
  /** Heartbeat interval; a missing answer means the connection is gone. */
  heartbeatMs?: number;
}

/**
 * Long-lived connection to the control server. It carries netmap updates and,
 * more importantly, the signal to start punching: both peers must send at the
 * same moment, which is something only the server can coordinate.
 */
export class ControlSocket {
  private socket?: WebSocket;
  private lastEndpoints?: Candidate[];
  private lastFilter?: { enforced: boolean; reason?: string };
  private lastCapabilities?: { hybridHandshake: boolean };
  private heartbeat?: ReturnType<typeof setInterval>;
  private awaitingPong = false;
  private closed = false;
  private backoff: number;
  private timer?: ReturnType<typeof setTimeout>;
  /** `issuedAt` of the newest netmap handed on; kept across reconnects. */
  private newest?: string;
  /**
   * When the current connection opened, null while there is none. A new value
   * is a reconnect: the connector's operator reports its services again then,
   * and the readiness probe waits for it.
   */
  private openedAt: number | null = null;

  constructor(private readonly options: ControlSocketOptions) {
    this.backoff = options.minBackoffMs ?? 500;
    this.newest = options.issuedAt;
  }

  private get log() {
    return this.options.log ?? (() => {});
  }

  /** Whether the control connection stands, and since when. */
  get connection(): { connected: boolean; since: number | null } {
    return { connected: this.openedAt !== null, since: this.openedAt };
  }

  connect(): void {
    if (this.closed) return;
    const { state } = this.options;
    const url = new URL("/v1/control", state.controlUrl);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";

    const socket = new WebSocket(url, {
      headers: {
        authorization: buildAuthorizationHeader({
          machineKey: state.machineKey.publicKey,
          machinePrivateKey: state.machineKey.privateKey,
          method: "GET",
          path: "/v1/control",
        }),
      },
    } as never);
    this.socket = socket;

    socket.addEventListener("open", () => {
      this.backoff = this.options.minBackoffMs ?? 500;
      this.openedAt = Date.now();
      this.log("control connected");
      // First, so the server knows what it is talking to before anything else.
      this.hello();
      // Candidates are published before the socket is necessarily open, and
      // after a reconnect the server needs them again, so re-send what we have.
      if (this.lastEndpoints) this.send({ type: "endpoints", candidates: this.lastEndpoints });
      // The server keeps it per device, but a reconnect may be to a server
      // that restarted from a dump, or to one that just learned the field.
      if (this.lastFilter) this.send({ type: "filter", ...this.lastFilter });
      // What the tunnel can do (D17); the server pairs hybrid handshakes on it.
      if (this.lastCapabilities) this.send({ type: "capabilities", ...this.lastCapabilities });
      this.startHeartbeat();
      this.options.onConnected?.();
    });

    socket.addEventListener("message", (event) => void this.onMessage(String(event.data)));

    socket.addEventListener("close", (event) => {
      if (this.socket === socket) this.openedAt = null;
      this.stopHeartbeat();
      if (this.closed) return;
      this.log(`control disconnected (${event.code}) — retrying in ${this.backoff}ms`);
      this.timer = setTimeout(() => this.connect(), this.backoff);
      this.backoff = Math.min(this.backoff * 2, this.options.maxBackoffMs ?? 30_000);
    });

    socket.addEventListener("error", () => {
      // The close handler takes care of retrying; nothing to add here.
    });
  }

  /**
   * A control connection can die without either side noticing -- a NAT drops
   * the idle flow, or the server goes away mid-flight. Without a heartbeat the
   * client keeps a tunnel running against a netmap that silently stops being
   * updated, which is indistinguishable from everything being fine.
   */
  private startHeartbeat(): void {
    this.stopHeartbeat();
    const interval = this.options.heartbeatMs ?? 30_000;
    this.awaitingPong = false;
    this.heartbeat = setInterval(() => {
      if (this.awaitingPong) {
        this.log("control connection stopped answering — reconnecting");
        this.socket?.close();
        return;
      }
      this.awaitingPong = true;
      this.send({ type: "ping" });
    }, interval);
  }

  private stopHeartbeat(): void {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = undefined;
  }

  private async onMessage(raw: string): Promise<void> {
    // Not JSON is not a message; dropped, not thrown where nothing catches it.
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      return;
    }
    const parsed = ServerMessage.safeParse(json);
    if (!parsed.success) return;
    const message = parsed.data;

    if (message.type === "pong") {
      this.awaitingPong = false;
      return;
    }

    if (message.type === "netmap") {
      const pinned = this.options.state.netmapPublicKey;
      if (!pinned) return;

      let netmap: Netmap;
      try {
        netmap = verifyNetmap(message.netmap, pinned, this.options.state.nodeKey.publicKey);
      } catch (error) {
        // A netmap that does not verify is the one case worth shouting about.
        this.log(`rejected netmap: ${error instanceof Error ? error.message : String(error)}`);
        return;
      }
      if (isStaleNetmap(netmap, this.newest)) {
        this.log(`ignored a netmap issued ${netmap.issuedAt}, older than the one in use (${this.newest})`);
        return;
      }
      this.newest = netmap.issuedAt;
      try {
        await this.options.onNetmap(netmap);
      } catch (error) {
        this.log(`failed to apply netmap: ${error instanceof Error ? error.message : String(error)}`);
      }
      return;
    }
    if (message.type === "disco-hint") {
      this.options.onDiscoHint(message.nodeId, message.candidates);
      return;
    }
    if (message.type === "update") {
      const { type: _, ...offer } = message;
      this.options.onUpdate?.(offer);
      return;
    }
    if (message.type === "logout") {
      this.log(`control asked this node to re-authenticate: ${message.reason}`);
    }
  }

  /** Says who we are, again: after a setting changed, the server should know. */
  hello(): void {
    const hello = this.options.hello?.() ?? { version: VERSION, platform: PLATFORM };
    this.send({ type: "hello", ...hello });
  }

  send(message: ClientMessage): void {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }

  /** Says what this device's tunnel can do (D17); kept for a reconnect. */
  reportCapabilities(capabilities: { hybridHandshake: boolean }): void {
    this.lastCapabilities = capabilities;
    this.send({ type: "capabilities", ...capabilities });
  }

  /** Says whether this device enforces its wave's ports; kept for a reconnect. */
  reportFilter(report: { enforced: boolean; reason?: string }): void {
    this.lastFilter = report;
    this.send({ type: "filter", ...report });
  }

  publishEndpoints(candidates: Candidate[]): void {
    this.lastEndpoints = candidates;
    this.send({ type: "endpoints", candidates });
  }

  close(): void {
    this.closed = true;
    this.openedAt = null;
    this.stopHeartbeat();
    if (this.timer) clearTimeout(this.timer);
    this.socket?.close();
  }
}
