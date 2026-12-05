import { chmod, mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createCsr, der, generateCertificateKey } from "@wave/crypto";
import type { CertChallengeRecord } from "@wave/proto";
import { ControlClient, verifyNetmap } from "./api.ts";
import { type DsmOptions, detectDsm, installInDsm } from "./dsm.ts";
import {
  type CertRecord,
  findProfile,
  loadProfiles,
  type Profile,
  profileKey,
  updateProfile,
} from "./state.ts";

/**
 * Certificates on a node (D7).
 *
 * The key is made here and stays here. What travels is a certificate signing
 * request and, on the way back, a chain -- both of them public. That is the
 * whole reason the control server, and not the node, holds the DNS credential:
 * neither side is given the means to do the other's damage.
 */

export interface CertPaths {
  dir: string;
  keyPath: string;
  chainPath: string;
}

/**
 * Where a certificate lands: beside the state file, so it follows the same
 * split as the keys do -- the daemon's system-wide directory when it runs the
 * show, the user's own when the CLI does it alone.
 *
 * A wildcard is filed under `wildcard.<suffix>`: `*` is a perfectly ordinary
 * character in a unix path and an illegal one in a Windows filename, and a
 * directory whose name is a glob is a trap for every script that ever touches
 * it.
 *
 * The name has to be a DNS name before it is a directory. It arrives over the
 * daemon's socket, which ordinary accounts may use, or from a netmap, and the
 * daemon writes as root: `../../../etc/logrotate.d` would put a file whose
 * contents the control server chose wherever its author liked.
 */
export function certPaths(statePath: string, name: string): CertPaths {
  if (!isCertName(name)) throw new Error(`${JSON.stringify(name)} is not a name a certificate can carry`);
  const dir = join(dirname(statePath), "certs", name.replace(/^\*\./, "wildcard."));
  return { dir, keyPath: join(dir, "key.pem"), chainPath: join(dir, "fullchain.pem") };
}

