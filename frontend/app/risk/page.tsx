"use client";

import { chosen } from "@/lib/strategies";
import { useWallet } from "@/lib/wallet";
import { useRouter } from "next/navigation";

import { HealthGauge } from "@/components/health-gauge";
import { MissingStep } from "@/components/missing-step";
import { Steps } from "@/components/steps";
import { formatAda, formatPercent, formatUsd } from "@/lib/fees";
import { useFlow } from "@/lib/flow";
import { useI18n } from "@/lib/i18n";
import { dropToLiquidation, healthFactor, liquidationPrice, requiredCollateralAda } from "@/lib/risk";
import { badge, btnGhost, btnPrimary, h1, label } from "@/lib/ui";
import { useSolverConfig } from "@/lib/use-solver-config";
import { amountError } from "@/lib/validate";

export default function RiskPage() {
  const { t } = useI18n();
  const router = useRouter();
  const { flow, hydrated, update } = useFlow();
  const { connected } = useWallet();
  const { config, offline } = useSolverConfig();

  if (!hydrated) return null;
  if (!config) return <p role="status">{t(offline ? "common.solverOffline" : "protect.wait")}</p>;
  if (amountError(flow.amount, config.maxBorrowUsdc) !== null || !flow.selectedMarketId) return <MissingStep />;

  const borrow = Number(flow.amount);
  const price = config.adaUsdPrice;
  const strategy = chosen(flow.quote, config, flow.amount, connected?.address);
  if (!flow.mode || (flow.mode === "protected" && (!strategy || flow.quote?.intent.receiveChain !== flow.receiveChain)) || (flow.mode === "standard" && flow.quote)) return <MissingStep />;
  const collateral = strategy?.collateral ?? requiredCollateralAda(borrow, price, config.maxLtv);
  const liq = liquidationPrice(collateral, borrow, config.liquidationThreshold);
  const drop = dropToLiquidation(price, liq);
  const hf = healthFactor(collateral, price, borrow, config.liquidationThreshold);

  const risks = [
    { title: t("risk.r1.title"), body: t("risk.r1.body", { liq: `$${liq.toFixed(4)}`, drop: formatPercent(drop, 1), threshold: formatPercent(config.liquidationThreshold, 0) }) },
    flow.receiveChain === "cardano-preprod"
      ? { title: t("risk.r2.title"), body: t("risk.r2.body") }
      : { title: t("risk.direct.title"), body: t("risk.direct.body") },
    { title: t("risk.r3.title"), body: t("risk.r3.body") },
  ];

  return (
    <div className="stagger">
      <Steps current="risk" />
      <h1 className={h1}>{t("risk.title")}</h1>

      {strategy && <p className="mt-3 lg:mt-2 compact:mt-1 text-cobalt">{t(`plan.${strategy.id}`)} · {t("protect.grant")} {formatAda(Number(strategy.reserve) / 1e6, 6)}</p>}
      <div className="mt-8 lg:mt-4 compact:mt-2 grid gap-5 lg:grid-cols-[1fr_1fr]">
        <section className="tile border-l-2 border-l-cinnabar p-6 sm:p-8 lg:p-5 compact:py-3">
          <dl className="grid grid-cols-2 gap-x-6 gap-y-5 lg:gap-y-4 compact:gap-y-2">
            <div>
              <dt className={label}>{t("risk.collateral")}</dt>
              <dd className="figure mt-1 text-xl">{formatAda(collateral, 0)}</dd>
            </div>
            <div>
              <dt className={label}>{t("risk.borrow")}</dt>
              <dd className="figure mt-1 text-xl">{formatUsd(borrow)}</dd>
            </div>
            <div>
              <dt className={label}>{t("risk.price")}</dt>
              <dd className="figure mt-1 flex flex-wrap items-center gap-2 text-xl">
                ${price.toFixed(4)} <span className={badge("muted")}>{t("risk.simulated")}</span>
              </dd>
            </div>
            <div>
              <dt className={label}>{t("risk.liqPrice")}</dt>
              <dd className="figure mt-1 text-xl text-cinnabar">${liq.toFixed(4)}</dd>
            </div>
            <div className="col-span-2">
              <dt className={label}>{t("risk.drop")}</dt>
              <dd className="figure mt-1 font-display text-5xl compact:text-4xl">{formatPercent(drop, 1)}</dd>
            </div>
          </dl>
          <div className="mt-8 lg:mt-4 compact:mt-2">
            <HealthGauge hf={hf} label={t("risk.hf")} />
          </div>
        </section>

        <section className="space-y-3 compact:space-y-2">
          {risks.map((r, i) => (
            <article key={r.title} className="tile flex gap-4 p-5 lg:py-3 compact:py-2">
              <span className="font-display text-3xl font-normal leading-none text-ink">{i + 1}</span>
              <div>
                <h2 className="font-medium">{r.title}</h2>
                <p className="mt-1 text-sm leading-relaxed lg:leading-normal compact:leading-snug text-ink-soft">{r.body}</p>
              </div>
            </article>
          ))}
          <label className="tile flex cursor-pointer items-center gap-3 p-5 lg:py-4 compact:py-2.5 font-medium">
            <input
              type="checkbox"
              className="h-5 w-5 accent-[var(--color-cinnabar)]"
              checked={flow.riskAccepted === true}
              onChange={(e) => update({ riskAccepted: e.target.checked, acceptedPrice: config.adaUsdPrice })}
            />
            {t("risk.accept")}
          </label>
        </section>
      </div>

      <div className="mt-8 flex lg:mt-4 compact:mt-2 items-center justify-between">
        <button type="button" className={btnGhost} onClick={() => router.push("/compare")}>
          ← {t("common.back")}
        </button>
        <button
          type="button"
          className={btnPrimary}
          disabled={flow.riskAccepted !== true}
          onClick={() => router.push("/review")}
        >
          {t("risk.next")} →
        </button>
      </div>
    </div>
  );
}
