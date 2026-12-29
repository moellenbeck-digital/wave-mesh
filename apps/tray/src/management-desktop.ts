import { profileKeyOf, profileName, readNotice, receiveBlock } from "@wave/ipc";
import { diagnosticView, summarizeEvents } from "./diagnostics-view.ts";
import type { ManagementController } from "./management.ts";
import { managementWords } from "./management-messages.ts";
import { directoryRows } from "./management-view.ts";
import { locale, t } from "./messages.ts";

export interface DesktopControl {
  id: string;
  kind: "label" | "button" | "check" | "edit" | "text" | "choice" | "list";
  text: string;
  items?: { key: string; text: string }[];
  value?: string;
  enabled?: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Width of the sidebar; everything left of it is navigation. */
export const SIDEBAR = 240;
/** Space between the sidebar and the work area, and the work area's right margin. */
const GUTTER = 28;
/** Height of a single-line control, and the space between two rows. */
const ROW = 34,
  GAP = 12;
/** Width of a field's label column, gap included. */
const LABEL = 212;
/** Where the page body starts below the wave header and the page heading. */
export const BODY = 204;

/** Native-host presentation state. No HWND, browser API or transport of its own. */
export class DesktopManagement {
  query = "";
  mode: "services" | "devices" = "services";
  row = "";
  readonly expanded = new Set<string>();
  server = "https://";
  newWave = false;
  certificateName = "";
  channel: "stable" | "insiders" | "develop" | null = null;
  autoUpdate = false;
  private updateEdited = false;
  private context = "";
  private confirmation = "";
  raw = false;
  constructor(
    readonly model: ManagementController,
    private readonly openUrl: (url: string) => void,
    private readonly copy: (text: string) => void,
    private readonly platform: NodeJS.Platform = "win32",
  ) {}

  private contextChanged(): void {
    const context = `${this.model.selected}/${this.model.section}`;
    if (context === this.context) return;
    this.context = context;
    this.confirmation = "";
    this.model.publicationReview = null;
    this.row = "";
    this.certificateName = "";
  }

