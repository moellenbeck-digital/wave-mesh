import { z } from "zod";

/**
 * Filedrop (#230): a file from one device to another through the wave.
 *
 * One TCP connection per file, to this port on the target's wave address:
 *
 *   sender   -> {"type":"offer","v":1,"name":"a.pdf","size":123}\n
 *   receiver -> {"type":"accept"}\n   or   {"type":"reject","reason":"declined"}\n
 *   sender   -> <size bytes> <32 bytes: SHA-256 of them>
 *   receiver -> {"type":"done"}\n     or   {"type":"error","reason":"digest"}\n
 *
 * Lines are JSON, the body is raw -- a file of several gigabytes must not be
 * wrapped in anything. The digest is a trailer, not part of the offer, so the
 * sender can hash while it reads instead of reading everything twice.
 *
 * There is no port in the ACL for this and no permission of its own: the
 * receiving device lets the port through for exactly the sources its policy
 * already lets reach it (see `withFiledropRules`), and the wave carries it like
 * any other connection.
 */
export const FILEDROP_PORT = 47474;

/**
 * How long an offer from another user waits for an answer before it counts as
 * declined: 60 seconds. Long enough to read a notification and click, short
 * enough that a sender is not left hanging on a machine nobody is sitting at.
 * The *receiver* enforces it; the sender waits a little longer than this so the
 * "rejected: no answer" it gets is the receiver's word and not its own guess.
 */
export const FILEDROP_ANSWER_TIMEOUT_MS = 60_000;

/** Slack on the sender's side on top of {@link FILEDROP_ANSWER_TIMEOUT_MS}. */
export const FILEDROP_ANSWER_GRACE_MS = 15_000;

/** Longest line either side reads before it gives up on the other. */
export const MAX_LINE_BYTES = 4096;

export const DIGEST_BYTES = 32;

export const Offer = z.object({
  type: z.literal("offer"),
  v: z.literal(1),
  name: z.string().min(1).max(1024),
  size: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
});
export type Offer = z.infer<typeof Offer>;

export const Answer = z.discriminatedUnion("type", [
  z.object({ type: z.literal("accept") }),
  z.object({ type: z.literal("reject"), reason: z.string().max(64) }),
]);
export type Answer = z.infer<typeof Answer>;

export const Outcome = z.discriminatedUnion("type", [
  z.object({ type: z.literal("done") }),
  z.object({ type: z.literal("error"), reason: z.string().max(64) }),
]);
export type Outcome = z.infer<typeof Outcome>;

/** Why a receiver turns an offer away. Anything else it says reads as "failed". */
export type RejectReason = "declined" | "timeout" | "unknown-peer" | "busy" | "no-space";

export const encodeLine = (message: unknown): string => `${JSON.stringify(message)}\n`;
