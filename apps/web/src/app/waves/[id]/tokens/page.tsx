import { notFound, redirect } from "next/navigation";
import { ServiceTokenPanel } from "@/components/service-token-panel";
import { rich } from "@/i18n/rich";
import { tokenMessages } from "@/i18n/tokens";
import { fetchMe, fetchServiceTokens } from "@/lib/control";
import { getLocale } from "@/lib/i18n";

/**
 * The service tokens of one wave: bearer tokens with which another program
 * manages its members and ACL groups through `/api/v1`. For whoever may manage
 * the wave -- everyone else gets the same 404 as a wave that does not exist,
 * because the control server answers so and this page does not second-guess it.
 */
export default async function TokensPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await fetchMe();
  if (!me) redirect("/login");
  const wave = me.waves.find((entry) => entry.id === id);
  const list = await fetchServiceTokens(id);
  if (!wave || !list) notFound();
  const locale = await getLocale();
  const t = tokenMessages(locale);

  return (
    <div>
      <a href="/" className="text-caption text-slate">
        {t.back}
      </a>
      <h1 className="animate-fade-in mt-4 font-display text-display-sm text-navy">{t.title(wave.name)}</h1>
      <p className="animate-fade-in mt-3 text-body-sm text-slate">
        {rich(t.intro, {
          path: <code className="font-mono">/api/v1/waves/{id}/…</code>,
          header: <code className="font-mono">Authorization: Bearer …</code>,
        })}
      </p>

      <section className="wc-card animate-slide-up relative mt-8 rounded-lg p-6 md:p-8">
        <div className="absolute top-0 right-0 left-0 h-1 rounded-t-lg bg-accent" />
        <ServiceTokenPanel waveId={id} list={list} />
      </section>
    </div>
  );
}