  controls(width: number, height: number): DesktopControl[] {
    this.model.sync();
    this.contextChanged();
    const m = this.model,
      p = m.profile,
      key = m.selected;
    const words = managementWords(this.platform);
    const controls: DesktopControl[] = [];
    const add = (
      id: string,
      kind: DesktopControl["kind"],
      text: string,
      x: number,
      y: number,
      w: number,
      h = ROW,
      extra: Partial<DesktopControl> = {},
    ): void => {
      controls.push({ id, kind, text, x, y, w, h, ...extra });
    };
    // One grid for every page: the sidebar, a gutter to the work area, rows of
    // ROW points and GAP between them — the measures the GTK and AppKit windows
    // get from their toolkits. Windows places every control itself, so without
    // this grid its controls sat edge to edge.
    const x = SIDEBAR + GUTTER,
      w = Math.max(500, width - x - GUTTER);
    const available = !m.tray.unreachable;
    const writable = available && !!key && !m.tray.pending.has(key);
    const nav = [0, 4, 6, 5];
    add("brand", "label", "wavemesh", 24, 24, 192, 36);
    nav.forEach((section, i) => {
      add(`nav:${section}`, "check", words.navigation[i] ?? "", 16, 84 + i * 46, 208, 40, {
        // Sub-pages keep their parent marked: details belong to the directory.
        value: String(
          section === m.section ||
            (section === 4 && [2, 3].includes(m.section)) ||
            (section === 0 && m.section === 7),
        ),
      });
    });
    add("nav:1", "button", words.addWave, 16, 84 + nav.length * 46 + 16, 208, 40);
    let y: number;
    if (m.section !== 5) {
      add("wave-label", "label", words.wave, x, 24, 92, ROW);
      add("wave", "choice", words.wave, x + 100, 24, w - 100, ROW, {
        items: (m.tray.status?.profiles ?? []).map((p) => ({ key: profileKeyOf(p), text: profileName(p) })),
        value: key ?? "",
      });
      add(
        "connection",
        "label",
        m.tray.unreachable
          ? words.stale
          : p
            ? `${words.tunnelStates[p.state]} · ${p.self?.ipv4 ?? ""}`
            : words.empty,
        x,
        66,
        w,
        26,
      );
      add("toggle", "button", p?.state === "up" ? words.disconnect : words.connect, x, 100, 150, ROW, {
        enabled: writable,
      });
      add("nav:7", "button", words.details, x + 150 + GAP, 100, 220, ROW, { enabled: !!key });
      add("refresh", "button", words.refresh, x + w - 150, 100, 150, ROW, { enabled: available });
      // GTK sets its own title label; this one is for hosts that place controls.
      const headings: Record<number, string> = {
        0: words.navigation[0] ?? "",
        1: words.addWave,
        2: m.publicationReview ? words.publishReview : (words.navigation[1] ?? ""),
        3: words.certificates,
        4: words.navigation[1] ?? "",
        6: words.navigation[2] ?? "",
        7: words.details,
      };
      add("heading", "label", headings[m.section] ?? "", x, 156, w, 32);
      y = BODY;
    } else {
      add("settings-title", "label", words.navigation[3] ?? "", x, 24, w - 150 - GAP, ROW);
      add("refresh", "button", words.refresh, x + w - 150, 24, 150, ROW, { enabled: available });
      y = 82;
    }
    const resultKey = m.section === 1 ? "join" : m.section === 5 ? "device" : key;
    const result = resultKey && m.resultSections.get(resultKey) === m.section ? m.results.get(resultKey) : "";
    // Feedback takes room only while there is some: an empty box at the foot of
    // every page reads as a broken control.
    if (result) add("result", "text", result, x, height - 24 - 58, w, 58);
    const bottom = height - (result ? 24 + 58 + GAP : 24);
    const label = (id: string, text: string, h = 42) => {
      add(id, "label", text, x, y, w, h);
      y += h + GAP;
    };
    const field = (id: string, text: string, value: string) => {
      add(`${id}-label`, "label", text, x, y, LABEL - GAP, ROW);
      add(id, "edit", value, x + LABEL, y, w - LABEL, ROW);
      y += ROW + GAP;
    };
    const button = (id: string, text: string, enabled = writable) => {
      add(id, "button", text, x, y, w, ROW, { enabled });
      y += ROW + GAP;
    };
    const checkbox = (id: string, text: string, checked: boolean) => {
      add(id, "check", text, x, y, w, ROW, { enabled: available, value: String(checked) });
      y += ROW + GAP;
    };
    if (m.section === 1) {
      label("join-help", words.joinHelp, 54);
      field("server", words.server, this.server);
      checkbox("new-wave", words.newWave, this.newWave);
      button("join", words.join, available && !m.tray.pending.has("join"));
      if (m.joiningProfile) {
        button("cancel-join", words.cancel, available);
        button("approval", words.approval, !!m.joiningProfile.authUrl);
      }
      return controls;
    }
    if (m.section === 5) {
      const update = m.tray.status?.daemon?.update;
      if (!this.updateEdited) {
        this.channel = ["stable", "insiders", "develop"].includes(update?.wish ?? "")
          ? (update?.wish as typeof this.channel)
          : null;
        this.autoUpdate = update?.autoUpdate ?? false;
      }
      label(
        "version",
        `${words.currentVersion}: ${m.tray.status?.daemon?.version ?? words.unavailableValue}`,
      );
      label("update-help", words.updateHelp, 72);
      if (!update) {
        label("no-updater", words.noUpdater, 60);
        return controls;
      }
      label(
        "offer",
        `${words.availableVersion}: ${update.available ?? words.none}\n${readNotice(update, locale()) ?? ""}`,
        60,
      );
      add("channel-label", "label", words.updateChannel, x, y, LABEL - GAP, ROW);
      add("channel", "choice", words.updateChannel, x + LABEL, y, w - LABEL, ROW, {
        items: ["", "stable", "insiders", "develop"].map((key) => ({
          key,
          text: key || words.serverDefault,
        })),
        value: this.channel ?? "",
      });
      y += ROW + GAP;
      checkbox("auto", words.autoUpdate, this.autoUpdate);
      button("save-update", words.saveUpdate, available && !m.tray.pending.has("device"));
      button(
        "install",
        words.installUpdate,
        available && !!update.available && update.state !== "installing" && !m.tray.pending.has("device"),
      );
      return controls;
    }
    if (!p || !key) {
      label("empty", words.empty, 80);
      return controls;
    }
    if (m.section === 0) {
      const half = (w - GAP) / 2;
      add("mode-services", "check", words.services, x, y, half, ROW, {
        value: String(this.mode === "services"),
      });
      add("mode-devices", "check", words.devices, x + half + GAP, y, half, ROW, {
        value: String(this.mode === "devices"),
      });
      y += ROW + GAP;
      field("search", words.search, this.query);
      const rows = this.rows();
      if (!rows.some((r) => r.key === this.row)) this.row = rows[0]?.key ?? "";
      label("scope", words.serviceHint, 22);
      // Below the list: its detail (64), the two actions (ROW) and two gaps.
      const listHeight = Math.max(100, bottom - y - (GAP + 64 + GAP + ROW));
      add(
        "directory",
        "list",
        this.mode === "services" ? words.services : words.devices,
        x,
        y,
        w,
        listHeight,
        {
          items: rows.map((r) => ({ key: r.key, text: `${r.title} · ${r.status} · ${r.host ?? ""}` })),
          value: this.row,
        },
      );
      y += listHeight + GAP;
      const selected = rows.find((r) => r.key === this.row);
      add(
        "row-detail",
        "text",
        selected?.detail ??
          (this.query ? words.noMatches : this.mode === "services" ? words.noServices : words.noDevices),
        x,
        y,
        w,
        64,
      );
      y += 64 + GAP;
      add("open", "button", selected?.deviceKey ? words.services : words.openService, x, y, half, ROW, {
        enabled: !!(selected?.url || selected?.deviceKey),
      });
      add("copy", "button", words.copy, x + half + GAP, y, half, ROW, { enabled: !!selected?.copy });
    } else if (m.section === 7) {
      label("details-heading", words.deviceIdentity, 26);
      add(
        "identity",
        "text",
        [
          [words.wave, profileName(p)],
          [words.server, p.controlUrl],
          [words.deviceName, p.self?.hostname],
          [words.dnsName, p.self?.dnsName],
          [words.ipv4, p.self?.ipv4],
          [words.ipv6, p.self?.ipv6],
        ]
          .map(([label, value]) => `${label}: ${value || words.unavailableValue}`)
          .join("\r\n"),
        x,
        y,
        w,
        172,
      );
      y += 172 + GAP;
      button("control", words.openControl, true);
      label("leave-help", words.leaveHelp, 60);
      button("leave", this.confirmation === "leave" ? words.confirmLeave : words.leave);
      if (this.confirmation) button("cancel-confirm", words.dismiss, true);
    } else if (m.section === 6) {
      const diag = diagnosticView(p, {
        unavailable: !available,
        receivedAt: m.tray.receivedAt,
        version: m.tray.status?.daemon?.version,
      });
      // First, because the tray menu leads here for exactly this.
      const block = available ? receiveBlock(m.tray.status) : null;
      if (block) {
        label("receive-blocked", t().receiveBlockedWhy(block.tool), 44);
        add("receive-command", "text", block.command, x, y, w, 60);
        y += 60 + GAP;
        add("copy-receive-command", "button", words.copyCommand, x + w - 240, y, 240, ROW);
        y += ROW + GAP;
      }
      label("diag-heading", words.diagnosticSummary, 26);
      add("summary", "text", diag.rows.map((r) => r.join(": ")).join("\r\n"), x, y, w, 134);
      y += 134 + GAP;
      label("diag-scope", words.diagnosticScope, 44);
      add("raw", "check", words.rawEvents, x, y, w - 240 - GAP, ROW, { value: String(this.raw) });
      add("copy-diagnostics", "button", words.copyDiagnostics, x + w - 240, y, 240, ROW);
      y += ROW + GAP;
      add(
        "events",
        "text",
        (this.raw ? diag.events : summarizeEvents(diag.events)).join("\r\n") || words.noEvents,
        x,
        y,
        w,
        Math.max(80, bottom - y),
      );
    } else {
      const third = (w - 2 * GAP) / 3;
      [4, 2, 3].forEach((section, i) => {
        // A segment: it shows which of the three tasks is open.
        add(
          `share:${section}`,
          "check",
          [words.privateTab, words.publicTab, words.certificates][i] ?? "",
          x + i * (third + GAP),
          y,
          third,
          ROW,
          { value: String(section === m.section) },
        );
      });
      y += ROW + GAP;
      if (m.section === 3) {
        label("cert-help", words.certHelp, 60);
        field("certificate", words.certificate, this.certificateName);
        button("certificate-request", words.repair);
        add(
          "certificates",
          "text",
          m
            .certificatesFor(key)
            .map((c) => `${c.name}\r\n${c.notAfter}\r\n${c.chainPath}`)
            .join("\r\n\r\n") || (m.certificatesLoaded ? words.noCertificates : words.certificatesNotLoaded),
          x,
          y,
          w,
          Math.max(100, bottom - y),
        );
      } else {
        const privateService = m.section === 4;
        const supported = !privateService || m.supports("private-services");
        const draft = m.draft(key, privateService);
        const pier = m.piers.get(key)?.list;
        label(
          "sharing-help",
          privateService ? (supported ? words.privateHelp : words.updateRequired) : words.publicHelp,
          72,
        );
        const items = privateService
          ? (m.localServices.get(key) ?? []).map((s) => ({
              key: s.name,
              text: `${s.name} · ${words.privateState[s.state]}`,
            }))
          : (pier?.names ?? []).map((s) => ({ key: s.name, text: `${s.name} · ${words.state[s.state]}` }));
        add("service-select", "choice", words.selected, x, y, w, ROW, {
          items: [{ key: "", text: words.newService }, ...items],
          value: this.row,
        });
        y += ROW + GAP;
        field("name", words.name, draft.name);
        field("target", words.target, draft.localUrl);
        if (!privateService) field("port", words.port, draft.port);
        if (privateService) button("save-private", words.savePrivate, writable && supported);
        else {
          if (!pier) button("load-pier", words.checkPier);
          else if (!pier.allowed || !pier.pier)
            label("pier-problem", !pier.allowed ? words.notAllowed : words.noPier, 48);
          if (m.publicationReview) {
            label(
              "review-summary",
              `${words.publicAudience}\n${words.publicAddress}: https://${draft.name}.${pier?.zone ?? ""}\n${draft.localUrl} → ${draft.port}`,
              72,
            );
            button("publish", words.publish, writable && !!pier?.allowed && !!pier.pier);
            button("cancel-review", words.dismiss, true);
          } else button("review", words.reviewPublish, writable && !!pier?.allowed && !!pier.pier);
        }
        if (this.row && !m.publicationReview) {
          const service = privateService
            ? m.localServices.get(key)?.find((s) => s.name === this.row)
            : pier?.names.find((s) => s.name === this.row);
          const url = service && "dnsName" in service ? `https://${service.dnsName}` : service?.url;
          add("service-address", "text", [url, service?.detail].filter(Boolean).join("\n"), x, y, w, 58);
          y += 58 + GAP;
          const half = (w - GAP) / 2;
          add("open-own-service", "button", words.openService, x, y, half, ROW, { enabled: !!url });
          if (!privateService)
            add("repair-service", "button", words.repair, x + half + GAP, y, half, ROW, {
              enabled: writable,
            });
          y += ROW + GAP;
          button(
            "remove",
            this.confirmation === "remove"
              ? privateService
                ? words.confirmPrivate
                : words.confirmRemove
              : privateService
                ? words.removePrivate
                : words.remove,
          );
          if (this.confirmation) button("cancel-confirm", words.dismiss, true);
          if (m.supports("service-probe")) button("probe", words.probe);
        }
      }
    }
    return controls;
  }

