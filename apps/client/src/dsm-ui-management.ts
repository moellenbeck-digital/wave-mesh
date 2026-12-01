import type { Locale } from "@wave/i18n";
import { profileKeyOf, type Request, type Response, readNotice } from "@wave/ipc";
import { z } from "zod";
import type { Connect } from "./dsm-ui.ts";
import { escapeHtml as e, safeHref, uiText } from "./dsm-ui-view.ts";

const id = z.string().min(1).max(2048);
const name = z.string().trim().min(1).max(253);
const target = z.string().trim().min(1).max(2048);
// Deliberately narrower than IPC: no shell hooks, credentials, update URLs or arbitrary commands.
const Input = z.discriminatedUnion("command", [
  z.object({ command: z.literal("serve"), id, name, localUrl: target }).strict(),
  z.object({ command: z.literal("unserve"), id, name }).strict(),
  z.object({ command: z.literal("exposed"), id }).strict(),
  z.object({ command: z.literal("expose"), id, name, localUrl: target, confirmed: z.literal(true) }).strict(),
  z.object({ command: z.literal("unexpose"), id, name }).strict(),
  z.object({ command: z.literal("certs"), id }).strict(),
  z.object({ command: z.literal("cert"), id, name: z.string().trim().max(253) }).strict(),
  z.object({ command: z.literal("probe-service"), id, name, scope: z.enum(["private", "public"]) }).strict(),
  z
    .object({
      command: z.literal("update"),
      autoUpdate: z.boolean().optional(),
      install: z.literal(true).optional(),
    })
    .strict(),
]);

export interface ManagementAnswer {
  error?: string;
  message?: string;
  result?: string;
  allowed?: boolean;
}

/** Each request revalidates the selected enrolment; nothing persists in a CGI process. */
export async function manage(
  body: unknown,
  connect: Connect,
  locale: Locale,
): Promise<{ status: number; body: ManagementAnswer }> {
  const t = uiText(locale);
  const parsed = Input.safeParse(body);
  if (!parsed.success) return { status: 400, body: { error: t.invalid } };
  const input = parsed.data;
  const attempt = await connect();
  if (!attempt.ok) return { status: 503, body: { error: t.unreachable } };
  const client = attempt.client;
  try {
    const snapshot = await client.request({ command: "status" }, 5000);
    if (snapshot.type !== "status") return { status: 503, body: { error: t.unreachable } };
    const profile = "id" in input ? snapshot.status.profiles.find((p) => profileKeyOf(p) === input.id) : null;
    if ("id" in input && !profile) return { status: 400, body: { error: t.invalid } };
    if (
      ["serve", "unserve"].includes(input.command) &&
      !snapshot.status.daemon?.capabilities?.includes("private-services")
    )
      return { status: 400, body: { error: t.unreachable } };
    let command: Request;
    if (input.command === "cert")
      command = { command: "cert", controlUrl: input.id, ...(input.name ? { names: [input.name] } : {}) };
    else if (input.command === "certs") command = { command: "certs" };
    else if (input.command === "update") command = input;
    else {
      const { id: key, ...rest } = input;
      if (rest.command === "expose") {
        const pier = await client.request({ command: "exposed", controlUrl: key }, 15000);
        if (pier.type !== "exposed-list" || !pier.list.allowed || !pier.list.pier)
          return { status: 400, body: { error: t.pierUnavailable } };
        command = { command: "expose", controlUrl: key, name: rest.name, localUrl: rest.localUrl };
      } else command = { ...rest, controlUrl: key };
    }
    const reply = await client.request(command, 60000);
    if (reply.type === "error")
      return { status: 400, body: { error: readNotice(reply, locale) ?? reply.message } };
    const key = profile ? profileKeyOf(profile) : "";
    const result = resultHtml(reply, key, profile?.controlUrl ?? "", locale);
    return {
      status: 200,
      body: {
        ...result,
        message:
          reply.type === "service-probe"
            ? `${t.stateLabels[reply.state]}${reply.detail ? `: ${reply.detail}` : ""}`
            : reply.type === "update"
              ? (readNotice(reply, locale) ?? t.saved)
              : t.saved,
      },
    };
  } catch {
    return { status: 503, body: { error: t.unreachable } };
  } finally {
    client.close();
  }
}

function resultHtml(reply: Response, key: string, controlUrl: string, locale: Locale): ManagementAnswer {
  const t = uiText(locale);
  if (reply.type === "cert-waiting")
    return {
      result: `<p>${e(t.pendingDns)}</p><pre>${e(reply.waiting.records.map((r) => `${r.name} = ${r.value}`).join("\n"))}</pre>`,
    };
  if (reply.type === "certs") {
    const certs = reply.certs.filter((c) =>
      c.profileId ? c.profileId === key : c.controlUrl === controlUrl && key === controlUrl,
    );
    return {
      result: certs.length
        ? `<ul class="list">${certs.map((c) => `<li class="service-row"><div class="grow"><strong>${e(c.name)}</strong><div class="meta">${e(t.expires)}: ${e(c.notAfter)}</div><div class="meta">${e(t.renew)}: ${e(c.renewAt)}</div></div></li>`).join("")}</ul>`
        : `<p class="empty">${e(t.noCertificates)}</p>`,
    };
  }
  if (reply.type === "exposed-list") {
    const allowed = reply.list.allowed && !!reply.list.pier;
    return {
      allowed,
      result: `${allowed ? `<p class="hint">${e(reply.list.zone)}</p>` : `<p class="notice">${e(t.pierUnavailable)}</p>`}<ul class="list">${
        reply.list.names
          .map((n) => {
            const url = safeHref(`https://${n.dnsName}`);
            return `<li class="service-row"><div class="grow"><strong>${e(n.name)}</strong><div class="meta">${e(n.localUrl ?? "—")}</div><div class="meta">${e(t.stateLabels[n.state])}${n.detail ? `: ${e(n.detail)}` : ""}</div>${url ? `<a href="${e(url)}" target="_blank" rel="noopener noreferrer">${e(n.dnsName)}</a>` : ""}</div><button class="btn secondary" data-action="unexpose" data-id="${e(key)}" data-name="${e(n.name)}">${e(t.stop)}</button><button class="btn secondary" data-action="probe-public" data-id="${e(key)}" data-name="${e(n.name)}">${e(t.probe)}</button></li>`;
          })
          .join("") || `<li class="empty">${e(t.noShares)}</li>`
      }</ul>`,
    };
  }
  return {};
}
