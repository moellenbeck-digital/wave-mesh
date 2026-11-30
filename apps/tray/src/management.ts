import {
  type CertificateStatus,
  type ExposedList,
  type LocalServiceView,
  profileKeyOf,
  type Request,
  type Response,
  readNotice,
} from "@wave/ipc";
import type { TrayController } from "./controller.ts";
import { managementWords } from "./management-messages.ts";
import { locale } from "./messages.ts";

export interface ServiceDraft {
  name: string;
  localUrl: string;
  port: string;
}
export interface PierCache {
  list: ExposedList;
  checkedAt: number;
}

/** State belongs to the workflow, never to widgets or the currently selected wave. */
export class ManagementController {
  selected: string | null = null;
  section = 0;
  joiningServer: string | null = null;
  readonly drafts = new Map<string, ServiceDraft>();
  readonly privateDrafts = new Map<string, ServiceDraft>();
  readonly localServices = new Map<string, LocalServiceView[]>();
  readonly piers = new Map<string, PierCache>();
  readonly results = new Map<string, string>();
  readonly resultSections = new Map<string, number>();
  certificates: CertificateStatus[] = [];
  certificatesLoaded = false;
  publicationReview: ({ key: string } & ServiceDraft) | null = null;
  private readonly refreshing = new Map<string, Promise<void>>();
  private lastProfiles: unknown;
  private lastVersion?: string;
  private certificateRevision = 0;
  private readingCertificates?: Promise<Response>;

  constructor(
    readonly tray: TrayController,
    private readonly changed: () => void,
  ) {}

  get profile() {
    return this.tray.status?.profiles.find((p) => profileKeyOf(p) === this.selected);
  }
  supports(feature: string): boolean {
    return this.tray.status?.daemon?.capabilities?.includes(feature) ?? false;
  }
  get joiningProfile() {
    return this.tray.status?.profiles.find(
      (profile) =>
        profile.controlUrl === this.joiningServer &&
        ["starting", "waiting-for-approval"].includes(profile.state),
    );
  }

  sync(): void {
    const version = this.tray.status?.daemon?.version;
    if (version && this.lastVersion && version !== this.lastVersion) this.results.delete("device");
    this.lastVersion = version;
    const profiles = this.tray.status?.profiles ?? [];
    if (!profiles.some((p) => profileKeyOf(p) === this.selected)) {
      this.selected = profiles[0] ? profileKeyOf(profiles[0]) : null;
    }
    const keys = new Set(profiles.map(profileKeyOf));
    if (profiles !== this.lastProfiles) {
      this.lastProfiles = profiles;
      for (const profile of profiles)
        if (profile.localServices) this.localServices.set(profileKeyOf(profile), profile.localServices);
    }
    // Retain drafts through transport outages; remove only when the daemon confirms leaving.
    if (!this.tray.unreachable) {
      for (const key of this.drafts.keys()) if (!keys.has(key)) this.drafts.delete(key);
      for (const key of this.piers.keys()) if (!keys.has(key)) this.piers.delete(key);
      for (const key of this.privateDrafts.keys()) if (!keys.has(key)) this.privateDrafts.delete(key);
      for (const key of this.localServices.keys()) if (!keys.has(key)) this.localServices.delete(key);
    }
  }

  draft(key: string, privateService = false): ServiceDraft {
    const drafts = privateService ? this.privateDrafts : this.drafts;
    let draft = drafts.get(key);
    if (!draft) {
      draft = { name: "", localUrl: "http://localhost:3000", port: "443" };
      drafts.set(key, draft);
    }
    return draft;
  }

  reviewPublication(key: string): void {
    this.publicationReview = { key, ...this.draft(key) };
  }

  /** A confirmation authorizes exactly the reviewed inputs in the current wave. */
  async publishReviewed(key: string): Promise<void> {
    const review = this.publicationReview;
    const pier = this.piers.get(key)?.list;
    if (
      this.selected !== key ||
      this.section !== 2 ||
      review?.key !== key ||
      this.tray.unreachable ||
      this.tray.pending.has(key) ||
      !pier?.allowed ||
      !pier.pier
    )
      return;
    const current = { key, ...this.draft(key) };
    if (
      current.name !== review.name ||
      current.localUrl !== review.localUrl ||
      current.port !== review.port
    ) {
      this.publicationReview = current;
      this.results.set(key, managementWords().reviewChanged);
      this.resultSections.set(key, 2);
      this.changed();
      return;
    }
    // Consume before awaiting, so double clicks cannot reuse a confirmation.
    this.publicationReview = null;
    await this.publish(key, current);
  }

  private message(key: string, response: Response, section = this.section): void {
    const words = managementWords();
    const text =
      response.type === "error"
        ? readNotice(response, locale())
        : response.type === "update"
          ? (readNotice(response, locale()) ?? words.saved)
          : response.type === "cert-waiting"
            ? `${words.waitingDns}\n${response.waiting.records.map((r) => `${r.name} = ${r.value}`).join("\n")}`
            : response.type === "service-probe"
              ? response.state === "reachable"
                ? words.targetReady
                : `${words.targetFailed}: ${response.detail}`
              : words.saved;
    this.results.set(key, text ?? "");
    this.resultSections.set(key, section);
    this.changed();
  }

