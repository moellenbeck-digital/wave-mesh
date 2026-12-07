#!/usr/bin/env bun
import { ControlClient } from "@wave/client/api";
import { defaultStatePath, loadProfiles, type Profile } from "@wave/client/state";
import { DaemonClient, DEFAULT_SOCKET_PATH } from "@wave/ipc";
import {
  type DesiredService,
  desiredServices,
  GATEWAY_PATH,
  type GatewayObject,
  HTTPROUTE_PATH,
  type HttpRouteObject,
  INGRESS_PATH,
  type IngressObject,
  inClusterClient,
  type KubeClient,
  sameServices,
  WAVE_CLASS,
} from "./index.ts";

/**
 * The wave operator: it tells the control server which names the cluster
 * answers for, and nothing else (D11).
 *
 * It holds no mapping of its own. Names come from Kubernetes, addresses come
 * from the control server, and if this process is down the routes keep working
 * -- the netmap is signed and cached on every device. That is the reason it may
 * be this simple.
 *
 * It authenticates as the **connector**, with the machine key from the shared
 * state file: the cluster is one participant in the wave, and the operator is
 * the part of it that reads Kubernetes. A second identity would mean a second
 * node in the wave that never carries traffic.
 */

/** What the daemon says about the connector's control connection; null where it cannot be asked. */
export type ControlConnection = { connected: boolean; since: number | null } | null;

export interface OperatorOptions {
  kube: KubeClient;
  /**
   * The connector's enrolment. A function is read again every round: the
   * daemon may enrol only after this process started, or enrol anew (a logout
   * and a fresh key), and a node the server has forgotten has no services.
   * Null while there is none yet -- waited for, not fatal.
   */
  profile: Profile | (() => Promise<Profile | null>);
  /**
   * The daemon's control connection, asked every round. While it is down,
   * nothing is declared (the node may not be there yet); once it comes back --
   * a new `since` -- the set is declared again.
   */
  control?: () => Promise<ControlConnection>;
  className?: string;
  /** How often to look. Kubernetes objects change often; devices do not. */
  intervalMs?: number;
  /**
   * How often the set is declared even when nothing seems to have changed:
   * the server may have lost it (a node removed and enrolled again, a restore)
   * and nothing here would notice. Cheap -- the same set changes nothing there.
   */
  resyncMs?: number;
  log?: (message: string) => void;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** Stops the loop; only the tests pass one. */
  until?: () => boolean;
}

/** Five minutes: a lost set comes back within that, and the server does nothing for an unchanged one. */
export const RESYNC_MS = 5 * 60 * 1000;

/**
 * Lists, compares, and calls the server when something moved -- or when the
 * other side may have: a new enrolment, a control reconnect, and every
 * {@link RESYNC_MS} regardless.
 *
 * Polling rather than a watch, deliberately: a watch is a long-lived connection
 * with a resource version to resume from, and getting that wrong means either a
 * silent gap or a reconnect storm. A list every few seconds cannot miss a
 * delete, has no state to keep, and the comparison below is what keeps it from
 * being chatty -- which is exactly the debouncing D11 asks for.
 */