  private rows() {
    return directoryRows(
      this.model.profile,
      this.mode,
      this.query,
      this.expanded,
      !!this.model.tray.unreachable,
    );
  }

  change(id: string, value: string): void {
    const m = this.model;
    if (id === "wave") {
      m.selected = value || null;
      this.contextChanged();
    }
    if (id === "search") this.query = value;
    if (id === "server") this.server = value;
    if (id === "certificate") this.certificateName = value;
    if (id === "channel") {
      this.channel = ["stable", "insiders", "develop"].includes(value)
        ? (value as typeof this.channel)
        : null;
      this.updateEdited = true;
    }
    if (id === "directory") this.row = value;
    if (m.selected && ["name", "target", "port"].includes(id)) {
      const draft = m.draft(m.selected, m.section === 4);
      if (id === "name") draft.name = value;
      if (id === "target") draft.localUrl = value;
      if (id === "port") draft.port = value;
    }
    if (id === "service-select" && m.selected) {
      this.row = value;
      this.confirmation = "";
      m.publicationReview = null;
      const service =
        m.section === 4
          ? m.localServices.get(m.selected)?.find((s) => s.name === value)
          : m.piers.get(m.selected)?.list.names.find((s) => s.name === value);
      Object.assign(m.draft(m.selected, m.section === 4), {
        name: service?.name ?? "",
        localUrl: service?.localUrl ?? "http://localhost:3000",
        port: service && "port" in service ? String(service.port) : "443",
      });
    }
  }

