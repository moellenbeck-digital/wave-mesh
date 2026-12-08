// Prints what a wireguard-go UAPI socket answers to `get=1` -- the device as
// WireGuard holds it, not as the client believes it set it.
import { uapiExchange } from "../../apps/client/src/wgctl.ts";

const [socket] = process.argv.slice(2);
if (!socket) throw new Error("usage: wgget.ts <uapi socket>");
process.stdout.write(await uapiExchange(socket, "get=1\n\n"));
