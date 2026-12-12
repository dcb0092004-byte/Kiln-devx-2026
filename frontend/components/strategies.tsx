import Link from "next/link";
import { useEffect, useRef } from "react";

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

  const selected = options.find(o => o.id === quote.selected);
  const available = quote.balance === null ? undefined : BigInt(quote.balance);
  const ada = (n: bigint) => formatAda(Number(n) / 1e6, 6);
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
    <h1 id="strategy-title" className={`${h1} mt-4 max-sm:text-[29px]`}>{t("plan.title")}</h1>
    <div className="mt-3 flex flex-wrap items-baseline justify-between gap-2 text-sm text-ink-soft">
      <p>{t("plan.hint")} {options.length < 3 && t("intent.limited")}</p>
      {available !== undefined && <p>{t("protect.available")} · <span className="figure text-ink">{ada(available)}</span></p>}
    </div>
    <div role="radiogroup" aria-labelledby="strategy-title"
      className={`mt-4 grid gap-3 lg:mt-6 lg:gap-4 ${options.length === 1 ? "max-w-lg" : options.length === 2 ? "lg:grid-cols-2" : "lg:grid-cols-3"}`}>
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
        return <label key={o.id} className={`tile flex min-w-0 scroll-mt-4 scroll-mb-32 cursor-pointer flex-col gap-1.5 p-3 sm:p-4 lg:gap-3 lg:p-5 transition has-focus-visible:outline-2 has-focus-visible:outline-offset-4 ${picked ? "border-cobalt bg-cobalt-soft ring-2 ring-cobalt" : "hover:border-cobalt"}`}>
          <span className="flex flex-wrap items-center gap-2 font-display text-xl sm:text-2xl">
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
          <span className={`text-sm text-ink-soft lg:min-h-12 ${picked ? "" : "hidden lg:block"}`}>{t(`plan.why.${o.id}`)}</span>
          <span aria-hidden className="flex h-2 overflow-hidden rounded-full bg-line">
            <span className="bg-cobalt" style={{ width: o.collateral * 1e8 / Number(o.total - o.fee) + "%" }} />
            <span className="bg-cinnabar" style={{ width: Number(o.reserve) * 100 / Number(o.total - o.fee) + "%" }} />
          </span>
          {rows.map(([key, value, swatch, separator = ""]) => <span key={key}
            className={`flex-wrap items-baseline justify-between gap-x-2 text-sm ${separator} ${picked || swatch ? "flex" : "hidden lg:flex"}`}>
            <span className="text-ink-soft">
              {swatch && <span aria-hidden className={`mr-2 inline-block size-2 rounded-full ${swatch}`} />}
              {key}
            </span>
            <strong className="figure font-medium whitespace-nowrap">{value}</strong>
          </span>)}
        </label>;
      })}
    </div>
    <div className={`mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line/50 py-3 lg:mt-6 lg:py-4 ${selected ? "sticky bottom-0 z-10 bg-bone/95 backdrop-blur-sm lg:static lg:bg-transparent" : ""}`}>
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
