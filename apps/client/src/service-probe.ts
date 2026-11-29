import { lookup } from "node:dns/promises";
import { connect, isIP } from "node:net";
import { connect as tlsConnect } from "node:tls";
import { isForbiddenTarget, parseLocalUrl } from "./expose.ts";
import { localServiceTarget } from "./local-services.ts";

/** TCP/TLS establishment only: never sends an HTTP request or claims public reachability. */
export async function probeService(
  url: string,
  scope: "public" | "private",
  timeoutMs = 4000,
): Promise<{ state: "reachable" | "failed"; detail: string | null }> {
  const target = scope === "private" ? localServiceTarget(url) : parseLocalUrl(url);
  if (!target) return { state: "failed", detail: "invalid target" };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expires = Date.now() + timeoutMs;
  try {
    const addresses = await Promise.race([
      lookup(target.host, { all: true }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("target lookup timed out")), timeoutMs);
      }),
    ]);
    if (timer) clearTimeout(timer);
    const address = addresses[0]?.address;
    if (
      !address ||
      addresses.some(
        (item) =>
          isForbiddenTarget(item.address) ||
          (scope === "private" &&
            !localServiceTarget(
              `http://${isIP(item.address) === 6 ? `[${item.address}]` : item.address}:80`,
            )),
      )
    )
      return { state: "failed", detail: "target resolves to a refused address" };
    let result: { state: "reachable" | "failed"; detail: string | null } = {
      state: "failed",
      detail: "target did not answer in time",
    };
    for (const { address } of addresses) {
      if (Date.now() >= expires) break;
      result = await new Promise((resolve) => {
        const socket = target.secure
          ? tlsConnect({
              host: address,
              port: target.port,
              servername: isIP(target.host) ? undefined : target.host,
            })
          : connect({ host: address, port: target.port });
        const finish = (detail: string | null) => {
          clearTimeout(deadline);
          socket.destroy();
          resolve({ state: detail ? "failed" : "reachable", detail });
        };
        const deadline = setTimeout(
          () => finish("target did not answer in time"),
          Math.max(1, expires - Date.now()),
        );
        socket.once(target.secure ? "secureConnect" : "connect", () => finish(null));
        socket.once("error", (error) => finish(error.message));
      });
      if (result.state === "reachable") return result;
    }
    return result;
  } catch (error) {
    return { state: "failed", detail: error instanceof Error ? error.message : String(error) };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
