import { profileKeyOf, profileName, readNotice } from "@wave/ipc";
import { diagnosticView, summarizeEvents } from "./diagnostics-view.ts";
import type { ManagementController } from "./management.ts";
import { managementWords } from "./management-messages.ts";
import { directoryRows } from "./management-view.ts";
import { locale } from "./messages.ts";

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
      h = 30,
      extra: Partial<DesktopControl> = {},
    ): void => {
      controls.push({ id, kind, text, x, y, w, h, ...extra });
    };
    const x = 240,
      w = Math.max(500, width - x - 24);
    const available = !m.tray.unreachable;
    const writable = available && !!key && !m.tray.pending.has(key);
    const nav = [0, 4, 6, 5];
    add("brand", "label", "wavemesh", 20, 20, 200, 36);
    nav.forEach((section, i) => {
      add(`nav:${section}`, "check", words.navigation[i] ?? "", 16, 76 + i * 46, 204, 38, {
        value: String(section === m.section || (section === 4 && [2, 3].includes(m.section))),
      });
    });
    add("nav:1", "button", words.addWave, 16, 280, 204, 38);
    if (m.section !== 5) {
      add("wave-label", "label", words.wave, x, 16, 90);
      add("wave", "choice", words.wave, x + 92, 12, w - 92, 32, {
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
        56,
        w,
        44,
      );
      add("toggle", "button", p?.state === "up" ? words.disconnect : words.connect, x, 104, 130, 32, {
        enabled: writable,
      });
      add("nav:7", "button", words.details, x + 142, 104, 220, 32, { enabled: !!key });
    } else {
      add("settings-title", "label", words.navigation[3] ?? "", x, 16, w, 36);
    }
    add("refresh", "button", words.refresh, x + w - 128, 104, 128, 32, { enabled: available });
    const resultKey = m.section === 1 ? "join" : m.section === 5 ? "device" : key;
    const result = resultKey && m.resultSections.get(resultKey) === m.section ? m.results.get(resultKey) : "";
    add("result", "text", result ?? "", x, height - 78, w, 58);
    let y = 154;
    const label = (id: string, text: string, h = 42) => {
      add(id, "label", text, x, y, w, h);
      y += h + 8;
    };
    const field = (id: string, text: string, value: string) => {
      add(`${id}-label`, "label", text, x, y + 3, 160);
      add(id, "edit", value, x + 168, y, w - 168, 30);
      y += 40;
    };
    const button = (id: string, text: string, enabled = writable) => {
      add(id, "button", text, x, y, w, 32, { enabled });
      y += 40;
    };
    const checkbox = (id: string, text: string, checked: boolean) => {
      add(id, "check", text, x, y, w, 32, { enabled: available, value: String(checked) });
      y += 40;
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
      add("channel-label", "label", words.updateChannel, x, y, 180);
      add("channel", "choice", words.updateChannel, x + 188, y, w - 188, 30, {
        items: ["", "stable", "insiders", "develop"].map((key) => ({
          key,
          text: key || words.serverDefault,
        })),
        value: this.channel ?? "",
      });
      y += 40;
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
      add("mode-services", "check", words.services, x, y, w / 2 - 4, 30, {
        value: String(this.mode === "services"),
      });
      add("mode-devices", "check", words.devices, x + w / 2 + 4, y, w / 2 - 4, 30, {
        value: String(this.mode === "devices"),
      });
      y += 40;
      field("search", words.search, this.query);
      const rows = this.rows();
      if (!rows.some((r) => r.key === this.row)) this.row = rows[0]?.key ?? "";
      label("scope", words.serviceHint, 42);
      const listHeight = Math.max(100, height - y - 252);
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
      y += listHeight + 8;
      const selected = rows.find((r) => r.key === this.row);
      add(
        "row-detail",
        "text",
        selected?.detail ??
          (this.query ? words.noMatches : this.mode === "services" ? words.noServices : words.noDevices),
        x,
        y,
        w,
        82,
      );
      y += 90;
      add("open", "button", selected?.deviceKey ? words.services : words.openService, x, y, 220, 32, {
        enabled: !!(selected?.url || selected?.deviceKey),
      });
      add("copy", "button", words.copy, x + 232, y, 130, 32, { enabled: !!selected?.copy });
    } else if (m.section === 7) {
      label("details-heading", words.deviceIdentity);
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
        180,
      );
      y += 192;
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
      label("diag-heading", words.diagnosticSummary);
      add("summary", "text", diag.rows.map((r) => r.join(": ")).join("\r\n"), x, y, w, 134);
      y += 142;
      label("diag-scope", words.diagnosticScope, 56);
      add("raw", "check", words.rawEvents, x, y, w - 224, 32, { value: String(this.raw) });
      add("copy-diagnostics", "button", words.copyDiagnostics, x + w - 212, y, 212, 32);
      y += 42;
      add(
        "events",
        "text",
        (this.raw ? diag.events : summarizeEvents(diag.events)).join("\r\n") || words.noEvents,
        x,
        y,
        w,
        Math.max(80, height - y - 96),
      );
    } else {
      [4, 2, 3].forEach((section, i) => {
        add(
          `share:${section}`,
          "button",
          [words.privateTab, words.publicTab, words.certificates][i] ?? "",
          x + (i * w) / 3,
          y,
          w / 3 - 6,
        );
      });
      y += 42;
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
          Math.max(100, height - y - 96),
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
        add("service-select", "choice", words.selected, x, y, w, 30, {
          items: [{ key: "", text: words.newService }, ...items],
          value: this.row,
        });
        y += 40;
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
          add("service-address", "text", [url, service?.detail].filter(Boolean).join("\n"), x, y, w, 46);
          y += 54;
          add("open-own-service", "button", words.openService, x, y, w / 2 - 4, 32, { enabled: !!url });
          if (!privateService)
            add("repair-service", "button", words.repair, x + w / 2 + 4, y, w / 2 - 4, 32, {
              enabled: writable,
            });
          y += 40;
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
