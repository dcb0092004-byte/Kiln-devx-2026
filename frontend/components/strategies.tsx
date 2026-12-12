import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { formatAda, formatPercent } from "@/lib/fees";
import { useI18n } from "@/lib/i18n";
import type { Quote, Strategy } from "@/lib/strategies";
import type { Profile } from "@/lib/agent";
import { btnGhost, btnPrimary, h1 } from "@/lib/ui";

export function Strategies({ quote, options, choose, next }: {
  quote: Quote; options: Strategy[]; choose: (id?: Profile) => void; next: () => void;
}) {
  const { t } = useI18n();
  const expandedCard = useRef<HTMLLabelElement | null>(null);
  // Scroll only after a user expands a compact card, never on refresh or Back.
  useEffect(() => {
    const card = expandedCard.current;
    expandedCard.current = null;
    if (!card || !window.matchMedia?.("(width < 64rem)").matches) return;
    card.scrollIntoView({
      block: "nearest",
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
    });
  }, [quote.selected]);

  const [details, setDetails] = useState(false);
  const baseline = options[0];
  const selected = options.find(o => o.id === quote.selected);
  const available = quote.balance === null ? undefined : BigInt(quote.balance);
  const ada = (n: bigint, digits = 6) => formatAda(Number(n) / 1e6, digits);
  const cardano = quote.intent.receiveChain === "cardano-preprod";
  return <section aria-labelledby="strategy-title">
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <p className="flex flex-wrap items-center gap-2 text-cobalt">
        <strong className="figure font-medium text-ink">{quote.intent.borrowUsdc} USDC</strong>
        <span aria-hidden>→</span>
        {t(cardano ? "review.receiveCardano" : "review.receiveSepolia")}
      </p>
      <Link href="/" className="font-medium underline decoration-cobalt/60 underline-offset-4 hover:text-cobalt">
        {t("plan.edit")}
      </Link>
    </div>
    <h1 id="strategy-title" className={`${h1} mt-4 lg:mt-2 compact:mt-1 max-sm:text-[29px]`}>{t("plan.title")}</h1>
    <div className="mt-3 lg:mt-2 compact:mt-1 flex flex-wrap items-baseline justify-between gap-2 text-sm text-ink-soft">
      <p>{t("plan.hint")} {options.length < 3 && t("intent.limited")}</p>
      {available !== undefined && <p>{t("protect.available")} · <span className="figure text-ink">{ada(available)}</span></p>}
    </div>
    <div id="strategies" role="radiogroup" aria-labelledby="strategy-title"
      className={`mt-4 grid gap-3 lg:mt-4 compact:mt-2 lg:gap-4 ${options.length === 1 ? "max-w-lg" : options.length === 2 ? "lg:grid-cols-2" : "lg:grid-cols-3"}`}>
      {options.map(o => {
        const picked = quote.selected === o.id;
        const recommended = quote.proposal.recommended === o.id;
        const rows = [
          [t("plan.buffer"), "+" + quote.proposal.buffers[o.id] + "%"],
          [t("review.lock"), formatAda(o.collateral, 0), "bg-cobalt"],
          [t("protect.grant"), ada(o.reserve), "bg-cinnabar"],
          [t("review.fee"), ada(o.fee)],
          [t("protect.total"), ada(o.total), "", "border-t border-line/60 pt-2"],
          ...(details ? [
            ...(o.remainder === undefined ? [] : [[t("protect.remainder"), ada(o.remainder)]]),
            [t("risk.hf"), o.hf.toFixed(2)],
            [t("risk.liqPrice"), "$" + o.liquidation.toFixed(4)],
            [t("plan.stress"), "$" + o.stressPrice],
          ] : []),
        ];
        return <label key={o.id} className={`tile flex min-w-0 scroll-mt-4 scroll-mb-32 cursor-pointer flex-col gap-1.5 p-3 sm:p-4 lg:gap-2 lg:p-5 compact:gap-1 compact:p-3 transition has-focus-visible:outline-2 has-focus-visible:outline-offset-4 ${picked ? "border-cobalt bg-cobalt-soft ring-2 ring-cobalt" : "hover:border-cobalt"}`}>
          <span className="flex flex-wrap items-center gap-2 font-display text-xl sm:text-2xl lg:max-xl:text-xl">
            <input type="radio" name="strategy" value={o.id} checked={picked}
              aria-label={recommended ? `${t(`plan.${o.id}`)} · ${t("plan.pick")}` : t(`plan.${o.id}`)}
              className="size-4 accent-[var(--color-cobalt)]"
              onChange={event => {
                expandedCard.current = event.currentTarget.closest("label");
                choose(o.id);
              }} />
            {t(`plan.${o.id}`)}
            {recommended && <span className="ml-auto rounded-full border border-cobalt/25 bg-bone px-2 py-1 font-sans text-xs font-medium text-cobalt">{t("plan.pick")}</span>}
          </span>
          <span className="flex flex-wrap items-baseline justify-between gap-x-2">
            <span className="text-sm text-ink-soft">{t("risk.drop")}</span>
            <strong className="figure text-xl font-medium lg:text-3xl compact:text-2xl">{formatPercent(o.drop, 1)}</strong>
          </span>
          <span className="text-sm text-cobalt lg:min-h-10">
            {options.length === 1 ? t(`plan.why.${o.id}`) : o === baseline ? t("plan.baseline") :
              t("plan.delta", {
                base: t(`plan.${baseline.id}`), extra: ada(o.total - baseline.total, 2),
                points: ((Math.round(o.drop * 1000) - Math.round(baseline.drop * 1000)) / 10).toFixed(1),
              })}
          </span>
          {rows.map(([key, value, swatch, separator = ""]) => <span key={key}
            className={`flex-wrap items-baseline justify-between gap-x-2 text-sm ${separator} ${picked || swatch || details || separator ? "flex" : "hidden lg:flex"}`}>
            <span className="text-ink-soft">
              {swatch && <span aria-hidden className={`mr-2 inline-block size-2 rounded-full ${swatch}`} />}
              {key}
            </span>
            <strong className="figure font-medium whitespace-nowrap">{value}</strong>
          </span>)}
        </label>;
      })}
    </div>
    <button type="button" className="mt-2 min-h-9 text-sm text-cobalt underline underline-offset-4 compact:mt-0" aria-controls="strategies"
      aria-expanded={details} onClick={() => setDetails(!details)}>
      {t(details ? "plan.less" : "plan.more")} {details ? "−" : "+"}
    </button>
    <div className={`mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line/50 py-3 lg:mt-1 lg:pt-2 lg:pb-0 ${selected ? "sticky bottom-0 z-10 bg-bone/95 backdrop-blur-sm lg:static lg:bg-transparent" : ""}`}>
      <button type="button" className={`${btnGhost} order-last w-full sm:order-first sm:w-auto`} onClick={() => choose()}>
        {t("plan.manual")}
      </button>
      <div className="flex w-full flex-wrap items-center justify-between gap-2 sm:w-auto sm:gap-4">
        {selected && <p role="status" className="text-sm text-cobalt"><span className="max-sm:sr-only">{t("plan.selected")} · </span>{t(`plan.${selected.id}`)}</p>}
        <button type="button" className={`${btnPrimary} flex-1 sm:flex-none`} disabled={!selected} onClick={next}>
          {t("intent.next")} →
        </button>
      </div>
    </div>
  </section>;
}
