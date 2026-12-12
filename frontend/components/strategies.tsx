import { formatAda, formatPercent } from "@/lib/fees";
import { useI18n } from "@/lib/i18n";
import type { Quote, Strategy } from "@/lib/strategies";
import type { Profile } from "@/lib/agent";
import { btnGhost, btnPrimary, label } from "@/lib/ui";

export function Strategies({ quote, options, choose, next }: {
  quote: Quote; options: Strategy[]; choose: (id?: Profile) => void; next: () => void;
}) {
  const { t } = useI18n();
  const selected = options.some(o => o.id === quote.selected);
  const available = quote.balance === null ? undefined : BigInt(quote.balance);
  const ada = (n: bigint) => formatAda(Number(n) / 1e6, 6);
  return <section id="strategies" className="mt-9 scroll-mt-6">
    <div className="flex flex-wrap items-baseline justify-between gap-3">
      <h2 className="font-display text-3xl">{t("plan.title")}</h2>
      {available !== undefined && <p className="figure">{t("protect.available")} · {ada(available)}</p>}
    </div>
    <p className="mt-2 text-sm text-ink-soft">{t("plan.hint")} {options.length < 3 && t("intent.limited")}</p>
    <div className={`mt-5 grid gap-4 ${options.length === 1 ? "max-w-lg" : options.length === 2 ? "lg:grid-cols-2" : "lg:grid-cols-3"}`}>
      {options.map(o => {
        const picked = quote.selected === o.id;
        const recommended = quote.proposal.recommended === o.id;
        const rows = [
          [t("plan.buffer"), "+" + quote.proposal.buffers[o.id] + "%"],
          [t("review.lock"), formatAda(o.collateral, 0)],
          [t("protect.grant"), ada(o.reserve)],
          [t("review.fee"), ada(o.fee)],
          [t("protect.total"), ada(o.total)],
          ...(o.remainder === undefined ? [] : [[t("protect.remainder"), ada(o.remainder)]]),
          [t("risk.hf"), o.hf.toFixed(2)],
          [t("risk.liqPrice"), "$" + o.liquidation.toFixed(4)],
          [t("risk.drop"), formatPercent(o.drop, 1)],
          [t("plan.stress"), "$" + o.stressPrice],
        ];
        return <label key={o.id} className={`tile flex cursor-pointer flex-col gap-3 p-5 ${picked ? "ring-2 ring-ember" : "hover:ring-1 hover:ring-clay"}`}>
          <span className="flex items-center gap-2 font-display text-xl">
            <input type="radio" name="strategy" value={o.id} checked={picked} onChange={() => choose(o.id)} className="accent-[var(--color-ember)]" />
            {t(`plan.${o.id}`)}
          </span>
          <span className={`${label} min-h-4 text-glaze`}>{recommended && t("plan.pick")}</span>
          <span className="min-h-16 text-sm text-ink-soft">{t(`plan.why.${o.id}`)}</span>
          <span aria-hidden className="flex h-2 overflow-hidden rounded-full bg-line">
            <span className="bg-clay" style={{ width: o.collateral * 1e8 / Number(o.total - o.fee) + "%" }} />
            <span className="bg-glaze" style={{ width: Number(o.reserve) * 100 / Number(o.total - o.fee) + "%" }} />
          </span>
          {rows.map(([key, value]) => <span key={key} className="flex flex-wrap justify-between gap-x-2 text-sm">
            <span className="text-ink-soft">{key}</span><strong className="figure whitespace-nowrap">{value}</strong>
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
