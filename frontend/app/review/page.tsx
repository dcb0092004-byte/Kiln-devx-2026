"use client";

import { type KilnError, parseTerms, RECEIVE_ASSET_FOR, type ReceiveChain } from "@kiln/shared";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { ConnectWallet } from "@/components/connect-wallet";
import { ErrorNotice } from "@/components/error-notice";
import { MissingStep } from "@/components/missing-step";
import { Modal } from "@/components/modal";
import { Steps } from "@/components/steps";
import { USE_TX_STUB } from "@/lib/env";
import { toKilnError } from "@/lib/errors";
import { feeLovelace, formatAda, formatPercent, formatUsd, originationFee, userApr } from "@/lib/fees";
import { useFlow } from "@/lib/flow";
import { useI18n } from "@/lib/i18n";
import { lockCollateral } from "@/lib/kiln-tx";
import { AAVE_SEPOLIA_SAMPLE } from "@/lib/markets/fixtures";
import { requiredCollateralAda } from "@/lib/risk";
import { buildTerms, MOCK_FAILURE_NONCE } from "@/lib/terms";
import { solver } from "@/lib/solver-client";
import { badge, btnGhost, btnPrimary, h1, input, label } from "@/lib/ui";
import { useSolverConfig } from "@/lib/use-solver-config";
import { amountError, receiveAddressError } from "@/lib/validate";
import { useWallet } from "@/lib/wallet";

type Phase = "idle" | "signing" | "posting";

const ETA_MINUTES: Record<ReceiveChain, string> = { "cardano-preprod": "5–20", "ethereum-sepolia": "1–3" };

