import type { Context } from "hono";
import { getConnInfo } from "hono/bun";
import { isWithin } from "./addressing.ts";

/**
 * The address the request came from, taken from the socket.
 *
 * Never from a forwarded-for header: that is attacker-controlled unless a
 * trusted proxy sets it. Returns undefined when there is no socket behind the
 * context, which is the case in tests that call the app directly.
 */
export function peerAddress(c: Context): string | undefined {
  try {
    return getConnInfo(c).remote.address;
  } catch {
    return undefined;
  }
}

/** An IPv4 address a dual-stack socket reports as `::ffff:a.b.c.d`, as itself. */
const plain = (address: string): string => address.replace(/^::ffff:/i, "");

/**
 * Who a request is from, when the socket may be a reverse proxy's.
 *
 * Behind an ingress or Caddy every request arrives from the proxy, and judged
 * by the socket alone every client is one "source": ten wrong passwords from
 * anywhere lock an account for everybody, and twenty sign-ups an hour close
 * the registration for the whole server. So a proxy the operator names
 * (`WAVE_TRUSTED_PROXIES`) is believed about who it forwards for -- and only
 * such a proxy: from anyone else `X-Forwarded-For` is something the client
 * typed.
 *
 * Read from the right. Each proxy appends the address it saw, so the last
 * entry that is not itself a trusted proxy is the nearest thing anyone
 * vouches for; everything to the left of it came from the client.
 */
export function forwardedClient(
  socket: string | undefined,
  forwardedFor: string | undefined,
  trusted: string[],
): string | undefined {
  if (!socket) return undefined;
  const peer = plain(socket);
  if (trusted.length === 0 || !isWithin(peer, trusted) || !forwardedFor) return peer;
  const hops = forwardedFor
    .split(",")
    .map((hop) => plain(hop.trim()))
    .filter(Boolean);
  for (let i = hops.length - 1; i >= 0; i--) {
    const hop = hops[i] as string;
    if (!isWithin(hop, trusted)) return hop;
  }
  return peer;
}

/**
 * The client's address as the app's middleware worked it out (app.ts), for
 * throttles and the session list. Without that middleware -- a route mounted
 * on its own in a test -- it is the socket's.
 */
export function clientAddress(c: Context): string | undefined {
  const known = c.get("clientAddress" as never) as string | undefined;
  return known ?? peerAddress(c);
}