  async activate(id: string): Promise<void> {
    this.contextChanged();
    const m = this.model,
      key = m.selected;
    if (id.startsWith("nav:") || id.startsWith("share:")) {
      m.section = Number(id.split(":")[1]);
      this.contextChanged();
      return;
    }
    if (id === "mode-services" || id === "mode-devices") {
      this.mode = id === "mode-services" ? "services" : "devices";
      this.row = "";
      return;
    }
    if (id === "cancel-confirm") {
      this.confirmation = "";
      return;
    }
    if (id === "cancel-review") {
      m.publicationReview = null;
      return;
    }
    if (id === "raw") {
      this.raw = !this.raw;
      return;
    }
    if (id === "new-wave") {
      this.newWave = !this.newWave;
      return;
    }
    if (id === "auto") {
      this.autoUpdate = !this.autoUpdate;
      this.updateEdited = true;
      return;
    }
    if (id === "open" || id === "copy") {
      const row = this.rows().find((r) => r.key === this.row);
      if (id === "copy" && row?.copy) this.copy(row.copy);
      if (id === "open" && row?.url) this.openUrl(row.url);
      if (id === "open" && row?.deviceKey) {
        if (this.expanded.has(row.deviceKey)) this.expanded.delete(row.deviceKey);
        else this.expanded.add(row.deviceKey);
      }
      return;
    }
    if (id === "control" && m.profile) {
      this.openUrl(m.profile.controlUrl);
      return;
    }
    if (id === "open-own-service" && key) {
      const privateService = m.localServices.get(key)?.find((s) => s.name === this.row);
      const publicService = m.piers.get(key)?.list.names.find((s) => s.name === this.row);
      const url =
        m.section === 4 ? privateService?.url : publicService ? `https://${publicService.dnsName}` : null;
      if (url && /^https?:\/\//i.test(url)) this.openUrl(url);
      return;
    }
    if (id === "approval" && m.joiningProfile?.authUrl) {
      this.openUrl(m.joiningProfile.authUrl);
      return;
    }
    if (id === "copy-receive-command") {
      const block = receiveBlock(m.tray.status);
      if (block) this.copy(block.command);
      return;
    }
    if (id === "copy-diagnostics") {
      this.copy(
        diagnosticView(m.profile, {
          unavailable: !!m.tray.unreachable,
          receivedAt: m.tray.receivedAt,
          version: m.tray.status?.daemon?.version,
        }).report,
      );
      return;
    }
    if (m.tray.unreachable) return;
    if (id === "join") {
      await m.join(this.server, this.newWave);
      return;
    }
    if (id === "cancel-join" && m.joiningProfile) {
      const joining = profileKeyOf(m.joiningProfile);
      await m.command(`${joining}:cancel`, { command: "down", controlUrl: joining });
      return;
    }
    if (id === "save-update") {
      await m.command("device", { command: "update", channel: this.channel, autoUpdate: this.autoUpdate });
      this.updateEdited = false;
      return;
    }
    if (id === "install") {
      await m.command("device", { command: "update", install: true }, 15 * 60_000);
      return;
    }
    if (id === "refresh" && [0, 5, 6, 7].includes(m.section)) {
      await m.refreshDevice();
      return;
    }
    if (!key) return;
    if (id === "refresh") {
      await (m.section === 4 ? m.refreshLocal(key) : m.refresh(key));
      return;
    }
    if (id === "load-pier") {
      await m.refresh(key);
      return;
    }
    if (m.tray.pending.has(key)) return;
    const draft = m.draft(key, m.section === 4);
    if (id === "toggle")
      await m.command(
        key,
        { command: m.profile?.state === "up" ? "down" : "up", controlUrl: key },
        15 * 60_000,
      );
    if (id === "review") m.reviewPublication(key);
    if (id === "publish") await m.publishReviewed(key);
    if (id === "certificate-request") await m.certificate(key, this.certificateName);
    if (id === "repair-service") {
      const service = m.piers.get(key)?.list.names.find((s) => s.name === this.row);
      if (service) await m.certificate(key, service.dnsName);
    }
    if (id === "save-private" && m.supports("private-services"))
      await m.serve(key, draft.name, draft.localUrl);
    if (id === "probe" && this.row && m.supports("service-probe"))
      await m.command(key, {
        command: "probe-service",
        controlUrl: key,
        name: this.row,
        scope: m.section === 4 ? "private" : "public",
      });
    if (id === "leave" || (id === "remove" && this.row)) {
      if (this.confirmation !== id) {
        this.confirmation = id;
        return;
      }
      this.confirmation = "";
      if (id === "leave") await m.command(key, { command: "logout", controlUrl: key });
      else if (m.section === 4) await m.serve(key, this.row);
      else await m.remove(key, this.row);
    }
    // Feedback comes from the shared command result, not an optimistic success label.
  }
}
