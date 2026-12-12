import { LOVELACE_PER_ADA, QUOTE_TTL_MS, RISK_PARAMS } from "@kiln/shared";
import { bundledDeployment } from "@/lib/deployment.generated";
import { formatAda } from "@/lib/fees";
import { useI18n } from "@/lib/i18n";
import type { Protection } from "@/lib/kiln-tx";

export function FundingBreakdown({ collateral, reserve, fee, balance }: {
  collateral: number; reserve?: bigint; fee: bigint; balance?: bigint | null;
}) {
  const { t } = useI18n();
  const total = BigInt(collateral) * LOVELACE_PER_ADA + (reserve ?? 0n) + fee;
  const ada = (n: bigint) => formatAda(Number(n) / 1e6, 6);
  const split = [
    [t("review.lock"), formatAda(collateral, 0)],
    ...(reserve === undefined ? [] : [[t("protect.grant"), ada(reserve)]]),
    [t("review.fee"), ada(fee)],
    [t("protect.total"), ada(total)],
    ...(balance == null ? [] : [[t("protect.remainder"), ada(balance - total)]]),
  ];
  return <dl className="mt-3 grid gap-2 border-t border-line/60 pt-3 text-sm compact:mt-2 compact:gap-1 compact:pt-2">
    {split.map(([k, v]) => <div key={k} className={`flex flex-wrap justify-between gap-x-2 ${k === t("protect.total") ? "font-semibold text-cobalt" : ""}`}>
      <dt>{k}</dt><dd className="figure">{v}</dd>
    </div>)}
  </dl>;
}

export function ReserveTerms({ amount, collateral, borrow, stressPrice }: Pick<Protection, "amount" | "stressPrice"> & {
  collateral: number; borrow: number;
}) {
  const { t } = useI18n();
  return <div className="mt-2 grid gap-1 text-sm">
    <p className="text-cobalt">{t("protect.project", { price: String(stressPrice), before: (collateral * stressPrice * RISK_PARAMS.liquidationThreshold / borrow).toFixed(3),
      after: ((collateral + Number(amount) / 1e6) * stressPrice * RISK_PARAMS.liquidationThreshold / borrow).toFixed(2) })}</p>
    <p className="text-xs leading-relaxed lg:leading-normal text-ink-soft">{t("protect.note")} {t("protect.expires", {
      minutes: Math.round((QUOTE_TTL_MS + (bundledDeployment?.minRefundDelayMs ?? 0)) / 60000) })}</p>
  </div>;
}
