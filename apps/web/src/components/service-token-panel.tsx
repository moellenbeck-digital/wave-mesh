"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useLocale } from "@/components/locale-provider";
import { tokenMessages } from "@/i18n/tokens";
import type { ServiceTokenList, ServiceTokenScope } from "@/lib/control";
import { formatDate } from "@/lib/format";

/**
 * Creating, listing and revoking the service tokens of a wave.
 *
 * A JSON call and not a form post: the plaintext token comes back in the answer
 * to the POST, and it must live in memory only. A redirect would put it in a
 * URL -- in every proxy log and in the browser history. Here it stays in this
 * component's state until the person says they have copied it, and is never
 * rendered again; the list the page reloads has no token in it, only the hash
 * exists on the server.
 */

async function send(method: "POST" | "DELETE", path: string, body?: unknown) {
  const res = await fetch(path, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = (await res.json().catch(() => ({}))) as { error?: string; token?: string; name?: string };
  return { ok: res.ok, payload };
}

export function ServiceTokenPanel({ waveId, list }: { waveId: string; list: ServiceTokenList }) {
  const router = useRouter();
  const locale = useLocale();
  const t = tokenMessages(locale);
  const base = `/api/waves/${encodeURIComponent(waveId)}/service-tokens`;

  const [name, setName] = useState("");
  const [days, setDays] = useState("");
  const [tags, setTags] = useState("");
  const [scopes, setScopes] = useState<ServiceTokenScope[]>(["members:write"]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ name: string; token: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const toggle = (scope: ServiceTokenScope) =>
    setScopes((current) =>
      current.includes(scope) ? current.filter((entry) => entry !== scope) : [...current, scope],
    );

  async function create(event: React.FormEvent) {
    event.preventDefault();
    if (scopes.length === 0) {
      setError(t.noScope);
      return;
    }
    setBusy(true);
    setError(null);
    const { ok, payload } = await send("POST", base, {
      name,
      scopes,
      ...(days.trim() === "" ? {} : { days: Number(days) }),
      ...(scopes.includes("auth-keys:write") && tags.trim() !== ""
        ? { tags: tags.split(",").map((tag) => tag.trim()) }
        : {}),
    });
    setBusy(false);
    if (!ok || !payload.token) {
      setError(payload.error ?? t.refused);
      return;
    }
    setCreated({ name: payload.name ?? name, token: payload.token });
    setCopied(false);
    setName("");
    setDays("");
    setTags("");
    router.refresh();
  }

  async function revoke(id: string, tokenName: string) {
    if (!window.confirm(t.confirmRevoke(tokenName))) return;
    setBusy(true);
    setError(null);
    const { ok, payload } = await send("DELETE", `${base}/${encodeURIComponent(id)}`);
    setBusy(false);
    if (!ok) {
      setError(payload.error ?? t.refused);
      return;
    }
    router.refresh();
  }

  async function copy(token: string) {
    try {
      await navigator.clipboard.writeText(token);
      setCopied(true);
    } catch {
      // No clipboard permission: the field is selectable, which is the way left.
    }
  }

  return (
    <>
      {created ? (
        <div
          id="service-token-created"
          className="mb-8 rounded-lg border border-accent p-4"
          role="status"
          aria-live="polite"
        >
          <h2 className="font-display text-navy text-body font-medium">{t.createdTitle}</h2>
          <p className="mt-1 text-caption text-slate">
            {created.name} — {t.createdBody}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <input
              id="service-token-plaintext"
              className="wc-input min-w-0 flex-1 font-mono"
              readOnly
              spellCheck={false}
              value={created.token}
              aria-label={created.name}
              onFocus={(event) => event.currentTarget.select()}
            />
            <button
              id="service-token-copy"
              type="button"
              className="wc-btn wc-btn-secondary"
              onClick={() => copy(created.token)}
            >
              {copied ? t.copied : t.copy}
            </button>
            <button
              id="service-token-done"
              type="button"
              className="wc-btn wc-btn-primary"
              onClick={() => setCreated(null)}
            >
              {t.done}
            </button>
          </div>
        </div>
      ) : null}

      <form onSubmit={create} id="service-token-form">
        <div className="grid gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <div>
            <label className="wc-label" htmlFor="service-token-name">
              {t.nameLabel}
            </label>
            <input
              id="service-token-name"
              className="wc-input font-mono"
              value={name}
              onChange={(event) => setName(event.target.value)}
              autoComplete="off"
              spellCheck={false}
              required
            />
            <p className="mt-1 text-caption text-slate">{t.nameHint}</p>
          </div>
          <div>
            <label className="wc-label" htmlFor="service-token-days">
              {t.daysLabel}
            </label>
            <input
              id="service-token-days"
              className="wc-input"
              type="number"
              min={1}
              max={list.maxDays}
              value={days}
              onChange={(event) => setDays(event.target.value)}
              placeholder={String(list.defaultDays)}
            />
            <p className="mt-1 text-caption text-slate">{t.daysHint(list.defaultDays, list.maxDays)}</p>
          </div>
        </div>

        <fieldset className="mt-4">
          <legend className="wc-label">{t.scopesLabel}</legend>
          {list.scopes.map((scope) => (
            <label key={scope} className="mt-2 flex items-start gap-3 text-body-sm text-navy">
              <input
                id={`service-token-scope-${scope}`}
                type="checkbox"
                className="mt-1"
                checked={scopes.includes(scope)}
                onChange={() => toggle(scope)}
              />
              <span>
                {t.scopeName(scope)} <code className="font-mono text-caption text-slate">{scope}</code>
                <span className="block text-caption text-slate">{t.scopeHint(scope)}</span>
              </span>
            </label>
          ))}
        </fieldset>

        {scopes.includes("auth-keys:write") ? (
          <div className="mt-4">
            <label className="wc-label" htmlFor="service-token-tags">
              {t.tagsLabel}
            </label>
            <input
              id="service-token-tags"
              className="wc-input font-mono"
              value={tags}
              onChange={(event) => setTags(event.target.value)}
              autoComplete="off"
              spellCheck={false}
              placeholder="tag:kiosk"
            />
            <p className="mt-1 text-caption text-slate">{t.tagsHint}</p>
          </div>
        ) : null}

        {error ? (
          <p id="service-token-error" className="wc-alert-error mt-4 text-caption" role="alert">
            {error}
          </p>
        ) : null}

        <div className="mt-6">
          <button id="service-token-create" type="submit" className="wc-btn wc-btn-primary" disabled={busy}>
            {busy ? t.creating : t.create}
          </button>
        </div>
      </form>

      <h2 className="wc-section-title mt-10">{t.listTitle}</h2>
      {list.tokens.length === 0 ? (
        <p id="service-token-none" className="text-body-sm text-slate">
          {t.none}
        </p>
      ) : (
        <ul id="service-token-list" className="divide-y divide-line">
          {list.tokens.map((token) => (
            <li
              key={token.id}
              data-token-name={token.name}
              data-token-state={token.state}
              className="grid grid-cols-1 gap-x-6 gap-y-2 py-4 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1.4fr)_minmax(0,1.2fr)_8rem] md:items-center"
            >
              <div className="min-w-0">
                <span className="block truncate font-medium font-mono text-navy text-body-sm">
                  {token.name}
                </span>
                <span className="block text-caption text-slate" suppressHydrationWarning>
                  {t.createdBy(token.createdBy, formatDate(token.createdAt, locale))}
                </span>
              </div>
              <div className="text-caption text-slate">
                {token.scopes.map((scope) => (
                  <code key={scope} className="mr-2 font-mono">
                    {scope}
                  </code>
                ))}
                {(token.tags ?? []).map((tag) => (
                  <code key={tag} className="mr-2 font-mono" data-token-tag={tag}>
                    {tag}
                  </code>
                ))}
              </div>
              <div className="text-caption text-slate" suppressHydrationWarning>
                <span className="block">
                  {t.stateName(token.state)} · {t.colExpires} {formatDate(token.expiresAt, locale)}
                </span>
                <span className="block">
                  {t.colLastUsed}: {token.lastUsedAt ? formatDate(token.lastUsedAt, locale) : t.neverUsed}
                </span>
              </div>
              <div className="md:text-right">
                {token.state === "revoked" ? null : (
                  <button
                    type="button"
                    className="wc-btn wc-btn-secondary"
                    data-revoke={token.name}
                    disabled={busy}
                    onClick={() => revoke(token.id, token.name)}
                  >
                    {t.revoke}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
