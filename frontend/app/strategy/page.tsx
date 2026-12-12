"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";

import { ConnectWallet } from "@/components/connect-wallet";
import { MissingStep } from "@/components/missing-step";
import { Steps } from "@/components/steps";
import { Strategies } from "@/components/strategies";
import { useFlow } from "@/lib/flow";
import { useI18n } from "@/lib/i18n";
import { btnGhost, btnPrimary } from "@/lib/ui";
import { useBorrowOptions } from "@/lib/use-borrow-options";

export default function StrategyPage() {
  const router = useRouter();
  const { t } = useI18n();
  const { flow, hydrated, update } = useFlow();
  const borrowing = useBorrowOptions();

  if (!hydrated) return null;
  if (flow.pending) return <Link href="/review" className={btnPrimary}>{t("protect.resume")} →</Link>;
  if (!borrowing.config) return <p role="status">{t(borrowing.offline ? "common.solverOffline" : "protect.wait")}</p>;
  const { quote, options, selected, blocked, bridge, limit, error, cap } = borrowing;
  if (!flow.mode || !quote) return <MissingStep />;
  if (bridge && limit === undefined) return <p role="status">{t("intent.bridgeWait")}</p>;
  if (blocked || !options.length) {
    const reason = blocked ?? (bridge && !cap ? "intent.bridgeOff" :
      bridge && error === "intent.err.max" ? "intent.bridgeLimit" : error ?? "plan.refresh");
    return <div className="space-y-5">
      <Steps current="strategy" className="mb-5 sm:mb-8" />
      <p role="status">{t(reason, { max: cap })}</p>
      {blocked === "wallet.needed" && <ConnectWallet />}
      <Link href="/" className={btnGhost}>← {t("plan.edit")}</Link>
    </div>;
  }

  return <div className="stagger">
    <Steps current="strategy" className="mb-5 sm:mb-8" />
    <Strategies quote={quote} options={options}
      choose={id => {
        update({ savedQuote: id ? undefined : quote, quote: id ? { ...quote, selected: id } : undefined, mode: id ? "protected" : "standard",
          selectedMarketId: undefined, marketApr: undefined, riskAccepted: false });
        if (!id) router.push("/compare");
      }}
      next={() => {
        if (!selected) return;
        if (flow.mode === "standard") {
          update({ mode: "protected", quote, savedQuote: undefined, selectedMarketId: undefined,
            marketApr: undefined, riskAccepted: false });
        }
        router.push("/compare");
      }}
    />
  </div>;
}