  async command(
    key: string,
    request: Request,
    timeoutMs = 20_000,
    section = this.section,
  ): Promise<Response> {
    const result = await this.tray.execute(key, request, timeoutMs);
    this.message(key, result, section);
    return result;
  }

  async join(server: string, newWave: boolean): Promise<void> {
    let url: URL;
    try {
      url = new URL(server.trim());
      if (
        !["https:", "http:"].includes(url.protocol) ||
        url.username ||
        url.password ||
        url.search ||
        url.hash
      )
        throw new Error();
    } catch {
      this.results.set("join", managementWords().invalidServer);
      this.resultSections.set("join", 1);
      this.changed();
      return;
    }
    this.joiningServer = url.toString().replace(/\/$/, "");
    await this.command(
      "join",
      { command: "login", controlUrl: url.toString().replace(/\/$/, ""), newWave },
      15 * 60 * 1000,
    );
  }

  /** Explicit refresh only: querying piers can allocate a shared zone on the server. */
  refresh(key: string, section = this.section): Promise<void> {
    const running = this.refreshing.get(key);
    if (running) return running;
    const work = this.load(key, section).finally(() => this.refreshing.delete(key));
    this.refreshing.set(key, work);
    return work;
  }

  private async load(key: string, section: number): Promise<void> {
    const [piers, certs] = await Promise.all([
      this.tray.execute(`${key}:read-pier`, { command: "exposed", controlUrl: key }),
      this.readCertificates(),
    ]);
    if (piers.type === "exposed-list") this.piers.set(key, { list: piers.list, checkedAt: Date.now() });
    else this.message(key, piers, section);
    if (certs.type !== "certs") this.message(key, certs, section);
    this.changed();
  }

  private readCertificates(): Promise<Response> {
    this.readingCertificates ??= (async () => {
      for (;;) {
        const revision = this.certificateRevision;
        const response = await this.tray.execute("read-certificates", { command: "certs" });
        if (revision === this.certificateRevision) {
          if (response.type === "certs") {
            this.certificates = response.certs;
            this.certificatesLoaded = true;
          }
          return response;
        }
        // An issuance finished during this read. Its refresh needs a newer
        // snapshot, even when another wave already had the global read open.
      }
    })().finally(() => {
      this.readingCertificates = undefined;
    });
    return this.readingCertificates;
  }

  private async refreshAfterMutation(key: string, section: number): Promise<void> {
    await this.refreshing.get(key);
    await this.refresh(key, section);
  }

  async publish(key: string, draft: ServiceDraft): Promise<void> {
    if (this.tray.pending.has(key)) return;
    const port = Number(draft.port);
    if (!/^\d+$/.test(draft.port) || !Number.isInteger(port) || port < 1 || port > 65535) {
      this.results.set(key, managementWords().invalidPort);
      this.resultSections.set(key, 2);
      this.changed();
      return;
    }
    // Capture every input before the first await: navigation must never redirect a mutation.
    const result = await this.command(key, {
      command: "expose",
      controlUrl: key,
      name: draft.name.trim(),
      localUrl: draft.localUrl.trim(),
      port,
    });
    if (result.type !== "exposed") return;
    // A claim without a certificate is a durable partial success. Never hide it
    // by rolling it back, and always refresh it even when issuing fails.
    if (
      ["no-certificate", "certificate-expired", "tunnel-down", "no-address"].includes(result.exposed.state)
    ) {
      await this.command(
        key,
        { command: "cert", controlUrl: key, names: [result.exposed.dnsName] },
        15 * 60 * 1000,
        2,
      );
      this.certificateRevision++;
    }
    await this.refreshAfterMutation(key, 2);
  }

  async certificate(key: string, name: string): Promise<void> {
    const section = this.section;
    await this.command(
      key,
      { command: "cert", controlUrl: key, ...(name.trim() ? { names: [name.trim()] } : {}) },
      15 * 60 * 1000,
    );
    this.certificateRevision++;
    await this.refreshAfterMutation(key, section);
  }

  async remove(key: string, name: string): Promise<void> {
    const result = await this.command(key, { command: "unexpose", controlUrl: key, name });
    if (result.type === "exposed") this.results.set(key, managementWords().removed);
    await this.refreshAfterMutation(key, 2);
  }

  async serve(key: string, name: string, localUrl?: string): Promise<void> {
    const response = await this.command(
      key,
      localUrl === undefined
        ? { command: "unserve", controlUrl: key, name }
        : { command: "serve", controlUrl: key, name, localUrl },
    );
    if (response.type === "local-services") this.localServices.set(key, response.services);
    this.changed();
  }

  async refreshLocal(key: string): Promise<void> {
    const response = await this.command(`${key}:read-local`, { command: "local-services", controlUrl: key });
    if (response.type === "local-services") this.localServices.set(key, response.services);
    else this.message(key, response, 4);
    this.changed();
  }

  async refreshDevice(): Promise<void> {
    const response = await this.command("device", { command: "status" });
    if (response.type === "status") this.tray.accept(response.status);
  }

  certificatesFor(key: string): CertificateStatus[] {
    const profile = this.tray.status?.profiles.find((p) => profileKeyOf(p) === key);
    if (!profile) return [];
    const sameServer = this.tray.status?.profiles.filter((p) => p.controlUrl === profile.controlUrl).length;
    return this.certificates.filter((cert) =>
      cert.profileId ? cert.profileId === key : sameServer === 1 && cert.controlUrl === profile.controlUrl,
    );
  }
}
