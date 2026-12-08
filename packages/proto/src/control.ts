import { z } from "zod";
import { DiscoKey, MachineKey, NodeId, NodeKey, PublicKey32 } from "./keys.ts";
import { Ipv4, Ipv6, Timestamp } from "./net.ts";
import { Candidate, Netmap, Peer, SignedNetmap } from "./netmap.ts";
import { SignedRelease, UpdateChannel } from "./update.ts";

// --- REST -------------------------------------------------------------------

export const RegisterRequest = z.object({
  machineKey: MachineKey,
  nodeKey: NodeKey,
  discoKey: DiscoKey,
  hostname: z.string().min(1).max(63),
  os: z.enum(["linux", "darwin", "windows", "other"]),
  /** Pre-auth key for headless enrolment; omitted for interactive login. */
  authKey: z.string().optional(),
});
export type RegisterRequest = z.infer<typeof RegisterRequest>;

export const RegisterResponse = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("authorized"),
    nodeId: NodeId,
    netmap: SignedNetmap,
    /** Pinned by the client on first use to verify later netmap signatures. */
    netmapPublicKey: PublicKey32,
  }),
  z.object({ status: z.literal("pending"), authUrl: z.url(), pollSecret: z.string().min(1) }),
]);
export type RegisterResponse = z.infer<typeof RegisterResponse>;

export const PollRequest = z.object({ pollSecret: z.string().min(1) });
export type PollRequest = z.infer<typeof PollRequest>;

export const PollResponse = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("authorized"),
    nodeId: NodeId,
    netmap: SignedNetmap,
    netmapPublicKey: PublicKey32,
  }),
  z.object({ status: z.literal("pending") }),
  z.object({ status: z.literal("expired") }),
]);
export type PollResponse = z.infer<typeof PollResponse>;

/**
 * What a cluster answers for, declared whole (D11).
 *
 * A name may be given bare (`grafana`) or fully qualified under the wave's own
 * suffix -- the operator reads an Ingress host, which is the whole name.
 */
export const ServiceSyncRequest = z.object({
  names: z.array(z.string().min(1)).max(500),
  /**
   * Which of `names` the cluster serves over TLS.
   *
   * A second list rather than a field on each entry, and that is deliberate.
   * `names` stays exactly what it was -- the whole set, the one thing that may
   * never drift -- so an operator from before schemes keeps working unchanged
   * and its services keep the default. This one is an attribute of a name, not
   * part of the set: an entry here that is not in `names` means nothing and is
   * ignored.
   */
  secure: z.array(z.string().min(1)).max(500).optional(),
});
export type ServiceSyncRequest = z.infer<typeof ServiceSyncRequest>;

/**
 * How a service is reached in a browser.
 *
 * Only the cluster knows: it is a property of the Ingress, not of the wave.
 * Where a name is served both ways, https is the one that is shown -- the
 * plain-text path is a redirect at best, and a name under the wave's own
 * domain exists to carry a certificate (D7). What leaves the server is the
 * finished URL, not this; see `Service` in the netmap.
 */
export const ServiceScheme = z.enum(["http", "https"]);
export type ServiceScheme = z.infer<typeof ServiceScheme>;

export const ServiceSyncResponse = z.object({
  services: z.array(z.object({ name: z.string(), ipv4: Ipv4, ipv6: Ipv6 })),
  /**
   * Names of the set the server did not take, each with the reason: already a
   * device, or served by someone else. The rest of the set was synced. Absent
   * when there are none, and from a server that still refused the whole set
   * with 409 -- so optional, and not something to default.
   */
  conflicts: z.array(z.object({ name: z.string(), reason: z.string() })).optional(),
});
export type ServiceSyncResponse = z.infer<typeof ServiceSyncResponse>;

/**
 * A device putting one of its names into the open network (D12).
 *
 * Accepted only where an operator has allowed the pier for this device; the
 * name is bare (`app`) or fully qualified under the wave's pier zone
 * (`app.pier.wave.example.com`), never anywhere else.
 */
