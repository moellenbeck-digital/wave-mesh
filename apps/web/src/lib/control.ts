import { cookies } from "next/headers";
import { cache } from "react";
import { type AuthOptions, type AuthProvider, parseAuthOptions } from "./auth-options";
import { type DeletePreview, readPreview } from "./delete-account";

/**
 * The frontend never touches the database. Everything it shows comes from the
 * control server's JSON API, called with the browser's session cookie, so that
 * who may see what is decided in exactly one place.
 */
const CONTROL_URL = process.env.WAVE_CONTROL_URL ?? "http://127.0.0.1:8080";

export interface Wave {
  id: string;
  name: string;
  dnsSuffix: string;
  role: "owner" | "admin" | "member";
  /**
   * Null for a wave nobody pays for; for a booked one, whether its mesh runs.
   * Optional because an older control server does not send it.
   */
  billing?: { state: "active" | "suspended" | "ended"; deleteAfter?: string | null } | null;
}

/** Who may invite, remove a member and remove a device. Members may only look. */
export const canManage = (role: Wave["role"]): boolean => role === "owner" || role === "admin";

/**
 * Whether the viewer may switch this member between administrator and member.
 * The same rule as `changeRole` in the control server: never the owner's row or
 * the viewer's own. Any other member, an administrator too, by whoever manages.
 */
export const mayChangeRole = (
  viewerRole: Wave["role"],
  viewerId: string | undefined,
  member: { userId: string; role: Wave["role"] },
): boolean =>
  canManage(viewerRole) && viewerId !== undefined && member.userId !== viewerId && member.role !== "owner";

/** An invitation waiting for this account's address, without its token. */
export interface WaitingInvite {
  wave: string;
  role: "admin" | "member";
  invitedBy: string | null;
  expiresAt: string;
}

/** A login of the account, and what the operator calls its provider (null: the raw id is all there is). */
export interface AccountIdentity {
  provider: string;
  label: string | null;
}

export interface Counts {
  waves: number;
  people: number;
  devices: number;
}

/** What an account holds above its plan: by number, and per wave who and which devices. */
export interface Overhang extends Counts {
  perWave: Array<{
    waveId: string;
    waveName: string;
    people: Array<{ email: string | null; kind: "member" | "invitation" }>;
    devices: Array<{ name: string }>;
  }>;
}

/**
 * The customer account's plan against its usage (ticket #117). A limit is `null`
 * where the plan has none. Only on a hosted server; absent on a self-hosted one
 * and on an older control server.
 */
export interface AccountPlanView {
  accountId: string | null;
  plan: "free" | "paid";
  limits: { waves: number | null; people: number | null; devices: number | null };
  usage: Counts;
  overhang: Overhang;
}

export interface Me {
  user: { id: string; email: string | null; emailVerified: boolean; name: string | null };
  /**
   * Which logins this account has, and whether the guided link of a split-off
   * account is on offer. Missing from an older control server.
   */
  account?: { identities: AccountIdentity[]; linkable: boolean } & Partial<AccountPlanView>;
  waves: Wave[];
  invites: WaitingInvite[];
  /** What the create form starts with, so neither field is ever empty. */
  suggestion: { name: string; dnsSuffix: string };
  /**
   * False where waves are sold and only a subscription makes one. Missing from
   * an older server, which never refused -- so absent counts as true.
   */
  canCreateWave?: boolean;
  /**
   * Why not, when `canCreateWave` is false: `placeholder`, `unverified-email`,
   * `email-domain` or `wave-limit` (with the limit). Missing from an older server.
   */
  waveCreation?: { allowed: boolean; reason: string | null; limit?: number };
}

export interface Member {
  userId: string;
  email: string | null;
  name: string | null;
  role: Wave["role"];
  /** Devices of this member in this wave -- what a removal takes with it. */
  nodeCount: number;
  joinedAt: string;
}

export interface WaveInvite {
  id: string;
  email: string;
  role: "admin" | "member";
  invitedBy: string | null;
  expiresAt: string;
}