export async function runOperator(options: OperatorOptions): Promise<void> {
  const log = options.log ?? console.log;
  const sleep = options.sleep ?? ((ms: number) => Bun.sleep(ms));
  const now = options.now ?? Date.now;
  const readProfile =
    typeof options.profile === "function" ? options.profile : async () => options.profile as Profile;
  const className = options.className ?? WAVE_CLASS;
  const resyncMs = options.resyncMs ?? RESYNC_MS;
  let published: DesiredService[] | null = null;
  let publishedAt = 0;
  /** The enrolment and the control connection the set was declared under. */
  let declaredFor: string | null = null;
  let waitingSaid: string | null = null;
  const waiting = (why: string) => {
    if (why !== waitingSaid) log(`operator: waiting -- ${why}`);
    waitingSaid = why;
  };

  while (!options.until?.()) {
    try {
      const profile = await readProfile().catch((error) => {
        waiting(error instanceof Error ? error.message : String(error));
        return null;
      });
      if (!profile?.nodeId) {
        if (profile) waiting("the connector has not finished enrolling yet");
        await sleep(options.intervalMs ?? 10_000);
        continue;
      }
      const connection = (await options.control?.().catch(() => null)) ?? null;
      if (connection && !connection.connected) {
        waiting("the daemon's control connection is down");
        await sleep(options.intervalMs ?? 10_000);
        continue;
      }
      waitingSaid = null;

      // Who the set is declared as, and over which connection: a different
      // node or a reconnect means the server may hold something else by now.
      const identity = `${profile.machineKey.publicKey} ${profile.nodeId} ${connection?.since ?? ""}`;
      const [ingresses, routes, gateways] = await Promise.all([
        options.kube.list<IngressObject>(INGRESS_PATH),
        options.kube.list<HttpRouteObject>(HTTPROUTE_PATH),
        options.kube.list<GatewayObject>(GATEWAY_PATH),
      ]);

      const wanted = desiredServices({ ingresses, routes, gateways, className });
      const fresh = now() - publishedAt < resyncMs;
      if (published && sameServices(published, wanted) && identity === declaredFor && fresh) {
        await sleep(options.intervalMs ?? 10_000);
        continue;
      }
      const why =
        published && identity !== declaredFor
          ? "after a new enrolment or control connection: "
          : published && sameServices(published, wanted)
            ? "again, to keep the server in step: "
            : "";

      // The set and the schemes go together in one call: the server keeps the
      // whole set, and the scheme is an attribute of a name within it.
      const answer = await new ControlClient(profile).syncServices(
        wanted.map((service) => service.host),
        wanted.filter((service) => service.scheme === "https").map((service) => service.host),
      );
      // Said only when something is news: the periodic round stays quiet.
      if (!published || !sameServices(published, wanted) || identity !== declaredFor) {
        log(
          wanted.length === 0
            ? `${why}no wave ingresses; the wave has no services from this cluster`
            : `${why}${answer.services.map((service) => `${service.name} ${service.ipv4}`).join(", ")}`,
        );
      }
      published = wanted;
      publishedAt = now();
      declaredFor = identity;
    } catch (error) {
      // Never fatal: the cluster's objects are still there, the netmap on every
      // device is still valid, and the next round tries again. An operator that
      // exits on a hiccup is one that needs a restart to do nothing.
      log(`operator: ${error instanceof Error ? error.message : String(error)}`);
      published = null;
    }
    await sleep(options.intervalMs ?? 10_000);
  }
}

/**
 * The daemon's word on the control connection of `controlUrl` (or its only
 * wave), over its socket. Null where the daemon cannot be asked -- the operator
 * then goes by the enrolment alone, as before.
 */
export async function daemonControl(socketPath: string, controlUrl?: string): Promise<ControlConnection> {
  const attempt = await DaemonClient.open(socketPath);
  if (!attempt.ok) return null;
  try {
    const response = await attempt.client.request({ command: "status" });
    if (response.type !== "status") return null;
    const profiles = response.status.profiles;
    const profile = controlUrl ? profiles.find((entry) => entry.controlUrl === controlUrl) : profiles[0];
    if (!profile) return { connected: false, since: null };
    // An older daemon does not say; then only the tunnel's state can.
    return profile.control ?? { connected: profile.state === "up", since: null };
  } finally {
    attempt.client.close();
  }
}

/** The connector's enrolment, which is also the operator's credential. */
export async function connectorProfile(statePath: string, controlUrl?: string): Promise<Profile> {
  const profiles = await loadProfiles(statePath);
  const profile = controlUrl ? profiles.find((entry) => entry.controlUrl === controlUrl) : profiles[0];
  if (!profile) {
    throw new Error(
      `no wave enrolment in ${statePath} — the connector joins first, with \`wave login --auth-key\``,
    );
  }
  if (!profile.nodeId) throw new Error("the connector has not finished enrolling yet");
  return profile;
}

if (import.meta.main) {
  const statePath = process.env.WAVE_STATE ?? defaultStatePath();
  const controlUrl = process.env.WAVE_CONTROL_URL;
  const socketPath = process.env.WAVE_SOCKET ?? DEFAULT_SOCKET_PATH;
  await runOperator({
    kube: await inClusterClient(),
    // Read every round, and waited for: the daemon joins by itself, maybe
    // after this process has started (`wave daemon --join`).
    profile: () => connectorProfile(statePath, controlUrl),
    control: () => daemonControl(socketPath, controlUrl),
    className: process.env.WAVE_INGRESS_CLASS,
    intervalMs: Number(process.env.WAVE_SYNC_INTERVAL_MS ?? "") || undefined,
  });
}