export const PierRequest = z.object({
  name: z.string().min(1).max(253),
  /** The TCP port on the device the pier splices to; the device terminates TLS there. */
  port: z.number().int().min(1).max(65535),
});
export type PierRequest = z.infer<typeof PierRequest>;

/** A public record the pier zone needs: the wildcard, A and/or AAAA. */
export const PierRecord = z.object({
  type: z.enum(["A", "AAAA"]),
  name: z.string().min(1),
  value: z.string().min(1),
});
export type PierRecord = z.infer<typeof PierRecord>;

/**
 * Where the wildcard record of the pier zone stands, as `admin.ts set-pier`
 * reports it.
 *
 * `published`: the server wrote it through the provider API. `manual`: the
 * wave writes its zone by hand and `records` are what somebody has to create,
 * as with dns-01. `unconfigured`: the wave has said neither -- no provider and
 * no manual mode -- and the records are still what is missing. `failed`: the
 * provider refused; the pier is stored, and setting it again tries again.
 */
export const PierDnsState = z.enum(["published", "manual", "unconfigured", "failed"]);
export type PierDnsState = z.infer<typeof PierDnsState>;

/**
 * The answer to a claim. No DNS state in it: the wildcard covers every name in
 * the pier zone, so a claim writes nothing there.
 */
export const PierResponse = z.object({
  name: z.string().min(1),
  dnsName: z.string().min(1),
  port: z.number().int().min(1).max(65535),
});
export type PierResponse = z.infer<typeof PierResponse>;

/**
 * What `GET /v1/piers` says to a device: whether the operator allows the pier
 * for it, where the world reaches the pier, and the names it has put out.
 */
export const PierList = z.object({
  allowed: z.boolean(),
  /** The zone the names live in, e.g. `pier.wave.example.com`. */
  zone: z.string().min(1),
  /** The pier's public addresses; null while the operator has named no pier. */
  pier: z.object({ publicIpv4: z.string().nullable(), publicIpv6: z.string().nullable() }).nullable(),
  piers: z.array(
    z.object({
      name: z.string().min(1),
      dnsName: z.string().min(1),
      port: z.number().int().min(1).max(65535),
    }),
  ),
});
export type PierList = z.infer<typeof PierList>;

export const CertOrderRequest = z.object({
  /** PEM-encoded CSR. The private key stays on the node, always. */
  csr: z.string().startsWith("-----BEGIN CERTIFICATE REQUEST-----"),
  names: z.array(z.string().min(1)).min(1),
});
export type CertOrderRequest = z.infer<typeof CertOrderRequest>;

/** Where to come back for the answer; issuance takes as long as the CA takes. */
export const CertOrderAccepted = z.object({ orderId: z.string().min(1) });
export type CertOrderAccepted = z.infer<typeof CertOrderAccepted>;

/** A record somebody has to create by hand before the order can go on. */
export const CertChallengeRecord = z.object({
  name: z.string().min(1),
  value: z.string().min(1),
});
export type CertChallengeRecord = z.infer<typeof CertChallengeRecord>;

export const CertOrderStatus = z.discriminatedUnion("status", [
  z.object({ status: z.literal("pending") }),
  /**
   * The wave writes its zone by hand: nothing happens until these records
   * exist. The server keeps looking, so the node has only to say so and ask
   * again later -- and the order survives both sides restarting.
   */
  z.object({ status: z.literal("waiting"), records: z.array(CertChallengeRecord).min(1) }),
  z.object({
    status: z.literal("issued"),
    chainPem: z.string().min(1),
    notAfter: Timestamp,
    /**
     * When the node should ask for the next one: the window the CA suggests
     * (ARI), or two thirds of the lifetime where it suggests none. Decided on
     * the server because only it talks to the CA.
     */
    renewAt: Timestamp,
  }),
  z.object({ status: z.literal("failed"), error: z.string() }),
]);
export type CertOrderStatus = z.infer<typeof CertOrderStatus>;

