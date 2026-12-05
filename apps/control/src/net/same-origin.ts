import type { Context } from "hono";

/**
 * Whether a request came from this server's own pages. Browsers send
 * `Sec-Fetch-Site` and, on a POST or a websocket handshake, `Origin`; a
 * request with neither is not a browser carrying someone's cookies, and is
 * let through.
 *
 * `strictOrigin: false` judges by `Sec-Fetch-Site` alone. That is for
 * development, where the pages are served by Next.js on a port of its own and
 * the browser names that port as the origin.
 */
export function sameOrigin(c: Context, baseUrl: string, options: { strictOrigin?: boolean } = {}): boolean {
  const site = c.req.header("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return false;
  const origin = c.req.header("origin");
  if (origin === "null") return false;
  if (options.strictOrigin === false) return true;
  if (origin && origin !== new URL(baseUrl).origin) return false;
  return true;
}
