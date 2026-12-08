import { createHash } from "node:crypto";
import { sign, verify } from "./sign.ts";

/**
 * Request signing between a node and the control server.
 *
 * The node has no password and no bearer token -- it proves possession of its
 * machine key on every request. Signing method, path, timestamp, nonce and a
 * hash of the body means a captured request cannot be replayed against a
 * different endpoint, and cannot be replayed at all once the timestamp window
 * has passed.
 */
export const SIGNATURE_SCHEME = "WaveSig";
export const MAX_CLOCK_SKEW_SECONDS = 300;

export interface SignatureParts {
  machineKey: string;
  timestamp: number;
  nonce: string;
  signature: string;
}

export const bodyHash = (body: string): string => createHash("sha256").update(body).digest("hex");

export function signatureMessage(parts: {
  method: string;
  path: string;
  timestamp: number;
  nonce: string;
  bodyHash: string;
}): string {
  return [
    "wave-sig-v1",
    parts.method.toUpperCase(),
    parts.path,
    String(parts.timestamp),
    parts.nonce,
    parts.bodyHash,
  ].join("\n");
}

export function buildAuthorizationHeader(input: {
  machineKey: string;
  machinePrivateKey: string;
  method: string;
  path: string;
  body?: string;
  now?: Date;
}): string {
  const timestamp = Math.floor((input.now ?? new Date()).getTime() / 1000);
  const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(12))).toString("base64url");
  const message = signatureMessage({
    method: input.method,
    path: input.path,
    timestamp,
    nonce,
    bodyHash: bodyHash(input.body ?? ""),
  });
  const signature = sign(input.machinePrivateKey, message);
  return `${SIGNATURE_SCHEME} k=${input.machineKey},t=${timestamp},n=${nonce},s=${signature}`;
}

export function parseAuthorizationHeader(header: string | undefined | null): SignatureParts | null {
  if (!header?.startsWith(`${SIGNATURE_SCHEME} `)) return null;
  const fields = new Map<string, string>();
  for (const part of header.slice(SIGNATURE_SCHEME.length + 1).split(",")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    fields.set(part.slice(0, eq).trim(), part.slice(eq + 1).trim());
  }
  const machineKey = fields.get("k");
  const timestamp = Number(fields.get("t"));
  const nonce = fields.get("n");
  const signature = fields.get("s");
  if (!machineKey || !nonce || !signature || !Number.isFinite(timestamp)) return null;
  return { machineKey, timestamp, nonce, signature };
}

export type VerificationFailure = "missing-signature" | "clock-skew" | "replayed-nonce" | "bad-signature";

export interface NonceStore {
  /** Returns false when the nonce was already used inside the window. */
  claim(nonce: string, expiresAt: number): boolean;
}

/** Entries expiring in the same stretch of time are dropped together. */
const NONCE_BUCKET_MS = 30 * 1000;

/**
 * Per-process nonce store. A multi-instance deployment needs a shared one.
 *
 * Whoever can make a key pair can put nonces in here: a signature is all it
 * takes, and the server learns only afterwards whether the key is a node's.
 * So the store has to stay cheap and bounded against somebody doing nothing
 * else. Two things follow.
 *
 * Eviction is by expiry bucket, not by walking the map. The first version
 * walked every entry on each claim once there were ten thousand, and with
 * that many live entries each request paid for all of them. Here an entry is
 * touched twice in its life: when it is claimed and when its bucket is due.
 *
 * And the store is full at `limit`: a claim that does not fit is refused, as
 * if replayed. Letting it in unrecorded would be a replay window anybody could
 * open by filling the store first; refusing costs honest nodes a retry for as
 * long as the flood lasts, and bounded memory is what keeps the process there
 * to retry against. A nonce longer than any client sends is refused as well,
 * since otherwise the bound would count entries and not bytes.
 */
export function createMemoryNonceStore(
  options: { limit?: number; now?: () => number } = {},
): NonceStore & { readonly size: number } {
  const limit = options.limit ?? 100_000;
  const clock = options.now ?? (() => Date.now());
  const seen = new Map<string, number>();
  /** Bucket index (expiry / NONCE_BUCKET_MS) to the nonces that expire in it. */
  const buckets = new Map<number, string[]>();
  let oldest = Number.POSITIVE_INFINITY;

  const evict = (now: number) => {
    const current = Math.floor(now / NONCE_BUCKET_MS);
    if (oldest >= current) return;
    // Map keeps insertion order, not bucket order; the buckets are few (the
    // clock-skew window over the bucket length), the entries are not.
    let next = Number.POSITIVE_INFINITY;
    for (const [index, nonces] of buckets) {
      if (index >= current) {
        if (index < next) next = index;
        continue;
      }
      for (const nonce of nonces) {
        // Claimed again after it expired: that entry lives in a later bucket.
        const expiry = seen.get(nonce);
        if (expiry !== undefined && Math.floor(expiry / NONCE_BUCKET_MS) === index) seen.delete(nonce);
      }
      buckets.delete(index);
    }
    oldest = next;
  };

  return {
    get size() {
      return seen.size;
    },
    claim(nonce, expiresAt) {
      const now = clock();
      evict(now);
      if (nonce.length > MAX_NONCE_KEY_LENGTH) return false;
      const existing = seen.get(nonce);
      if (existing !== undefined && existing > now) return false;
      if (existing === undefined && seen.size >= limit) return false;
      seen.set(nonce, expiresAt);
      const index = Math.floor(expiresAt / NONCE_BUCKET_MS);
      const bucket = buckets.get(index);
      if (bucket) bucket.push(nonce);
      else buckets.set(index, [nonce]);
      if (index < oldest) oldest = index;
      return true;
    },
  };
}

/**
 * `<machine key>:<nonce>`: a base64 key of 32 bytes and the 12 random bytes a
 * client sends, with room to spare for a client that sends more.
 */
const MAX_NONCE_KEY_LENGTH = 256;

export function verifySignedRequest(input: {
  header: string | undefined | null;
  method: string;
  path: string;
  body: string;
  nonces: NonceStore;
  now?: Date;
}): { ok: true; machineKey: string } | { ok: false; reason: VerificationFailure } {
  const parts = parseAuthorizationHeader(input.header);
  if (!parts) return { ok: false, reason: "missing-signature" };

  const nowSeconds = Math.floor((input.now ?? new Date()).getTime() / 1000);
  if (Math.abs(nowSeconds - parts.timestamp) > MAX_CLOCK_SKEW_SECONDS) {
    return { ok: false, reason: "clock-skew" };
  }

  const message = signatureMessage({
    method: input.method,
    path: input.path,
    timestamp: parts.timestamp,
    nonce: parts.nonce,
    bodyHash: bodyHash(input.body),
  });
  if (!verify(parts.machineKey, message, parts.signature)) return { ok: false, reason: "bad-signature" };

  // Claimed only after the signature checks out, so an attacker cannot burn
  // nonces on behalf of a node.
  if (
    !input.nonces.claim(
      `${parts.machineKey}:${parts.nonce}`,
      (parts.timestamp + MAX_CLOCK_SKEW_SECONDS) * 1000,
    )
  ) {
    return { ok: false, reason: "replayed-nonce" };
  }
  return { ok: true, machineKey: parts.machineKey };
}