export interface Membership {
  /** The caller's own role, which decides whether anything can be changed. */
  role: Wave["role"];
  /**
   * The caller's own account, to tell their row from the others. Optional
   * because an older control server does not send it.
   */
  userId?: string;
  members: Member[];
  invites: WaveInvite[];
  /**
   * What the account this wave belongs to holds against its plan: the numbers
   * for the invitation hint. Only from a hosted server and for a wave with an
   * account; missing from a self-hosted one and from an older control server.
   */
  account?: Pick<AccountPlanView, "plan" | "limits" | "usage">;
}

/** What the invited person is being offered, before they are signed in. */
export interface InviteOffer {
  wave: string;
  email: string;
  role: "admin" | "member";
  invitedBy: string | null;
  expiresAt: string;
  /** False means the address can set a password right here. */
  hasAccount: boolean;
}

/** A device waiting to be put into one of several waves. */
export interface DeviceRequest {
  request: { id: string; hostname: string; os: Node["os"] };
  waves: { id: string; name: string; dnsSuffix: string }[];
}

/** Where the guided link of a split-off account stands (`/api/account/link`). */
export interface LinkAccount {
  email: string | null;
  name: string | null;
  emailVerified: boolean;
  identities: AccountIdentity[];
}

export interface LinkSummary {
  from: { email: string | null; name: string | null; hasPassword: boolean };
  into: { email: string | null; name: string | null };
  identities: AccountIdentity[];
  ownedWaves: {
    id: string;
    name: string;
    billing: "active" | "suspended" | "ended" | null;
    targetWasMember: boolean;
  }[];
  memberships: {
    waveId: string;
    name: string;
    role: Wave["role"];
    targetRole: Wave["role"] | null;
    outcome: "moves" | "keeps-target-role";
  }[];
  devices: { id: string; hostname: string; waveName: string; ipv4: string }[];
  sessions: number;
}

export type LinkState =
  | { state: "none"; account: LinkAccount; linkable: boolean; providers: { id: string; label: string }[] }
  | { state: "address"; account: LinkAccount; expiresAt: string }
  | {
      state: "control";
      account: LinkAccount;
      address: string;
      expiresAt: string;
      provider: string;
      control: { password: boolean; providers: { id: string; label: string }[]; needsCode: boolean };
    }
  | {
      state: "confirm";
      account: LinkAccount;
      address: string;
      expiresAt: string;
      provider: string;
      summary: LinkSummary;
    };

/** Null means "not signed in". */
export async function fetchLink(): Promise<LinkState | null> {
  const res = await controlFetch("/api/account/link");
  if (res.status === 401) return null;
  if (!res.ok) throw new Error(`control server answered ${res.status} for /api/account/link`);
  return (await res.json()) as LinkState;
}

/** A name in the wave that is not a device: reached through one node (D11). */
export interface Service {
  name: string;
  ipv4: string;
  ipv6: string;
  /**
   * Where to open it, written out by the control server.
   *
   * Not assembled here from a scheme and the wave's suffix: only the cluster
   * knows the one and only the wave the other, and every device gets this same
   * address in its netmap. One spelling, one place.
   */
  url: string;
}

export interface Node {
  id: string;
  hostname: string;
  os: "linux" | "darwin" | "windows" | "other";
  ipv4: string;
  ipv6: string;
  approved: boolean;
  ephemeral: boolean;
  createdAt: string;
  lastSeenAt: string | null;
  keyExpiresAt: string | null;
  online: boolean;
  /** The client build it last reported, and its update channel (D13); null if it never said. */
  clientVersion: string | null;
  updateChannel: string | null;
  /** What it said it is in its hello ("ios", "android"); phones register as "other". */
  clientPlatform: string | null;
  /** Who brought it in; they may rename it, besides whoever manages the wave. */
  userId: string;
  /** Whether it may put names out through the pier (D12); absent from an older server. */
  pierAllowed?: boolean;
  /** Whether its tunnel can do the post-quantum handshake (D17); absent from an older server. */
  hybridHandshake?: boolean | null;
  /** What this node answers for besides itself -- a connector's services. */
  services: Service[];
}

async function controlFetch(path: string): Promise<Response> {
  const cookie = (await cookies()).toString();
  return fetch(new URL(path, CONTROL_URL), {
    headers: cookie ? { cookie } : {},
    cache: "no-store",
  });
}

/**
 * Null means "not signed in" -- every page decides for itself what to do.
 * Cached per request because the layout and the page both want it.
 */
