"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { Steps } from "@/components/steps";
import { formatAda, originationFee } from "@/lib/fees";
import { type TermPreference, useFlow } from "@/lib/flow";
import { useI18n } from "@/lib/i18n";
import { requiredCollateralAda } from "@/lib/risk";
import { btnPrimary, h1, input, label } from "@/lib/ui";
import { useSolverConfig } from "@/lib/use-solver-config";
import { amountError } from "@/lib/validate";
import { useWallet } from "@/lib/wallet";

const TERMS: TermPreference[] = ["flexible", "30d", "90d"];
/** Network fees, the receipt's min-ADA and change: kept spare in the wallet. */
const SPARE_ADA = 5;

export function IntentForm() {
  const { t } = useI18n();
  const router = useRouter();
  const { flow, update } = useFlow();
  const { config, offline } = useSolverConfig();
  const { connected } = useWallet();
  const [touched, setTouched] = useState(false);

  const error = amountError(flow.amount, config.maxBorrowUsdc);
  const amount = error === null ? Number(flow.amount) : null;
  const collateral = amount === null ? null : requiredCollateralAda(amount, config.adaUsdPrice, config.maxLtv);
  const feeAda = amount === null ? 0 : originationFee(amount) / config.adaUsdPrice;
  const balanceAda = connected?.lovelace === undefined ? undefined : Number(connected.lovelace) / 1e6;
  const short = collateral !== null && balanceAda !== undefined && balanceAda < collateral + feeAda + SPARE_ADA;

  const next = () => {
    setTouched(true);
    if (error !== null) return;
    update({ amount: flow.amount.trim(), riskAccepted: false });
    router.push("/compare");
  };

  return (
    <div className="grid gap-10 lg:grid-cols-[1.1fr_0.9fr]">
      <section className="stagger">
        <Steps current={0} />
        <h1 className={h1}>{t("intent.title")}</h1>
        <p className="mt-4 max-w-lg text-lg leading-relaxed text-ink-soft">{t("intent.lead")}</p>
        {offline && <p className="mt-6 text-sm text-amber">{t("common.solverOffline")}</p>}
      </section>

      <form
        className="tile stagger space-y-7 p-6 sm:p-8"
        onSubmit={(e) => {
          e.preventDefault();
          next();
        }}
        noValidate
      >
        <div>
          <label htmlFor="amount" className={label}>
            {t("intent.amount")}
          </label>
          <div className="relative mt-2">
            <input
              id="amount"
              inputMode="decimal"
              autoComplete="off"
              placeholder="25"
              value={flow.amount}
              onChange={(e) => update({ amount: e.target.value.replace(",", ".") })}
              onBlur={() => setTouched(true)}
              aria-invalid={touched && error !== null}
              aria-describedby="amount-help"
              className={`${input} figure pr-20 text-2xl`}
            />
            <span className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-sm font-semibold text-ink-soft">
              USDC
            </span>
          </div>
          <p id="amount-help" className={`mt-2 text-sm ${touched && error ? "text-danger" : "text-ink-soft"}`}>
            {touched && error
              ? t(error, { max: config.maxBorrowUsdc })
              : t("intent.amountHelp", { max: config.maxBorrowUsdc })}
          </p>
        </div>

        <fieldset>
          <legend className={label}>{t("intent.term")}</legend>
          <div className="mt-2 grid grid-cols-3 gap-2">
            {TERMS.map((term) => (
              <label
                key={term}
                className={`cursor-pointer rounded-xl border px-2 py-2.5 text-center text-xs font-semibold transition sm:text-sm ${
                  flow.termPreference === term ? "border-ink bg-ink text-paper" : "border-line bg-paper hover:border-ink"
                }`}
              >
                <input
                  type="radio"
                  name="term"
                  value={term}
                  className="sr-only"
                  checked={flow.termPreference === term}
                  onChange={() => update({ termPreference: term })}
                />
                {t(`intent.term.${term}`)}
              </label>
            ))}
          </div>
        </fieldset>

        <div className="rounded-xl border border-dashed border-ember/40 bg-ember-soft/40 p-4">
          <p className={label}>{t("intent.collateral")}</p>
          <p className="figure mt-1 whitespace-nowrap font-display text-3xl text-clay sm:text-4xl">
            {collateral === null ? "—" : formatAda(collateral, 0)}
          </p>
          <p className="mt-1 text-xs text-ink-soft">
            {t("intent.collateralNote", {
              ltv: `${Math.round(config.maxLtv * 100)}%`,
              price: `$${config.adaUsdPrice.toFixed(2)}`,
            })}
          </p>
          {balanceAda !== undefined && (
            <p className={`mt-2 text-xs ${short ? "text-danger" : "text-ink-soft"}`}>
              {t(short ? "intent.notEnough" : "intent.walletHas", { balance: formatAda(balanceAda) })}
            </p>
          )}
        </div>

        <button type="submit" className={`${btnPrimary} w-full py-3.5 text-base`} disabled={touched && error !== null}>
          {t("intent.next")} →
        </button>
      </form>
    </div>
  );
}
