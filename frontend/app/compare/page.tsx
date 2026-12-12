"use client";

import { RECEIVE_ASSET_FOR, type Market } from "@kiln/shared";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

import { MissingStep } from "@/components/missing-step";
import { Steps } from "@/components/steps";
import { ETA_MINUTES } from "@/lib/delivery";
import { formatPercent, userApr } from "@/lib/fees";
import { useFlow } from "@/lib/flow";
import { useI18n } from "@/lib/i18n";
import { FIXTURE_MARKETS, isSelectable, type MarketLabel, marketLabel } from "@/lib/markets/fixtures";
import { useSolverConfig } from "@/lib/use-solver-config";
import { badge, type BadgeTone, btnGhost, btnPrimary, h1 } from "@/lib/ui";

const LABEL_TONE: Record<MarketLabel, BadgeTone> = {
  live: "cobalt",
  "mainnet-reference": "ink",
  sample: "muted",
  soon: "muted",
};

type Sort = "apr" | "time";

export default function ComparePage() {
  const { t } = useI18n();
  const router = useRouter();
  const { config, offline } = useSolverConfig();
  const { flow, hydrated, update } = useFlow();
  const [markets, setMarkets] = useState<Market[] | null>(null);
  const [showReferences, setShowReferences] = useState(false);
  const [sort, setSort] = useState<Sort>("apr");

  useEffect(() => {
    let alive = true;
    fetch("/api/markets")
      .then((r) => (r.ok ? (r.json() as Promise<Market[]>) : Promise.reject(new Error(`HTTP ${r.status}`))))
      .catch(() => FIXTURE_MARKETS)
      .then((m) => alive && setMarkets(m));
    return () => {
      alive = false;
    };
  }, []);

  const rows = useMemo(() => {
    if (!markets) return [];
    const key = (m: Market) => (sort === "apr" ? m.borrowApr : m.estMinutes);
    // Selectable markets first, then by the chosen column.
    return [...markets].sort((a, b) => Number(isSelectable(b)) - Number(isSelectable(a)) || key(a) - key(b));
  }, [markets, sort]);

  if (!config) return <p role="status">{t(offline ? "common.solverOffline" : "protect.wait")}</p>;
  if (hydrated && (!flow.mode || !flow.amount || (flow.mode === "protected" && !flow.quote?.selected))) return <MissingStep />;

  const references = rows.filter(m => !isSelectable(m)).length;
  const expanded = showReferences || rows.length === references;
  const visible = expanded ? rows : rows.filter(isSelectable);
  const selected = rows.find((m) => m.id === flow.selectedMarketId && isSelectable(m));

  return (
    <div className="stagger">
      <Steps current="compare" />
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className={h1}>{t("compare.title")}</h1>
          <p className="mt-3 max-w-xl text-ink-soft">{t("compare.lead")}</p>
        </div>
        {expanded && references > 0 && <div className="flex gap-2" role="group">
          {(["apr", "time"] as const).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setSort(s)}
              aria-pressed={sort === s}
              className={sort === s ? btnPrimary : btnGhost}
            >
              {t(s === "apr" ? "compare.sortApr" : "compare.sortTime")}
            </button>
          ))}
        </div>}
      </div>

      <div id="markets" className="tile mt-8 lg:mt-5 overflow-x-auto">
        <table className="w-full text-left text-sm max-md:block">
          <thead className="max-md:sr-only">
            <tr className="border-b border-line text-xs text-ink-soft">
              <th className="px-5 py-3 font-medium">{t("compare.protocol")}</th>
              <th className="px-3 py-3 font-medium">{t("compare.chain")}</th>
              <th className="px-3 py-3 text-right font-medium">{t("compare.apr")}</th>
              <th className="px-3 py-3 text-right font-medium">{t("compare.time")}</th>
              <th className="px-3 py-3 font-medium">{t("compare.receive")}</th>
              <th className="px-5 py-3 font-medium">{t("compare.source")}</th>
            </tr>
          </thead>
          <tbody className="max-md:block">
            {markets === null && (
              <tr>
                <td colSpan={6} className="px-5 py-10 text-center text-ink-soft">
                  {t("compare.loading")}
                </td>
              </tr>
            )}
            {visible.map((m) => {
              const selectable = isSelectable(m);
              const active = m.id === flow.selectedMarketId && selectable;
              const tag = marketLabel(m);
              return (
                <tr
                  key={m.id}
                  onClick={() => selectable && update({ selectedMarketId: m.id, marketApr: m.borrowApr, marketSample: tag === "sample", riskAccepted: false })}
                  className={`border-b border-line/70 last:border-0 max-md:grid max-md:grid-cols-2 max-md:items-center max-md:gap-3 max-md:p-4 ${
                    selectable ? "cursor-pointer hover:bg-ink/5" : "text-ink-soft"
                  } ${active ? "bg-ink/10 shadow-[inset_3px_0_0_0_var(--color-ink)]" : ""}`}
                >
                  <td className="md:px-5 md:py-4">
                    <label className={`flex items-center gap-3 ${selectable ? "cursor-pointer" : ""}`}>
                      <input
                        type="radio"
                        name="market"
                        className="h-4 w-4 accent-[var(--color-cobalt)]"
                        aria-label={`${m.protocol} ${m.asset}, ${m.chain}`}
                        disabled={!selectable}
                        checked={active}
                        onChange={() => update({ selectedMarketId: m.id, marketApr: m.borrowApr, marketSample: tag === "sample", riskAccepted: false })}
                      />
                      <span>
                        <span className={`block font-medium ${selectable ? "text-ink" : ""}`}>{m.protocol}</span>
                        <span className="text-xs">{m.asset}</span>
                      </span>
                    </label>
                  </td>
                  <td className="max-md:row-start-2 md:px-3 md:py-4">{m.chain}</td>
                  <td className="figure text-right max-md:col-start-2 max-md:row-start-1 md:px-3 md:py-4">
                    <span className="block font-sans text-xs text-ink-soft md:hidden">{t("compare.apr")}</span>
                    <span className={selectable ? "text-base font-medium text-ink" : ""}>
                      {formatPercent(selectable ? userApr(m.borrowApr, config.spreadApr) : m.borrowApr)}
                    </span>
                    {selectable && <span className="block text-[11px]">{formatPercent(m.borrowApr)} + {formatPercent(config.spreadApr)}</span>}
                  </td>
                  <td className="figure text-right md:px-3 md:py-4">{t("compare.minutes", { n: selectable && flow.receiveChain ? ETA_MINUTES[flow.receiveChain] : m.estMinutes })}</td>
                  <td className="md:px-3 md:py-4">
                    <span className="mr-1 text-xs text-ink-soft md:hidden">{t("compare.receive")}</span>
                    {selectable && flow.receiveChain ? RECEIVE_ASSET_FOR[flow.receiveChain] : m.receiveAssets.length > 0 ? m.receiveAssets.join(" / ") : "—"}
                  </td>
                  <td className="max-md:text-right md:px-5 md:py-4">
                    <span className={badge(LABEL_TONE[tag])}>
                      {t(tag === "soon" ? "compare.source.soon" : `compare.source.${tag}`)}
                    </span>
                    {!selectable && tag !== "soon" && (
                      <span className="mt-1 block text-[11px]">{t("compare.referenceOnly")}</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-ink-soft">{t("compare.aprNote", { spread: formatPercent(config.spreadApr) })}</p>

      {references > 0 && references < rows.length && <button type="button" aria-controls="markets" aria-expanded={expanded}
        onClick={() => setShowReferences(!expanded)} className="mt-2 min-h-10 text-sm text-cobalt underline underline-offset-4">
        {t(expanded ? "compare.less" : "compare.more", { count: references })} {expanded ? "−" : "+"}
      </button>}
      <div className="mt-8 flex items-center justify-between gap-4">
        <button type="button" className={btnGhost} onClick={() => router.push(flow.mode === "protected" || flow.savedQuote ? "/strategy" : "/")}>
          ← {t("common.back")}
        </button>
        <div className="flex items-center gap-4">
          {!selected && <span className="hidden text-sm text-ink-soft sm:inline">{t("compare.pick")}</span>}
          <button type="button" className={btnPrimary} disabled={!selected} onClick={() => { if (selected) update({marketApr: selected.borrowApr, marketSample: marketLabel(selected) === "sample", riskAccepted: false}); router.push("/risk"); }}>
            {t("compare.next")} →
          </button>
        </div>
      </div>
    </div>
  );
}