// --- WebSocket /v1/control --------------------------------------------------

/**
 * How many candidates a node may publish at once.
 *
 * The server keeps eight per kind whatever it is sent, and a current client
 * publishes a few dozen at most. The bound is far above both on purpose: a
 * client from before candidates expired could stand at a few hundred, and a
 * message over the bound is dropped whole, which for that device would be no
 * endpoints at all. What it stops is a list sized by whoever sends it.
 */
export const MAX_CANDIDATES = 1024;

export const ClientMessage = z.discriminatedUnion("type", [
  /**
   * Who is speaking, sent first on every connection (D13): which build, for
   * which machine, and which update channel this device would like. The server
   * records it -- that is how an operator sees who is behind -- and answers
   * with an `update` message.
   *
   * The channel is a wish. The server decides which channels it offers
   * (WAVE_UPDATE_CHANNELS); a wish it does not offer gets its default.
   */
  z.object({
    type: z.literal("hello"),
    version: z.string().min(1).max(64),
    platform: z.string().min(1).max(32),
    channel: UpdateChannel.optional(),
    autoUpdate: z.boolean().optional(),
  }),
  z.object({ type: z.literal("endpoints"), candidates: z.array(Candidate).max(MAX_CANDIDATES) }),
  z.object({ type: z.literal("ping") }),
  /**
   * Whether this device enforces the ports of its wave's policy (M7). Sent on
   * every change and again after a reconnect. A server that predates it
   * drops the message, which is the same as never hearing it.
   */
  z.object({
    type: z.literal("filter"),
    enforced: z.boolean(),
    reason: z.string().max(300).optional(),
  }),
  /**
   * What the tunnel this device runs can do (D17). `hybridHandshake` is the
   * answer of the wireguard-go process itself -- whether it took `hybrid=` --
   * not of the build: on a desktop the binary may come from the PATH or
   * WAVE_WIREGUARD_GO. Sent once the device is up and again after a
   * reconnect. A server that predates it drops the message, and a device that
   * never sends it is classical.
   */
  z.object({
    type: z.literal("capabilities"),
    hybridHandshake: z.boolean(),
  }),
]);
export type ClientMessage = z.infer<typeof ClientMessage>;

export const PeerChange = z.discriminatedUnion("op", [
  z.object({ op: z.literal("upsert"), peer: Peer }),
  z.object({ op: z.literal("remove"), nodeId: NodeId }),
]);
export type PeerChange = z.infer<typeof PeerChange>;

export const ServerMessage = z.discriminatedUnion("type", [
  z.object({ type: z.literal("netmap"), netmap: SignedNetmap }),
  z.object({ type: z.literal("netmap-delta"), version: Netmap.shape.version, changes: z.array(PeerChange) }),
  /**
   * Both sides must punch at the same time: the first mover's packets hit a NAT
   * that has no state for them yet, so the server tells both peers at once.
   */
  z.object({ type: z.literal("disco-hint"), nodeId: NodeId, candidates: z.array(Candidate) }),
  z.object({ type: z.literal("logout"), reason: z.enum(["key-expired", "node-removed", "reauth-required"]) }),
  z.object({ type: z.literal("pong") }),
  /**
   * The answer to `hello`, and again whenever the server finds a new release
   * (D13). `channel` is the one assigned to this device, `channels` all the
   * server offers. `offer` is the newest release that channel takes, or null
   * -- nothing published yet, or a server that cannot reach the releases.
   *
   * Only an offer: the device checks the signature against the keys it was
   * built with, and decides for itself whether and when to install.
   */
  z.object({
    type: z.literal("update"),
    channel: UpdateChannel,
    channels: z.array(UpdateChannel).min(1),
    offer: SignedRelease.nullable(),
  }),
]);
export type ServerMessage = z.infer<typeof ServerMessage>;
