import { createBunWebSocket } from "hono/bun";

/**
 * The one WebSocket handler of this server.
 *
 * `Bun.serve` takes exactly one `websocket` option, so every socket route has
 * to share it -- which listeners a connection gets is decided when it is
 * upgraded, not by the handler. Two adapters would mean one of them is silently
 * never reached.
 */
const bun = createBunWebSocket();
export const upgradeWebSocket = bun.upgradeWebSocket;

/**
 * The largest frame a client may send. Bun's default is 16 MiB, and every
 * frame is parsed as JSON before anything is known about it; what a node or a
 * browser really sends is a list of endpoints at most, a few kilobytes. A
 * frame over the limit closes the socket. Netmaps go the other way and are
 * not bounded by this.
 */
export const MAX_FRAME_BYTES = 256 * 1024;

export const websocket = { ...bun.websocket, maxPayloadLength: MAX_FRAME_BYTES };