export const fetchMe = cache(async (): Promise<Me | null> => {
  const res = await controlFetch("/api/me");
  if (res.status === 401) return null;
  if (!res.ok) throw new Error(`control server answered ${res.status} for /api/me`);
  return (await res.json()) as Me;
});

export async function fetchNodes(waveId: string): Promise<Node[]> {
  const res = await controlFetch(`/api/waves/${encodeURIComponent(waveId)}/nodes`);
  if (!res.ok) throw new Error(`control server answered ${res.status} for the nodes of ${waveId}`);
  return ((await res.json()) as { nodes: Node[] }).nodes;
}

/** The second factor of the password login, as /api/me/2fa reports it. */
export interface TwoFactorStatus {
  /** False for an account without a password: its provider brings its own. */
  available: boolean;
  enabled: boolean;
  enabledAt: string | null;
  recoveryCodesLeft: number;
}

export async function fetchTwoFactor(): Promise<TwoFactorStatus | null> {
  const res = await controlFetch("/api/me/2fa");
  if (res.status === 401) return null;
  if (!res.ok) throw new Error(`control server answered ${res.status} for /api/me/2fa`);
  return (await res.json()) as TwoFactorStatus;
}

/** What deleting the account would do (`GET /api/me/delete-preview`); null means "not signed in". */
export async function fetchDeletePreview(): Promise<DeletePreview | null> {
  const res = await controlFetch("/api/me/delete-preview");
  if (res.status === 401) return null;
  if (!res.ok) throw new Error(`control server answered ${res.status} for /api/me/delete-preview`);
  return readPreview(await res.json());
}

export type { AuthOptions, AuthProvider, FreePlan } from "./auth-options";

/** What the login and sign-up pages need from `/api/auth/providers`. */
export async function fetchAuthOptions(): Promise<AuthOptions> {
  const res = await controlFetch("/api/auth/providers");
  if (!res.ok) throw new Error(`control server answered ${res.status} for /api/auth/providers`);
  return parseAuthOptions((await res.json()) as Parameters<typeof parseAuthOptions>[0]);
}

/**
 * Whether the link of a password reset mail is still good (ticket #159): asked
 * before the page shows its form, without spending the link. Anything but a
 * clear yes is a no.
 */
export async function fetchResetLinkLive(token: string): Promise<boolean> {
  const res = await controlFetch(`/api/auth/password-reset/check?token=${encodeURIComponent(token)}`);
  if (!res.ok) return false;
  return ((await res.json()) as { valid?: unknown }).valid === true;
}

export async function fetchProviders(): Promise<AuthProvider[]> {
  return (await fetchAuthOptions()).providers;
}

export async function fetchMembers(waveId: string): Promise<Membership> {
  const res = await controlFetch(`/api/waves/${encodeURIComponent(waveId)}/members`);
  if (!res.ok) throw new Error(`control server answered ${res.status} for the members of ${waveId}`);
  return (await res.json()) as Membership;
}

/** Null is an invitation that was used, withdrawn or has expired. */
export async function fetchInvite(token: string): Promise<InviteOffer | null> {
  const res = await controlFetch(`/api/invites/${encodeURIComponent(token)}`);
  if (res.status === 410 || res.status === 404) return null;
  if (!res.ok) throw new Error(`control server answered ${res.status} for an invitation`);
  return (await res.json()) as InviteOffer;
}

/** Null is a device request that expired while the browser was on the way. */
export async function fetchDeviceRequest(id: string): Promise<DeviceRequest | null> {
  const res = await controlFetch(`/api/machine/requests/${encodeURIComponent(id)}`);
  if (res.status === 410 || res.status === 401) return null;
  if (!res.ok) throw new Error(`control server answered ${res.status} for a device request`);
  return (await res.json()) as DeviceRequest;
}

/** One device as the policy page shows it: its tags and its word on the ports. */
export interface AclDevice {
  id: string;
  hostname: string;
  ipv4: string;
  /** Whose it is and in which role -- what `user:` and `role:` match while it wears no tag. */
  email: string | null;
  role: Wave["role"];
  tags: string[];
  /** In words, or null while there is no policy to enforce. */
  ports: string | null;
  enforced: boolean;
}