const CERT_LABEL = /^[a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?$/i;

/**
 * A host name as a CA would certify it, with or without one leading `*.`:
 * dot-separated labels of letters, digits, `-` and `_`. Nothing else has any
 * business in a request, and nothing else is safe to turn into a path.
 */
export function isCertName(name: string): boolean {
  if (name.length === 0 || name.length > 253) return false;
  const labels = (name.startsWith("*.") ? name.slice(2) : name).split(".");
  return labels.every((label) => CERT_LABEL.test(label));
}

export interface IssueOptions {
  statePath: string;
  profile: Profile;
  /** The names to certify; without any, this device's own name in the wave. */
  names?: string[];
  /**
   * Add `*.<suffix>` and the zone's own name. Only a device an operator has
   * granted it gets past the server with this -- a wildcard stands for every
   * name in the wave.
   */
  wildcard?: boolean;
  /**
   * Whether the certificate also goes into DSM's own store: true always,
   * false never, and left out wherever DSM is found. Only a Synology has such
   * a store, so everywhere else the default is the unchanged one -- files
   * under `certs/<name>/`.
   */
  dsm?: boolean;
  /** Where DSM keeps its store and how its services are reloaded; overridden by the tests. */
  dsmOptions?: Pick<DsmOptions, "paths" | "run">;
  log?: (message: string) => void;
  /** How long to wait for the CA before giving up. */
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export type IssuedCertificate = CertRecord & CertPaths;

/**
 * What came of asking.
 *
 * `waiting` is the manual mode: the wave has no DNS credential, the server has
 * named the records, and somebody has to create them. Asking again later takes
 * the same order up where it was left, so nothing is lost by stopping here --
 * and stopping is what lets an unattended renewal report the problem instead
 * of hanging on it for an hour.
 */
export type CertResult = { issued: IssuedCertificate } | { waiting: CertChallengeRecord[]; name: string };

const POLL_INTERVAL_MS = 3_000;

/**
 * Asks the control server for a certificate and writes it out.
 *
 * A fresh key every time, renewals included -- and a fresh one again when a
 * parked order is taken up later: a certificate is cheap, and a key that has
 * been on disk for a year through several renewals is the one thing this
 * design was meant to avoid keeping.
 */
export async function issueCertificate(options: IssueOptions): Promise<CertResult> {
  const log = options.log ?? (() => {});
  const client = new ControlClient(options.profile);
  const names = await resolveNames(options);
  // Before anything is asked of the server: the names end up in a request it
  // signs off on and in the path the answer is written to.
  const odd = names.find((candidate) => !isCertName(candidate));
  if (odd !== undefined) throw new Error(`${JSON.stringify(odd)} is not a name a certificate can carry`);
  const name = names[0] as string;

  const key = generateCertificateKey();
  const csr = der.toPem("CERTIFICATE REQUEST", createCsr({ privateKeyPem: key.privateKeyPem, names }));

  log(`asking for a certificate for ${names.join(", ")}`);
  const { orderId } = await client.orderCert(csr, names);

  const deadline = Date.now() + (options.timeoutMs ?? 10 * 60 * 1000);
  const sleep = options.sleep ?? ((ms) => Bun.sleep(ms));
  for (;;) {
    const status = await client.certOrder(orderId);
    if (status.status === "failed") throw new Error(status.error);
    if (status.status === "waiting") return { waiting: status.records, name };
    if (status.status === "issued") {
      const paths = certPaths(options.statePath, name);
      await writeCertificate(paths, key.privateKeyPem, status.chainPem);
      const profileId = profileKey(options.profile);
      const record: CertRecord = {
        name,
        names,
        renewAt: status.renewAt,
        notAfter: status.notAfter,
        ...(options.dsm === undefined ? {} : { dsm: options.dsm }),
      };
      const dsmId = await toDsm(options, status.chainPem, key.privateKeyPem, record, profileId, log);
      if (dsmId) record.dsmId = dsmId;
      await remember(options.statePath, profileId, record);
      log(`${name} is certified until ${status.notAfter}; renewing around ${status.renewAt}`);
      return { issued: { ...record, ...paths } };
    }
    if (Date.now() >= deadline) throw new Error(`the certificate for ${name} was not issued in time`);
    await sleep(POLL_INTERVAL_MS);
  }
}

/**
 * What to ask for: what was named, this device's own name, or the wave's
 * wildcard.
 *
 * The netmap is the source for both the name and the suffix rather than the
 * hostname and a guess: the server may have renamed the device to keep names
 * unique in the wave, and a certificate for a name that is not in the netmap
 * would be useless.
 */
async function resolveNames(options: IssueOptions): Promise<string[]> {
  const asked = options.names ?? [];
  if (asked.length > 0 && !options.wildcard) return asked;

  const profile = options.profile;
  if (!profile.netmapPublicKey) throw new Error("this wave has no pinned key yet — run `wave up` first");
  const signed = await new ControlClient(profile).netmap();
  const netmap = verifyNetmap(signed, profile.netmapPublicKey, profile.nodeKey.publicKey);

  if (!options.wildcard) return [netmap.self.dnsName];
  // The zone's own name comes with it: a machine that fronts the wildcard
  // fronts the apex too, and it is the same reach either way.
  const wildcard = [`*.${netmap.dns.suffix}`, netmap.dns.suffix];
  return [...wildcard, ...asked.filter((name) => !wildcard.includes(name))];
}

async function writeCertificate(paths: CertPaths, keyPem: string, chainPem: string): Promise<void> {
  await mkdir(paths.dir, { recursive: true, mode: 0o700 });
  // The chain is public and something a service has to be able to read; the
  // key is neither, and an existing file keeps its old mode on write.
  await writeFile(paths.chainPath, chainPem, { mode: 0o644 });
  await writeFile(paths.keyPath, keyPem, { mode: 0o600 });
  await chmod(paths.keyPath, 0o600).catch(() => {});
}

/**
 * Hands the certificate to DSM's store when that is wanted, and says how it went.
 *
 * Logged, not thrown: the files under `certs/<name>/` are
 * already written and valid, and a store that could not be written must not
 * make the renewal look like it did not happen. Returns the entry's id -- the
 * one from last time when the store failed, so a later success still finds
 * the same entry instead of adding another.
 */
async function toDsm(
  options: IssueOptions,
  chainPem: string,
  keyPem: string,
  record: CertRecord,
  profileId: string,
  log: (message: string) => void,
): Promise<string | undefined> {
  const previous = findProfile(await loadProfiles(options.statePath), profileId)?.certs.find(
    (entry) => entry.name === record.name,
  );
  if (options.dsm === false) return previous?.dsmId;
  if (options.dsm !== true && !detectDsm(options.dsmOptions?.paths)) return previous?.dsmId;

  try {
    const result = await installInDsm(
      { description: `wave: ${record.name}`, id: previous?.dsmId, keyPem, chainPem },
      { ...options.dsmOptions, log },
    );
    log(
      result.services.length > 0
        ? `${record.name} is in the DSM certificate store (${result.id}) and was updated for ${result.services.join(", ")}`
        : `${record.name} is in the DSM certificate store (${result.id}); ` +
            "assign it to services under Control Panel > Security > Certificate > Settings",
    );
    return result.id;
  } catch (error) {
    log(`could not put ${record.name} into the DSM certificate store: ${describe(error)}`);
    return previous?.dsmId;
  }
}

const describe = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Keeps the record with the profile, so a restart still knows when to renew. */
async function remember(statePath: string, key: string, record: CertRecord): Promise<void> {
  const current = findProfile(await loadProfiles(statePath), key);
  const certs = [...(current?.certs ?? []).filter((entry) => entry.name !== record.name), record];
  await updateProfile(statePath, key, { certs });
}

/** Every name on a certificate, including records written before there were several. */
export const namesOf = (record: CertRecord): string[] =>
  record.names.length > 0 ? record.names : [record.name];

/** The certificates of one profile that have reached their renewal date. */
export function dueCertificates(profile: Profile, now: Date = new Date()): CertRecord[] {
  return (profile.certs ?? []).filter((record) => {
    const when = Date.parse(record.renewAt);
    // An unreadable date is treated as due: a certificate whose renewal window
    // cannot be read is one nobody would otherwise ever renew.
    return Number.isNaN(when) || when <= now.getTime();
  });
}
