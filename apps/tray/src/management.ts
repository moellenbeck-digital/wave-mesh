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

/** An open form. While there is none, a sharing page shows its list. */
export interface Editor {
  key: string;
  /** The entry being changed; null while a new one is being added. */
  original: string | null;
  draft: ServiceDraft;
}
const PUBLIC = 2,
  CERTIFICATES = 3,
  PRIVATE = 4;

/** Pages of the management window: the two directories, one list each. */
export const DEVICES = 0;
export const SERVICES = 8;

export interface NavigationEntry {
  text: string;
  /** The page it opens. */
  section: number;
  /** Heads the entries below it: opens the first of them and is never marked itself. */
  group?: boolean;
  /** Belongs to the group above it. */
  nested?: boolean;
}

/** The sidebar, the same on all three desktops. Titles of pages come from here too. */
export function navigationEntries(words: ReturnType<typeof managementWords>): NavigationEntry[] {
  const [devices = "", services = "", sharing = "", diagnostics = "", settings = ""] = words.navigation;
  return [
    { text: devices, section: DEVICES },
    { text: services, section: SERVICES },
    { text: sharing, section: 4, group: true },
    { text: words.privateTab, section: 4, nested: true },
    { text: words.publicTab, section: 2, nested: true },
    { text: words.certificates, section: 3, nested: true },
    { text: diagnostics, section: 6 },
    { text: settings, section: 5 },
  ];
}

/** State belongs to the workflow, never to widgets or the currently selected wave. */
export class ManagementController {
  selected: string | null = null;
  private page: number = DEVICES;
  /** The directory last open: connection details are a page below it. */
  directory: typeof DEVICES | typeof SERVICES = DEVICES;
  joiningServer: string | null = null;
  /** One form per wave and page, so it survives navigation and status pushes. */
  private readonly editors = new Map<string, Editor>();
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

  get section(): number {
    return this.page;
  }
  set section(value: number) {
    this.page = value;
    if (value === DEVICES || value === SERVICES) this.directory = value;
  }
  /** The sidebar page the current one belongs to; joining has none. */
  get navigationPage(): number {
    return this.page === 7 ? this.directory : this.page;
  }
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
      for (const [id, editor] of this.editors) if (!keys.has(editor.key)) this.editors.delete(id);
      for (const key of this.piers.keys()) if (!keys.has(key)) this.piers.delete(key);
      for (const key of this.localServices.keys()) if (!keys.has(key)) this.localServices.delete(key);
    }
  }

  editor(key: string | null, section = this.section): Editor | undefined {
    return key ? this.editors.get(`${section}/${key}`) : undefined;
  }

  /** Opens an empty form. */
  startNew(key: string, section = this.section): Editor {
    return this.openEditor(key, section, null, { name: "", localUrl: "http://localhost:3000", port: "443" });
  }

  /** Opens an existing service with its current values. Its name is its identity and stays. */
  startEdit(key: string, name: string, section = this.section): Editor | undefined {
    const local = section === PRIVATE ? this.localServices.get(key)?.find((s) => s.name === name) : undefined;
    const exposed =
      section === PUBLIC ? this.piers.get(key)?.list.names.find((s) => s.name === name) : undefined;
    if (!local && !exposed) return undefined;
    return this.openEditor(key, section, name, {
      name,
      localUrl: (local ?? exposed)?.localUrl ?? "",
      port: String(exposed?.port ?? 443),
    });
  }

  private openEditor(key: string, section: number, original: string | null, draft: ServiceDraft): Editor {
    this.publicationReview = null;
    this.clearResult(key, section);
    const editor = { key, original, draft };
    this.editors.set(`${section}/${key}`, editor);
    return editor;
  }

  closeEditor(key: string, section = this.section): void {
    this.publicationReview = null;
    this.clearResult(key, section);
    this.editors.delete(`${section}/${key}`);
  }

  private clearResult(key: string, section: number): void {
    if (this.resultSections.get(key) === section) this.results.delete(key);
  }

  /** After a success the form is done with, unless something was typed since it was sent. */
  private finishEditor(key: string, section: number, sent: Partial<ServiceDraft>): void {
    const draft = this.editor(key, section)?.draft;
    if (!draft) return;
    if (Object.entries(sent).every(([field, value]) => draft[field as keyof ServiceDraft] === value))
      this.editors.delete(`${section}/${key}`);
  }

  draft(key: string, privateService = false): ServiceDraft {
    const section = privateService ? PRIVATE : PUBLIC;
    return (this.editor(key, section) ?? this.startNew(key, section)).draft;
  }

  /** The daemon replaces an entry of the same name; adding must not do that silently. */
  private refuseDuplicate(key: string, section: number, names: string[]): boolean {
    const editor = this.editor(key, section);
    const name = editor?.draft.name.trim().toLowerCase();
    if (!editor || editor.original !== null || !name || !names.includes(name)) return false;
    this.results.set(key, managementWords().nameExists(name));
    this.resultSections.set(key, section);
    this.changed();
    return true;
  }

  reviewPublication(key: string): void {
    const names = this.piers.get(key)?.list.names ?? [];
    if (
      this.refuseDuplicate(
        key,
        PUBLIC,
        names.flatMap((n) => [n.name, n.dnsName]),
      )
    )
      return;
    this.clearResult(key, PUBLIC);
    this.publicationReview = { key, ...this.draft(key) };
  }

  /** Adds or changes the private service in the open form. */
  async savePrivate(key: string): Promise<void> {
    const names = (this.localServices.get(key) ?? []).map((s) => s.name);
    if (this.refuseDuplicate(key, PRIVATE, names)) return;
    const { name, localUrl } = this.draft(key, true);
    await this.serve(key, name, localUrl);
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

  /** Whether the join went through, so that the form can be emptied. */
  async join(server: string, newWave: boolean): Promise<boolean> {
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
      return false;
    }
    this.joiningServer = url.toString().replace(/\/$/, "");
    const response = await this.command(
      "join",
      { command: "login", controlUrl: url.toString().replace(/\/$/, ""), newWave },
      15 * 60 * 1000,
    );
    return response.type !== "error";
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
    // Named one by one: a reviewed draft also carries the wave it was reviewed for.
    const sent = { name: draft.name, localUrl: draft.localUrl, port: draft.port };
    const result = await this.command(key, {
      command: "expose",
      controlUrl: key,
      name: draft.name.trim(),
      localUrl: draft.localUrl.trim(),
      port,
    });
    if (result.type !== "exposed") return;
    // The name is claimed: whatever the certificate does next, the form is done.
    this.finishEditor(key, PUBLIC, sent);
    this.changed();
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
    const response = await this.command(
      key,
      { command: "cert", controlUrl: key, ...(name.trim() ? { names: [name.trim()] } : {}) },
      15 * 60 * 1000,
    );
    // Waiting for DNS records is not done: the same name is requested again.
    if (section === CERTIFICATES && response.type === "certs") this.finishEditor(key, section, { name });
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
    if (response.type === "local-services") {
      this.localServices.set(key, response.services);
      if (localUrl !== undefined) this.finishEditor(key, PRIVATE, { name, localUrl });
    }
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