/** A wave's policy (M7) and what it comes to, as the control server says. */
export interface AclView {
  /** Null is the full mesh: every device reaches every other. */
  policy: unknown | null;
  version: number;
  updatedAt: string | null;
  /** One line per device: who it reaches, on which ports. */
  reach: string[];
  devices: AclDevice[];
  /** Everyone a `user:` rule can name, devices or not. */
  members: { email: string; role: Wave["role"] }[];
  services: { name: string; ipv4: string }[];
}

/** A draft judged by the control server without saving it (`/acl/preview`). */
export interface AclPreview {
  errors: string[];
  warnings: string[];
  /** Null without a policy, or while it does not hold. */
  reach: { from: string; to: string; ports: string }[] | null;
  covers: Record<string, { nodes: string[]; services: string[] }>;
}

export interface AuditEntry {
  at: string;
  actor: string;
  action: string;
  target: string | null;
  detail: Record<string, unknown> | null;
}

/** Null is a wave the caller may not manage -- or is not in. */
export async function fetchAcl(waveId: string): Promise<AclView | null> {
  const res = await controlFetch(`/api/waves/${encodeURIComponent(waveId)}/acl`);
  if (res.status === 403 || res.status === 404) return null;
  if (!res.ok) throw new Error(`control server answered ${res.status} for the policy of ${waveId}`);
  return (await res.json()) as AclView;
}

export async function fetchAudit(waveId: string, limit = 30): Promise<AuditEntry[]> {
  const res = await controlFetch(`/api/waves/${encodeURIComponent(waveId)}/audit?limit=${limit}`);
  if (!res.ok) return [];
  return ((await res.json()) as { entries: AuditEntry[] }).entries;
}

/** A service token of a wave, as `/api/waves/:id/service-tokens` lists it -- never the token itself. */
export type ServiceTokenScope = "members:write" | "acl-groups:write" | "auth-keys:write";
export type ServiceTokenState = "usable" | "expired" | "revoked";

export interface ServiceToken {
  id: string;
  name: string;
  scopes: ServiceTokenScope[];
  /** Tags the pre-auth keys it issues may carry. */
  tags: string[];
  createdBy: string;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  lastUsedAt: string | null;
  state: ServiceTokenState;
}

export interface ServiceTokenList {
  scopes: ServiceTokenScope[];
  defaultDays: number;
  maxDays: number;
  tokens: ServiceToken[];
}

/** Null is a wave the caller may not manage -- or is not in. */
export async function fetchServiceTokens(waveId: string): Promise<ServiceTokenList | null> {
  const res = await controlFetch(`/api/waves/${encodeURIComponent(waveId)}/service-tokens`);
  if (res.status === 403 || res.status === 404) return null;
  if (!res.ok) throw new Error(`control server answered ${res.status} for the service tokens of ${waveId}`);
  return (await res.json()) as ServiceTokenList;
}

/** How a wave answers dns-01 (D7), as `/api/waves/:id/dns` reports it -- never the credential itself. */
export type DnsProviderKind = "cloudflare" | "hetzner" | "ionos" | "inwx" | "manual";

export interface DnsSettings {
  dnsSuffix: string;
  /** Under `.wave.internal`: no certificate can exist, so no provider either. */
  placeholder: boolean;
  provider: DnsProviderKind | null;
  updatedAt: string | null;
  /** False without WAVE_DNS_SECRET on the server: only `manual` can be stored. */
  sealing: boolean;
  providers: DnsProviderKind[];
  /** Where the wave's public names go out (D12); absent from an older server. */
  pier?: PierSettings | null;
}

export interface PierSettings {
  /** Through a pier of its own, the shared pier of the server, or none yet. */
  via: "own" | "shared" | "none";
  mode: "shared" | "own";
  /** Null while the random name has not been given yet. */
  zone: string | null;
  sharedDomain: string | null;
  /** How many names are out; the zone moves only at zero. */
  names: number;
}

/** Null is a wave the caller may not manage -- or is not in. */
export async function fetchDns(waveId: string): Promise<DnsSettings | null> {
  const res = await controlFetch(`/api/waves/${encodeURIComponent(waveId)}/dns`);
  if (res.status === 403 || res.status === 404) return null;
  if (!res.ok) throw new Error(`control server answered ${res.status} for the DNS provider of ${waveId}`);
  return (await res.json()) as DnsSettings;
}
