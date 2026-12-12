import { QUOTE_TTL_MS, RISK_PARAMS } from "@kiln/shared";
import { bundledDeployment } from "@/lib/deployment.generated";
import { formatAda } from "@/lib/fees";
import { useI18n } from "@/lib/i18n";
import type { Protection } from "@/lib/kiln-tx";

export function Reserve({ amount, balance, collateral, borrow, stressPrice, fee }: Protection & { collateral: number; borrow: number; fee: bigint }) {
  const { t } = useI18n();
  const total = BigInt(collateral) * 1_000_000n + amount + fee;
  const split = [
    [t("review.lock"), formatAda(collateral, 0)],
    [t("protect.grant"), formatAda(Number(amount) / 1e6, 6)],
    [t("review.fee"), formatAda(Number(fee) / 1e6, 6)],
    [t("protect.total"), formatAda(Number(total) / 1e6, 6)],
    ...(balance === null ? [] : [[t("protect.remainder"), formatAda(Number(balance - total) / 1e6, 6)]]),
  ];
  return <div className="mt-3 grid gap-2 text-sm">
    {split.map(([k, v]) => <div key={k} className="flex flex-wrap justify-between gap-x-2"><span>{k}</span><strong className="figure font-medium">{v}</strong></div>)}
    <p className="text-cobalt">{t("protect.project", { price: String(stressPrice), before: (collateral * stressPrice * RISK_PARAMS.liquidationThreshold / borrow).toFixed(3),
      after: ((collateral + Number(amount) / 1e6) * stressPrice * RISK_PARAMS.liquidationThreshold / borrow).toFixed(2) })}</p>
    <p className="text-xs leading-relaxed text-ink-soft">{t("protect.note")} {t("protect.expires", {
      minutes: Math.round((QUOTE_TTL_MS + (bundledDeployment?.minRefundDelayMs ?? 0)) / 60000) })}</p>
  </div>;
}
