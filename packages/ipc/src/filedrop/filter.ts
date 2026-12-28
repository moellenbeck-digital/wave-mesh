import { BlockList, isIP } from "node:net";
import { FILEDROP_PORT } from "./wire.ts";

/** The part of a netmap filter rule this reads; `@wave/proto` has the full one. */
export interface RuleLike {
  src: string[];
  dst: string[];
  ports: Array<{ proto: "tcp" | "udp" | "any"; from: number; to: number }>;
}

const canonical = (ip: string): string => (ip.startsWith("::ffff:") && ip.includes(".") ? ip.slice(7) : ip);

/** Whether `address` lies in one of the CIDRs. Anything that is no address is in none. */
export function inCidrs(address: string, cidrs: string[]): boolean {
  const ip = canonical(address);
  const family = isIP(ip);
  if (family === 0) return false;
  const list = new BlockList();
  for (const cidr of cidrs) {
    const [base = "", bits] = cidr.split("/");
    const baseFamily = isIP(base);
    if (baseFamily === 0) continue;
    const kind = baseFamily === 6 ? "ipv6" : "ipv4";
    if (bits === undefined) list.addAddress(base, kind);
    else list.addSubnet(base, Number(bits), kind);
  }
  return list.check(ip, family === 6 ? "ipv6" : "ipv4");
}

/**
 * Who may reach this device's filedrop port: whoever the wave's policy already
 * lets reach this device, on any port -- and nobody else.
 *
 * The ACL says which devices see each other and which ports they may open. A
 * file transfer is neither a new permission nor a port an administrator should
 * have to list: if the sender may reach this device at all, the one TCP port
 * filedrop uses is let through for that rule's sources, added to the rule the
 * way a reply to our own connection is. A rule that does not reach this device
 * is left alone, and without a policy (`null`) there is nothing to add -- the
 * filter then lets everything in already.
 *
 * Pure; the engine applies the result in place of the netmap's own filter.
 */
export function withFiledropRules<T extends RuleLike>(
  rules: T[] | null | undefined,
  own: { ipv4?: string; ipv6?: string },
): T[] | null {
  if (!rules) return null;
  const addresses = [own.ipv4, own.ipv6].filter((address): address is string => !!address);
  return rules.map((rule) => {
    if (!addresses.some((address) => inCidrs(address, rule.dst))) return rule;
    const open = rule.ports.some(
      (range) => range.proto !== "udp" && range.from <= FILEDROP_PORT && range.to >= FILEDROP_PORT,
    );
    return open
      ? rule
      : {
          ...rule,
          ports: [...rule.ports, { proto: "tcp" as const, from: FILEDROP_PORT, to: FILEDROP_PORT }],
        };
  });
}
