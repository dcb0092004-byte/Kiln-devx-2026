"use client";

import type { Market } from "@kiln/shared";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

import { MissingStep } from "@/components/missing-step";
import { Steps } from "@/components/steps";
import { formatPercent, userApr } from "@/lib/fees";
import { useFlow } from "@/lib/flow";
import { useI18n } from "@/lib/i18n";
import { FIXTURE_MARKETS, isSelectable, type MarketLabel, marketLabel } from "@/lib/markets/fixtures";
import { useSolverConfig } from "@/lib/use-solver-config";
import { badge, type BadgeTone, btnGhost, btnPrimary, h1 } from "@/lib/ui";

const LABEL_TONE: Record<MarketLabel, BadgeTone> = {
  live: "glaze",
  "mainnet-reference": "ink",
  sample: "amber",
  soon: "muted",
};

type Sort = "apr" | "time";

export default function ComparePage() {
  const { t } = useI18n();
  const router = useRouter();
  const { config, offline } = useSolverConfig();
  const { flow, hydrated, update } = useFlow();
  const [markets, setMarkets] = useState<Market[] | null>(null);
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

  const selected = rows.find((m) => m.id === flow.selectedMarketId && isSelectable(m));

  return (
    <div className="stagger">
      <Steps current={1} />
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className={h1}>{t("compare.title")}</h1>
          <p className="mt-3 max-w-xl text-ink-soft">{t("compare.lead")}</p>
        </div>
        <div className="flex gap-2" role="group" aria-label="Sort">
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
        </div>
      </div>

      <div className="tile mt-8 overflow-x-auto">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead>
            <tr className="border-b border-line text-xs uppercase tracking-[0.12em] text-ink-soft">
              <th className="px-5 py-3 font-semibold">{t("compare.protocol")}</th>
              <th className="px-3 py-3 font-semibold">{t("compare.chain")}</th>
              <th className="px-3 py-3 text-right font-semibold">{t("compare.apr")}</th>
              <th className="px-3 py-3 text-right font-semibold">{t("compare.time")}</th>
              <th className="px-3 py-3 font-semibold">{t("compare.receive")}</th>
              <th className="px-5 py-3 font-semibold">{t("compare.source")}</th>
            </tr>
          </thead>
          <tbody>
            {markets === null && (
              <tr>
                <td colSpan={6} className="px-5 py-10 text-center text-ink-soft">
                  {t("compare.loading")}
                </td>
              </tr>
            )}
            {rows.map((m) => {
              const selectable = isSelectable(m);
              const active = m.id === flow.selectedMarketId && selectable;
              const tag = marketLabel(m);
              return (
                <tr
                  key={m.id}
                  onClick={() => selectable && update({ selectedMarketId: m.id, marketApr: m.borrowApr, marketSample: tag === "sample", riskAccepted: false })}
                  className={`border-b border-line/70 last:border-0 ${
                    selectable ? "cursor-pointer hover:bg-ember-soft/40" : "text-ink-soft"
                  } ${active ? "bg-ember-soft/60" : ""}`}
                >
                  <td className="px-5 py-4">
                    <label className={`flex items-center gap-3 ${selectable ? "cursor-pointer" : ""}`}>
                      <input
                        type="radio"
                        name="market"
                        className="h-4 w-4 accent-[var(--color-ember)]"
                        aria-label={`${m.protocol} ${m.asset}, ${m.chain}`}
                        disabled={!selectable}
                        checked={active}
                        onChange={() => update({ selectedMarketId: m.id, marketApr: m.borrowApr, marketSample: tag === "sample", riskAccepted: false })}
                      />
                      <span>
                        <span className="block font-semibold text-ink">{m.protocol}</span>
                        <span className="text-xs">{m.asset}</span>
                      </span>
                    </label>
                  </td>
                  <td className="px-3 py-4">{m.chain}</td>
                  <td className="figure px-3 py-4 text-right">
                    <span className={selectable ? "text-base font-semibold text-ink" : ""}>
                      {formatPercent(selectable ? userApr(m.borrowApr, config.spreadApr) : m.borrowApr)}
                    </span>
                    {selectable && <span className="block text-[11px]">{formatPercent(m.borrowApr)} + {formatPercent(config.spreadApr)}</span>}
                  </td>
                  <td className="figure px-3 py-4 text-right">{t("compare.minutes", { n: m.estMinutes })}</td>
                  <td className="px-3 py-4">{m.receiveAssets.length > 0 ? m.receiveAssets.join(" / ") : "—"}</td>
                  <td className="px-5 py-4">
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

      <div className="mt-8 flex items-center justify-between gap-4">
        <button type="button" className={btnGhost} onClick={() => router.push("/")}>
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
