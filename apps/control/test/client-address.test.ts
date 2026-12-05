import { describe, expect, test } from "bun:test";
import { forwardedClient } from "../src/net/peer.ts";

/**
 * Who a request is from when a reverse proxy stands in front. The throttles
 * count per source; with the proxy as everyone's source they are one counter
 * for the whole internet.
 */

const PROXIES = ["10.0.0.0/8"];

describe("the client behind a proxy", () => {
  test("without named proxies the socket is the client, whatever a header says", () => {
    expect(forwardedClient("203.0.113.7", "198.51.100.1", [])).toBe("203.0.113.7");
    expect(forwardedClient("10.0.0.5", "198.51.100.1", [])).toBe("10.0.0.5");
  });

  test("a stranger's header is something the stranger typed", () => {
    expect(forwardedClient("203.0.113.7", "198.51.100.1", PROXIES)).toBe("203.0.113.7");
  });

  test("a named proxy is believed about whom it forwards for", () => {
    expect(forwardedClient("10.0.0.5", "198.51.100.1", PROXIES)).toBe("198.51.100.1");
    expect(forwardedClient("::ffff:10.0.0.5", "198.51.100.1", PROXIES)).toBe("198.51.100.1");
  });

  test("read from the right: what the client put in front of the proxy's entry does not count", () => {
    expect(forwardedClient("10.0.0.5", "1.2.3.4, 198.51.100.1", PROXIES)).toBe("198.51.100.1");
    expect(forwardedClient("10.0.0.5", "1.2.3.4, 198.51.100.1, 10.0.0.9", PROXIES)).toBe("198.51.100.1");
  });

  test("a proxy that says nothing, or names only proxies, is the source itself", () => {
    expect(forwardedClient("10.0.0.5", undefined, PROXIES)).toBe("10.0.0.5");
    expect(forwardedClient("10.0.0.5", "10.0.0.9", PROXIES)).toBe("10.0.0.5");
  });

  test("no socket, no address", () => {
    expect(forwardedClient(undefined, "198.51.100.1", PROXIES)).toBeUndefined();
  });
});
