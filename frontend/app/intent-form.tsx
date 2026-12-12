"use client";

import type { ReceiveChain } from "@kiln/shared";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Steps } from "@/components/steps";
import { formatPercent, formatUsd, originationFee } from "@/lib/fees";
import { useFlow } from "@/lib/flow";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { requiredCollateralAda } from "@/lib/risk";
import { useSolverConfig } from "@/lib/use-solver-config";
import { amountError } from "@/lib/validate";
import { useWallet } from "@/lib/wallet";

/** Network fees, the receipt's min-ADA and change: kept spare in the wallet. */
const SPARE_ADA = 5;

const HOW: { title: MessageKey; body: MessageKey }[] = [
  { title: "intent.how.lock", body: "intent.how.lockBody" },
  { title: "intent.how.borrow", body: "intent.how.borrowBody" },
  { title: "intent.how.receive", body: "intent.how.receiveBody" },
];

function chainFrom(flowChain: ReceiveChain | undefined, address: string | undefined): ReceiveChain {
  return flowChain ?? (address?.startsWith("0x") ? "ethereum-sepolia" : "cardano-preprod");
}

export function IntentForm() {
  const { t } = useI18n();
  const router = useRouter();
  const { flow, hydrated, update } = useFlow();
  const { config, loading, offline, retry } = useSolverConfig();
  const { connected } = useWallet();
  const [picked, setPicked] = useState<ReceiveChain | null>(null);
  const chain = picked ?? (hydrated ? chainFrom(flow.receiveChain, flow.receiveAddress) : "cardano-preprod");
  const [more, setMore] = useState(false);

  const error = amountError(flow.amount, config.maxBorrowUsdc);
  const raw = Number(flow.amount);
  const positive = Number.isFinite(raw) && raw > 0;
  const collateral =
    positive && config.adaUsdPrice > 0 && config.maxLtv > 0
      ? requiredCollateralAda(raw, config.adaUsdPrice, config.maxLtv)
      : 0;
  const feeUsd = positive ? originationFee(raw) : 0;
  const balanceAda = connected?.lovelace === undefined ? undefined : Number(connected.lovelace) / 1e6;
  const feeAda = positive && config.adaUsdPrice > 0 ? feeUsd / config.adaUsdPrice : 0;
  const short = error === null && balanceAda !== undefined && balanceAda < collateral + feeAda + SPARE_ADA;
  // A missing Solver only warns. Compare stays available; the order is signed on Review.
  const ready = !loading && error === null && !short;

  const priceLabel = `$${config.adaUsdPrice.toFixed(2)}`;
  const simulated = config.simulatedPrice || offline;
  const lockText = collateral.toLocaleString("en-US", { maximumFractionDigits: 0 });
  const balanceText =
    balanceAda === undefined ? "" : balanceAda.toLocaleString("en-US", { maximumFractionDigits: 2 });
  const liq = config.liquidationThreshold > 0 ? (config.adaUsdPrice * config.maxLtv) / config.liquidationThreshold : 0;
  const drop = config.liquidationThreshold > 0 ? (1 - config.maxLtv / config.liquidationThreshold) * 100 : 0;
  const spreadPct = config.spreadApr * 100;
  const spread = formatPercent(config.spreadApr, Math.abs(spreadPct - Math.round(spreadPct)) < 1e-6 ? 0 : 1);
  const showAmountAlert = error === "intent.err.max" || error === "intent.err.number";

  const pick = (next: ReceiveChain) => {
    setPicked(next);
    const addr = flow.receiveAddress ?? "";
    const keep = next === "ethereum-sepolia" ? addr.startsWith("0x") : !addr.startsWith("0x");
    update({ receiveChain: next, receiveAddress: keep ? addr : "" });
  };

  const onAmount = (value: string) => {
    let v = value.replace(",", ".").replace(/[^0-9.]/g, "");
    const parts = v.split(".");
    if (parts.length > 2) v = `${parts[0]}.${parts.slice(1).join("")}`;
    update({ amount: v.slice(0, 12) });
  };

  const next = () => {
    if (!ready) return;
    const addr = (flow.receiveAddress ?? "").trim();
    update({
      amount: flow.amount.trim(),
      riskAccepted: false,
      receiveChain: chain,
      receiveAddress: chain === "ethereum-sepolia" ? addr : addr.startsWith("0x") ? "" : addr,
    });
    router.push("/compare");
  };

  return (
    <div className="stagger">
      <Steps current={0} className="mb-10 lg:mb-[52px]" />
      <div className="grid items-start gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(280px,500px)] lg:gap-16">
        <section className="min-w-0">
          <h1 className="font-display text-[40px] font-normal leading-[1.03] tracking-[-0.025em] text-[#f5f7fb] sm:text-[52px] lg:text-[66px]">
            {t("intent.title")}
          </h1>
          <p className="mt-6 max-w-[520px] text-[17px] leading-relaxed text-[#c3d1e6] sm:text-[19px]">{t("intent.lead")}</p>

          <div className="mt-11 max-w-[520px] sm:mt-[52px]">
            <div className="text-xs font-semibold uppercase tracking-[0.1em] text-[#a9bcd6]">{t("intent.how")}</div>
            <ol className="mt-5">
              {HOW.map((step, i) => (
                <li key={step.title} className="flex gap-[18px]">
                  <div className="flex flex-col items-center">
                    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full border-[1.5px] border-[#9db8dc] text-[13px] font-semibold text-[#dbe6f5]">
                      {i + 1}
                    </span>
                    {i < HOW.length - 1 && <span className="min-h-5 w-px flex-1 bg-[rgb(245_247_251/0.2)]" />}
                  </div>
                  <div className={i < HOW.length - 1 ? "pb-6" : undefined}>
                    <div className="text-base font-semibold text-[#f5f7fb]">{t(step.title)}</div>
                    <p className="mt-0.5 text-[15px] leading-relaxed text-[#b4c4dc]">{t(step.body)}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>

          <div className="mt-11 max-w-[520px] rounded-[14px] border border-[#c4512c] bg-[rgb(196_81_44/0.1)] px-5 py-[18px]">
            <div className="flex items-center gap-2.5 text-[15px] font-semibold text-[#f5f7fb]">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#e0714a" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M12 3 2.5 20h19L12 3Z" />
                <path d="M12 10v4M12 17.2v.01" />
              </svg>
              {t("intent.riskTitle")}
            </div>
            <p className="mt-2 text-[14.5px] leading-relaxed text-[#d3deee]">{t("intent.riskBody")}</p>
          </div>
        </section>

        <section aria-label={t("card.youBorrow")} className="min-w-0 w-full max-w-[500px]">
          <form
            className="borrow-card flex flex-col gap-5 rounded-[22px] border border-[#dfe5ee] bg-[#fbfcfe] p-6 text-[#172033] sm:p-[30px]"
            style={{ boxShadow: "inset 0 1px 0 #ffffff, 0 0 0 4px rgba(245,247,251,.06), 0 40px 70px -34px rgba(4,10,22,.75)" }}
            onSubmit={(e) => {
              e.preventDefault();
              next();
            }}
            noValidate
          >
            {loading && (
              <div role="status" className="flex items-start gap-3 rounded-xl border border-[#c5d0e0] bg-[#eaeff6] px-3.5 py-3">
                <span className="mt-0.5 h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-[#c5d0e0] border-t-[#1d4e89] motion-reduce:animate-none" />
                <p className="text-sm leading-snug">
                  <span className="font-semibold">{t("card.waitingTitle")}</span>
                  <br />
                  <span className="text-[#566074]">{t("card.waitingBody")}</span>
                </p>
              </div>
            )}
            {offline && !loading && (
              <div role="alert" className="flex items-start gap-3 rounded-xl border border-[#c5d0e0] bg-[#eaeff6] px-3.5 py-3">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#1d4e89" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="mt-px shrink-0">
                  <circle cx="12" cy="12" r="9" />
                  <path d="M12 7v5l3 2" />
                </svg>
                <p className="flex-1 text-sm leading-snug">
                  <span className="font-semibold">{t("card.downTitle")}</span>
                  <br />
                  <span className="text-[#566074]">{t("card.downBody")}</span>
                </p>
                <button type="button" onClick={retry} className="min-h-8 shrink-0 rounded-full border border-[#1d4e89] bg-transparent px-3.5 py-1.5 text-[13px] font-semibold text-[#1d4e89]">
                  {t("card.retry")}
                </button>
              </div>
            )}

            <div>
              <label htmlFor="amount" className="mb-2 block text-[13px] font-medium text-[#566074]">
                {t("card.youBorrow")}
              </label>
              <div className="borrow-field flex items-baseline gap-3 rounded-[14px] border border-[#c5d0e0] bg-white px-4 py-3">
                <input
                  id="amount"
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  value={flow.amount}
                  onChange={(e) => onAmount(e.target.value)}
                  aria-invalid={showAmountAlert}
                  aria-describedby="amount-help"
                  className="min-w-0 flex-1 border-none bg-transparent p-0 text-[40px] font-medium tabular-nums text-[#172033] outline-none"
                />
                <span className="text-base font-semibold text-[#566074]">USDC</span>
              </div>
              <div id="amount-help" className="mt-2 flex min-h-6 items-center justify-between text-[13px] text-[#566074]">
                <span>{t("card.upTo", { max: config.maxBorrowUsdc })}</span>
                <button type="button" onClick={() => onAmount(String(config.maxBorrowUsdc))} className="py-1 text-[13px] font-semibold text-[#1d4e89]">
                  {t("card.max")}
                </button>
              </div>
              {showAmountAlert && error !== null && (
                <p role="alert" className="mt-1 flex items-center gap-2 text-[13px] text-[#172033]">
                  <span className="h-2 w-2 shrink-0 rounded-full bg-[#c4512c]" />
                  {t(error === "intent.err.max" ? "card.over" : error, { max: config.maxBorrowUsdc })}
                </p>
              )}
            </div>

            <div className="-my-1 flex items-center gap-3" aria-hidden>
              <div className="h-px flex-1 bg-[#dfe5ee]" />
              <div className="grid h-[30px] w-[30px] place-items-center rounded-full border border-[#c5d0e0] bg-[#fbfcfe]">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#1d4e89" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 5v14M6 13l6 6 6-6" />
                </svg>
              </div>
              <div className="h-px flex-1 bg-[#dfe5ee]" />
            </div>

            <div className="rounded-[14px] bg-[#eaeff6] px-[18px] py-4">
              <div className="flex items-baseline justify-between gap-3 text-[13px] font-medium text-[#566074]">
                <span>{t("card.youLock")}</span>
                {balanceAda !== undefined && (
                  <span>
                    {t("card.yourBalance")}{" "}
                    <span className="font-semibold tabular-nums text-[#172033]">{balanceText} tADA</span>
                  </span>
                )}
              </div>
              <p className="mt-1.5 font-display text-4xl font-medium leading-tight tabular-nums text-[#172033]">
                {lockText} <span className="text-[22px] text-[#566074]">tADA</span>
              </p>
              <p className="mt-1 text-[13px] text-[#566074]">
                {t(simulated ? "card.priceSim" : "card.priceLive", {
                  usd: formatUsd(collateral * config.adaUsdPrice),
                  price: priceLabel,
                })}
              </p>
              {short && (
                <p role="alert" className="mt-3 flex items-start gap-2 text-sm leading-snug text-[#172033]">
                  <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-[#c4512c]" />
                  <span>{t("card.short", { lock: lockText, balance: balanceText })}</span>
                </p>
              )}
            </div>

            <div>
              <div id="kiln-recv" className="mb-2 text-[13px] font-medium text-[#566074]">
                {t("card.receive")}
              </div>
              <div role="group" aria-labelledby="kiln-recv" className="flex gap-1 rounded-xl bg-[#eaeff6] p-1">
                {(["cardano-preprod", "ethereum-sepolia"] as const).map((id) => {
                  const selected = chain === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => pick(id)}
                      className={`min-h-11 flex-1 rounded-[9px] px-2 py-2.5 text-sm ${
                        selected ? "bg-white font-semibold text-[#172033] shadow-[0_1px_2px_rgb(23_32_51/0.14)]" : "bg-transparent font-medium text-[#566074]"
                      }`}
                    >
                      {t(id === "cardano-preprod" ? "card.cardano" : "card.sepolia")}
                    </button>
                  );
                })}
              </div>
              {chain === "cardano-preprod" ? (
                <p className="mt-2 text-[13px] leading-snug text-[#566074]">{t("card.cardanoHint")}</p>
              ) : (
                <div className="mt-2.5">
                  <label htmlFor="kiln-addr" className="mb-1.5 block text-[13px] font-medium text-[#566074]">
                    {t("card.sepoliaLabel")}
                  </label>
                  <div className="borrow-field rounded-xl border border-[#c5d0e0] bg-white px-3.5">
                    <input
                      id="kiln-addr"
                      type="text"
                      autoComplete="off"
                      spellCheck={false}
                      placeholder="0x…"
                      value={flow.receiveAddress?.startsWith("0x") ? flow.receiveAddress : ""}
                      onChange={(e) => update({ receiveAddress: e.target.value.trim(), receiveChain: "ethereum-sepolia" })}
                      className="w-full border-none bg-transparent font-mono text-sm text-[#172033] outline-none min-h-[46px]"
                    />
                  </div>
                  <p className="mt-1.5 text-[13px] leading-snug text-[#566074]">{t("card.sepoliaHint")}</p>
                </div>
              )}
            </div>

            <div className="border-t border-[#dfe5ee]">
              <div className="flex items-start justify-between gap-4 border-b border-[#dfe5ee] py-3.5">
                <div>
                  <div className="text-sm font-medium">{t("card.liq")}</div>
                  <div className="mt-0.5 text-[12.5px] text-[#566074]">
                    {t("card.liqNote", { drop: `${drop.toFixed(1)}%`, price: priceLabel })}
                  </div>
                </div>
                <div className="whitespace-nowrap text-[15px] font-semibold tabular-nums">{t("card.liqValue", { liq: `$${liq.toFixed(3)}` })}</div>
              </div>
              <div className="flex items-center justify-between gap-4 border-b border-[#dfe5ee] py-3.5">
                <div className="text-sm font-medium">{t("card.interest")}</div>
                <div className="whitespace-nowrap text-[15px] font-semibold">{t("card.interestValue", { spread })}</div>
              </div>
              <div className="flex items-start justify-between gap-4 border-b border-[#dfe5ee] py-3.5">
                <div>
                  <div className="text-sm font-medium">{t("card.fee")}</div>
                  <div className="mt-0.5 text-[12.5px] text-[#566074]">
                    {t("card.feeNote", {
                      rate: formatPercent(config.originationFeeRate, 2),
                      min: formatUsd(config.minFeeUsd),
                      max: formatUsd(config.maxFeeUsd),
                    })}
                  </div>
                </div>
                <div className="whitespace-nowrap text-[15px] font-semibold tabular-nums">{formatUsd(feeUsd)}</div>
              </div>
              <button
                type="button"
                aria-expanded={more}
                onClick={() => setMore((v) => !v)}
                className="flex min-h-11 w-full items-center justify-between py-3 text-[13px] font-semibold text-[#1d4e89]"
              >
                <span>{t(more ? "card.fewer" : "card.more")}</span>
                <span aria-hidden>{more ? "↑" : "↓"}</span>
              </button>
              {more && (
                <div className="border-t border-[#dfe5ee] text-sm">
                  <div className="flex justify-between gap-4 py-3">
                    <span className="font-medium">{t("card.ltv")}</span>
                    <span className="font-semibold">{formatPercent(config.maxLtv, 0)}</span>
                  </div>
                  <div className="flex justify-between gap-4 border-t border-[#dfe5ee] py-3">
                    <span className="font-medium">{t("card.term")}</span>
                    <span className="text-right font-semibold">{t("card.termValue")}</span>
                  </div>
                  <div className="flex items-start justify-between gap-4 border-t border-[#dfe5ee] py-3">
                    <div>
                      <div className="font-medium">{t("card.arrival")}</div>
                      <div className="mt-0.5 text-[12.5px] text-[#566074]">{t("card.arrivalNote")}</div>
                    </div>
                    <span className="whitespace-nowrap font-semibold">{t("card.arrivalValue")}</span>
                  </div>
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={!ready}
              className={`min-h-[52px] w-full rounded-full px-4 py-4 text-base font-semibold ${
                ready ? "cursor-pointer bg-[#1d4e89] text-white" : "cursor-not-allowed bg-[#dfe5ee] text-[#566074]"
              }`}
            >
              {t("intent.next")} →
            </button>

            <p className="flex items-start gap-2.5 text-[12.5px] leading-normal text-[#566074]">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#566074" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="mt-0.5 shrink-0">
                <rect x="5" y="11" width="14" height="9" rx="2" />
                <path d="M8 11V8a4 4 0 0 1 8 0v3" />
              </svg>
              <span>{t("card.contract")}</span>
            </p>
          </form>
        </section>
      </div>
    </div>
  );
}