export default function ReviewPage() {
  const { t } = useI18n();
  const router = useRouter();
  const { flow, hydrated, update } = useFlow();
  const { config } = useSolverConfig();
  const { connected } = useWallet();
  const [pickedChain, setPickedChain] = useState<ReceiveChain | null>(null);
  const chain: ReceiveChain =
    pickedChain ?? flow.receiveChain ?? (flow.receiveAddress?.startsWith("0x") ? "ethereum-sepolia" : "cardano-preprod");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [addressCleared, setAddressCleared] = useState(false);
  const [checked, setChecked] = useState(false);
  const [demoFail, setDemoFail] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<KilnError>();

  if (!hydrated) return null;
  if (amountError(flow.amount, config.maxBorrowUsdc) !== null || !flow.selectedMarketId || !flow.riskAccepted) {
    return <MissingStep />;
  }

  const borrow = Number(flow.amount);
  const price = config.adaUsdPrice;
  const collateral = requiredCollateralAda(borrow, price, config.maxLtv);
  const feeUsd = originationFee(borrow);
  const feeAda = feeUsd / price;
  const apr = userApr(flow.marketApr ?? AAVE_SEPOLIA_SAMPLE.borrowApr, config.spreadApr);

  // Cardano: an empty field shows the connected wallet, and stays editable.
  const typed = (flow.receiveAddress ?? "").trim();
  const walletAddress = connected?.address ?? "";
  const useWalletAddress = chain === "cardano-preprod" && typed === "" && !addressCleared;
  const address = useWalletAddress ? walletAddress : typed;
  const addressError = address === "" ? null : receiveAddressError(chain, address);
  const asset = RECEIVE_ASSET_FOR[chain];
  const ready = connected !== undefined && address !== "" && addressError === null;

  const switchChain = (next: ReceiveChain) => {
    setPickedChain(next);
    setAddressCleared(false);
    update({ receiveChain: next, receiveAddress: "" });
  };

  const submit = async () => {
    if (!connected) return;
    setError(undefined);
    const terms = buildTerms({
      marketId: flow.selectedMarketId!,
      amountUsdc: flow.amount,
      collateralAda: collateral,
      receiveChain: chain,
      receiveAddress: address,
      ownerAddress: connected.address,
      nonce: USE_TX_STUB && demoFail ? MOCK_FAILURE_NONCE : undefined,
    });
    try {
      parseTerms(terms);
      setPhase("signing");
      const { txHash } = await lockCollateral({
        terms,
        feeLovelace: feeLovelace(feeUsd, price),
        wallet: connected.api,
      });
      setPhase("posting");
      const { orderId } = await solver.createOrder({ terms, lockTxHash: txHash });
      update({ terms });
      setPhase("idle");
      setConfirmOpen(false);
      router.push(`/progress/${orderId}`);
    } catch (err) {
      setError(toKilnError(err));
      setPhase("idle");
    }
  };

  const rows: { label: string; value: string; primary?: boolean }[] = [
    { label: t("review.amount"), value: formatUsd(borrow) },
    { label: t("review.apr"), value: formatPercent(apr) },
    { label: t("review.fee"), value: `${formatUsd(feeUsd)} ≈ ${formatAda(feeAda)}` },
    { label: t("review.lock"), value: formatAda(collateral, 0), primary: true },
    { label: t("review.eta"), value: `${ETA_MINUTES[chain]} min` },
  ];

  return (
    <div className="stagger">
      <Steps current={3} />
      <h1 className={h1}>{t("review.title")}</h1>

      <div className="mt-8 rounded-xl border border-dashed border-ink/40 p-4 sm:p-6">
      <div className="grid gap-5 lg:grid-cols-[1.1fr_0.9fr]">
        <section className="tile space-y-6 p-6 sm:p-8">
          <fieldset>
            <legend className={label}>{t("review.receive")}</legend>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {(["cardano-preprod", "ethereum-sepolia"] as const).map((c) => (
                <label
                  key={c}
                  className={`cursor-pointer rounded-xl border p-4 transition ${
                    chain === c ? "border-ink bg-ink text-paper" : "border-line bg-paper hover:border-ink"
                  }`}
                >
                  <input
                    type="radio"
                    name="chain"
                    className="sr-only"
                    checked={chain === c}
                    onChange={() => switchChain(c)}
                  />
                  <span className="block font-display text-2xl">{RECEIVE_ASSET_FOR[c]}</span>
                  <span className={`text-xs ${chain === c ? "text-paper/70" : "text-ink-soft"}`}>
                    {t(c === "cardano-preprod" ? "review.receiveCardano" : "review.receiveSepolia")}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <div>
            <label htmlFor="address" className={label}>
              {t("review.address")}
            </label>
            <input
              id="address"
              className={`${input} mt-2 font-mono text-sm`}
              spellCheck={false}
              autoComplete="off"
              placeholder={chain === "cardano-preprod" ? "addr_test1…" : "0x…"}
              value={address}
              onChange={(e) => {
                const next = e.target.value.trim();
                if (chain === "cardano-preprod" && (next === "" || next === walletAddress)) {
                  setAddressCleared(next === "");
                  update({ receiveAddress: "" });
                  return;
                }
                setAddressCleared(false);
                update({ receiveAddress: next });
              }}
              aria-invalid={addressError !== null}
            />
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <p className={`text-sm ${addressError ? "text-danger" : "text-ink-soft"}`}>
                {addressError
                  ? connected?.networkId === 1 && (useWalletAddress || address === walletAddress)
                    ? t("wallet.wrongNetwork")
                    : t(addressError)
                  : t(chain === "cardano-preprod" ? "review.addressCardanoHelp" : "review.addressSepoliaHelp")}
              </p>
              {chain === "cardano-preprod" && walletAddress !== "" && address !== walletAddress && (
                <button
                  type="button"
                  className="text-sm font-medium text-cobalt underline underline-offset-4"
                  onClick={() => {
                    setAddressCleared(false);
                    update({ receiveAddress: "" });
                  }}
                >
                  {t("review.useWallet")}
                </button>
              )}
            </div>
          </div>

        </section>

        <section className="tile flex flex-col p-6 sm:p-8">
          <dl className="divide-y divide-line">
            {rows.map((row) => (
              <div key={row.label} className="flex items-baseline justify-between gap-4 py-3">
                <dt className="text-sm text-ink-soft">{row.label}</dt>
                <dd className={row.primary ? "font-display text-4xl font-normal text-ink" : "figure text-right text-sm text-ink-soft"}>
                  {row.value}
                </dd>
              </div>
            ))}
          </dl>
          {USE_TX_STUB && (
            <>
              <p className={`${badge("muted")} mt-4 self-start`}>{t("review.stub")}</p>
              <label className="mt-3 flex cursor-pointer items-center gap-2 text-sm text-ink-soft">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-[var(--color-cobalt)]"
                  checked={demoFail}
                  onChange={(e) => setDemoFail(e.target.checked)}
                />
                {t("review.demoFail")}
              </label>
            </>
          )}
          <div className="mt-auto pt-6">
            {error && !confirmOpen && <ErrorNotice error={error} onRetry={() => setConfirmOpen(true)} />}
            {connected ? (
              <button
                type="button"
                className={`${btnPrimary} mt-4 w-full py-4 text-base`}
                disabled={!ready}
                onClick={() => {
                  setChecked(false);
                  setError(undefined);
                  setConfirmOpen(true);
                }}
              >
                {t("review.confirm")}
              </button>
            ) : (
              <div className="mt-4">
                <p className="mb-3 text-sm text-ink-soft">{t("wallet.needed")}</p>
                <ConnectWallet block />
              </div>
            )}
          </div>
        </section>
      </div>
      </div>

      <div className="mt-8">
        <button type="button" className={btnGhost} onClick={() => router.push("/risk")}>
          ← {t("common.back")}
        </button>
      </div>

      <Modal open={confirmOpen} onClose={() => phase === "idle" && setConfirmOpen(false)} title={t("review.modal.title")}>
        <p className={label}>{t("review.modal.asset")}</p>
        <p className="mt-1 font-display text-4xl font-normal text-ink">
          {formatUsd(borrow).replace("$", "")} {asset}
        </p>
        <p className="text-sm text-ink-soft">
          {t(chain === "cardano-preprod" ? "review.receiveCardano" : "review.receiveSepolia")}
        </p>
        <p className={`${label} mt-5`}>{t("review.address")}</p>
        <p className="mt-1 break-all rounded-xl border border-line bg-bone p-3 font-mono text-base leading-relaxed">
          {address}
        </p>
        <label className="mt-5 flex cursor-pointer items-center gap-3 font-medium">
          <input
            type="checkbox"
            className="h-5 w-5 accent-[var(--color-cobalt)]"
            checked={checked}
            onChange={(e) => setChecked(e.target.checked)}
            disabled={phase !== "idle"}
          />
          {t("review.modal.check")}
        </label>
        {error && (
          <div className="mt-4">
            <ErrorNotice error={error} />
          </div>
        )}
        <div className="mt-6 flex justify-end gap-2">
          <button type="button" className={btnGhost} onClick={() => setConfirmOpen(false)} disabled={phase !== "idle"}>
            {t("review.modal.cancel")}
          </button>
          <button type="button" className={btnPrimary} disabled={!checked || phase !== "idle"} onClick={submit}>
            {phase === "signing" ? t("review.signing") : phase === "posting" ? t("review.posting") : t("review.modal.sign")}
          </button>
        </div>
      </Modal>
    </div>
  );
}
