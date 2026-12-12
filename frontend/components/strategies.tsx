import { formatAda, formatPercent } from "@/lib/fees";
import { useI18n } from "@/lib/i18n";
import type { Quote, Strategy } from "@/lib/strategies";
import type { Profile } from "@/lib/agent";
import { btnGhost, btnPrimary } from "@/lib/ui";

export function Strategies({ quote, options, choose, next }: {
  quote: Quote; options: Strategy[]; choose: (id?: Profile) => void; next: () => void;
}) {
  const { t } = useI18n();
  const selected = options.some(o => o.id === quote.selected);
  const available = quote.balance === null ? undefined : BigInt(quote.balance);
  const ada = (n: bigint) => formatAda(Number(n) / 1e6, 6);
  return <section id="strategies" className="mt-12 scroll-mt-6 border-t border-line/50 pt-8">
    <div className="flex flex-wrap items-baseline justify-between gap-3">
      <h2 className="font-display text-3xl">{t("plan.title")}</h2>
      {available !== undefined && <p className="figure">{t("protect.available")} · {ada(available)}</p>}
    </div>
    <p className="mt-2 text-sm text-ink-soft">{t("plan.hint")} {options.length < 3 && t("intent.limited")}</p>
    <div className={`mt-5 grid gap-5 ${options.length === 1 ? "max-w-lg" : options.length === 2 ? "lg:grid-cols-2" : "lg:grid-cols-3"}`}>
      {options.map(o => {
        const picked = quote.selected === o.id;
        const recommended = quote.proposal.recommended === o.id;
        const rows = [
          [t("plan.buffer"), "+" + quote.proposal.buffers[o.id] + "%"],
          [t("review.lock"), formatAda(o.collateral, 0), "bg-cobalt"],
          [t("protect.grant"), ada(o.reserve), "bg-cinnabar"],
          [t("review.fee"), ada(o.fee)],
          [t("protect.total"), ada(o.total), "", "border-t border-line/60 pt-3"],
          ...(o.remainder === undefined ? [] : [[t("protect.remainder"), ada(o.remainder)]]),
          [t("risk.hf"), o.hf.toFixed(2), "", "border-t border-line/60 pt-3"],
          [t("risk.liqPrice"), "$" + o.liquidation.toFixed(4)],
          [t("risk.drop"), formatPercent(o.drop, 1)],
          [t("plan.stress"), "$" + o.stressPrice],
        ];
        return <label key={o.id} className={`tile flex min-w-0 cursor-pointer flex-col gap-3 p-5 transition has-focus-visible:outline-2 has-focus-visible:outline-offset-4 ${picked ? "border-cobalt bg-cobalt-soft ring-2 ring-cobalt" : "hover:border-cobalt"}`}>
          <span className="flex flex-wrap items-center gap-2 font-display text-2xl">
            <input type="radio" name="strategy" value={o.id} checked={picked} onChange={() => choose(o.id)} className="size-4 accent-[var(--color-cobalt)]" />
            {t(`plan.${o.id}`)}
            {recommended && <span className="ml-auto rounded-full border border-cobalt/25 bg-bone px-2 py-1 font-sans text-xs font-medium text-cobalt">{t("plan.pick")}</span>}
          </span>
          <span className="text-sm lg:min-h-16 text-ink-soft">{t(`plan.why.${o.id}`)}</span>
          <span aria-hidden className="flex h-2 overflow-hidden rounded-full bg-line">
            <span className="bg-cobalt" style={{ width: o.collateral * 1e8 / Number(o.total - o.fee) + "%" }} />
            <span className="bg-cinnabar" style={{ width: Number(o.reserve) * 100 / Number(o.total - o.fee) + "%" }} />
          </span>
          {rows.map(([key, value, swatch, separator = ""]) => <span key={key} className={`flex flex-wrap items-baseline justify-between gap-x-2 text-sm ${separator}`}>
            <span className="text-ink-soft">
              {swatch && <span aria-hidden className={`mr-2 inline-block size-2 rounded-full ${swatch}`} />}
              {key}
            </span>
            <strong className="figure font-medium whitespace-nowrap">{value}</strong>
          </span>)}
        </label>;
      })}
    </div>
    <div className="mt-5 flex flex-wrap justify-between gap-4">
      <button type="button" className={btnGhost} onClick={() => choose()}>{t("plan.manual")}</button>
      {options.length > 0 && <button type="button" className={btnPrimary} disabled={!selected} onClick={next}>{t("intent.next")} →</button>}
    </div>
  </section>;
}
