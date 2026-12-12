"use client";

import { KilnError, parseTerms, RECEIVE_ASSET_FOR } from "@kiln/shared";
import { chosen, orderFee } from "@/lib/strategies";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { ConnectWallet } from "@/components/connect-wallet";
import { ErrorNotice } from "@/components/error-notice";
import { MissingStep } from "@/components/missing-step";
import { Modal } from "@/components/modal";
import { Steps } from "@/components/steps";
import { FundingBreakdown, ReserveTerms } from "@/components/reserve";
import { USE_TX_STUB } from "@/lib/env";
import { toKilnError } from "@/lib/errors";
import { shortAddress } from "@/lib/cardano";
import { ETA_MINUTES } from "@/lib/delivery";
import { formatPercent, formatUsd, userApr } from "@/lib/fees";
import { useFlow } from "@/lib/flow";
import { useI18n } from "@/lib/i18n";
import { lockCollateral } from "@/lib/kiln-tx";
import { requiredCollateralAda } from "@/lib/risk";
import { buildTerms, MOCK_FAILURE_NONCE } from "@/lib/terms";
import { solver } from "@/lib/solver-client";
import { badge, btnGhost, btnPrimary, h1, input, label } from "@/lib/ui";
import { useSolverConfig } from "@/lib/use-solver-config";
import { amountError, receiveAddressError } from "@/lib/validate";
import { useWallet } from "@/lib/wallet";

type Phase = "idle" | "signing" | "posting";

export default function ReviewPage() {
  const { t } = useI18n();
  const router = useRouter();
  const { flow, hydrated, update } = useFlow();
  const { config, offline } = useSolverConfig();
  const { connected } = useWallet();
  const chain = flow.pending?.terms.receiveChain ?? flow.receiveChain;
  const [protect, setProtect] = useState(false);
  const owner = connected?.address;
  const funds = USE_TX_STUB && connected?.demo ? null : connected?.lovelace;
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [checked, setChecked] = useState(false);
  const [demoFail, setDemoFail] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<KilnError>();

  if (!hydrated) return null;
  if (!chain) return <MissingStep />;
  if (!config) return <p role="status">{t(offline ? "common.solverOffline" : "protect.wait")}</p>;
  if (!flow.pending && (!flow.mode || flow.marketApr === undefined || amountError(flow.amount, config.maxBorrowUsdc) !== null || !flow.selectedMarketId || !flow.riskAccepted)) {
    return <MissingStep />;
  }

  const borrow = Number(flow.amount);
  const price = config.adaUsdPrice;
  const strategy = chosen(flow.quote, config, flow.amount, owner);
  const collateral = strategy?.collateral ?? requiredCollateralAda(borrow, price, config.maxLtv);
  const fee = orderFee(flow.amount, config);
  const apr = flow.marketApr === undefined ? undefined : userApr(flow.marketApr, config.spreadApr);

  // The address field: empty means "my wallet's address" for Cardano.
  const typed = flow.receiveAddress ?? "";
  const address = chain === "cardano-preprod" && typed === "" ? (connected?.address ?? "") : typed;
  const addressError = address === "" ? null : receiveAddressError(chain, address);
  const asset = RECEIVE_ASSET_FOR[chain];
  const stale = flow.acceptedPrice !== price || (flow.mode === "protected" ? (!strategy || flow.quote?.intent.receiveChain !== chain ||
    funds === undefined || (funds === null ? null : String(funds)) !== flow.quote?.balance) : !!flow.quote);
  const protection = strategy && !stale && funds !== undefined
    ? { amount: strategy.reserve, balance: funds, stressPrice: strategy.stressPrice } : undefined;
  const low = funds != null && funds <= BigInt(collateral) * 1_000_000n + fee + (strategy?.reserve ?? 0n);
  const ready = !stale && !low && (!strategy || (protect && !!protection)) && !flow.pending &&
    connected?.networkId === 0 && funds !== undefined && address !== "" && addressError === null;

  const register = async (request: NonNullable<typeof flow.pending>) => {
    setPhase("posting");
    try {
      const { orderId } = await solver.createOrder(request);
      if (orderId !== request.lockTxHash) throw new KilnError("COMMITMENT_MISMATCH", "Unexpected order ID");
      update({ terms: request.terms, pending: undefined, mode: undefined, quote: undefined, savedQuote: undefined, riskAccepted: false, receiveAddress: "", selectedMarketId: undefined, marketApr: undefined });
      router.push(`/progress/${orderId}`);
    } catch (err) {
      setError(toKilnError(err));
    } finally {
      setPhase("idle");
    }
  };

  const submit = async () => {
    if (!connected || !ready) return;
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
      const [current, health] = await Promise.all([solver.config(), solver.health()]);
      if (current.adaUsdPrice !== price || current.maxLtv !== config.maxLtv || current.liquidationThreshold !== config.liquidationThreshold ||
          current.spreadApr !== config.spreadApr || orderFee(flow.amount, current) !== fee ||
          amountError(flow.amount, current.maxBorrowUsdc) || !health.ok || health.mock !== USE_TX_STUB ||
          (flow.quote && !chosen(flow.quote, current, flow.amount, owner))) {
        throw new KilnError("INVALID_REQUEST", t("protect.price"));
      }
      if (!USE_TX_STUB && (await solver.preflight(terms)).ok !== true) {
        throw new KilnError("NETWORK_ERROR", "Solver preflight failed");
      }
      const { txHash } = await lockCollateral({
        protection,
        terms,
        feeLovelace: fee,
        wallet: connected.api,
      });
      const pending = { terms, lockTxHash: txHash };
      update({ pending });
      setConfirmOpen(false);
      await register(pending);
    } catch (err) {
      setError(toKilnError(err));
      setPhase("idle");
    }
  };

  const rows: [string, string][] = [
    [t("review.amount"), formatUsd(borrow)],
    [t("review.apr"), apr === undefined ? "—" : formatPercent(apr) + (flow.marketSample ? " · " + t("compare.source.sample") : "")],
    [t("review.eta"), t("compare.minutes", { n: ETA_MINUTES[chain] })],
  ];

  const funding = <FundingBreakdown collateral={collateral} reserve={strategy?.reserve} fee={fee} balance={funds} />;
  const terms = protection && <ReserveTerms {...protection} collateral={collateral} borrow={borrow} />;

  return (
    <div className="stagger">
      <Steps current="review" />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className={h1}>{t("review.title")}</h1>
        <button type="button" className={btnGhost} onClick={() => router.push("/risk")}>
          ← {t("common.back")}
        </button>
      </div>
      {stale && !flow.pending &&
        <button type="button" className={btnGhost} onClick={() => router.push("/")}>{t("plan.refresh")} →</button>}
      <div className="mt-8 lg:mt-4 compact:mt-2 grid gap-5 lg:grid-cols-[1.1fr_0.9fr]">
        <section className="tile space-y-6 lg:space-y-3 compact:space-y-2 p-6 sm:p-8 lg:p-5 compact:py-3">
          <div>
            <p className={label}>{t("review.receive")}</p>
            <p className="mt-2 lg:mt-1 font-display text-xl">{t(chain === "cardano-preprod" ? "review.receiveCardano" : "review.receiveSepolia")}</p>
          </div>

          <div>
            <label htmlFor="address" className={label}>
              {t("review.address")}
            </label>
            <input
              id="address"
              className={`${input} mt-2 lg:mt-1 lg:py-2 compact:py-1.5 font-mono text-sm`}
              spellCheck={false}
              autoComplete="off"
              placeholder={chain === "cardano-preprod" ? "addr_test1…" : "0x…"}
              aria-describedby="address-help"
              value={typed}
              onChange={(e) => update({ receiveAddress: e.target.value.trim() })}
              aria-invalid={addressError !== null}
            />
            <p id="address-help" className={`mt-2 lg:mt-1 text-sm ${addressError ? "text-danger" : "text-ink-soft"}`}>
              {addressError
                ? t(addressError)
                : chain === "cardano-preprod" && !typed && owner
                  ? t("review.connected", { address: shortAddress(owner) })
                  : t(chain === "cardano-preprod" ? "review.addressCardanoHelp" : "review.addressSepoliaHelp")}
            </p>
          </div>

          {protection && <section className="rounded-xl border border-cobalt/30 bg-cobalt-soft/50 p-4 lg:py-3 compact:py-2">
            <h2 className={label}>{strategy && t(`plan.${strategy.id}`)} · {t("protect.title")}</h2>
            {terms}
            <label className="mt-3 lg:mt-2 flex items-center gap-2 font-semibold">
              <input id="protect" type="checkbox" className="size-5 accent-[var(--color-cobalt)]" disabled={!!flow.pending}
                checked={protect} onChange={e => setProtect(e.target.checked)} />
              {t("protect.enable")}
            </label>
          </section>}
          {low && <p className="text-sm text-cinnabar">{t("protect.low")}</p>}
          {!connected && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-line p-4">
              <span className="text-sm text-ink-soft">{t("wallet.needed")}</span>
              <ConnectWallet />
            </div>
          )}
        </section>

        <section className="tile flex flex-col p-6 sm:p-8 lg:p-5 compact:py-3">
          <dl className="divide-y divide-line">
            {rows.map(([k, v]) => (
              <div key={k} className="flex items-baseline justify-between gap-4 py-3 lg:py-1.5 compact:py-1">
                <dt className="text-sm text-ink-soft">{k}</dt>
                <dd className="figure text-right">{v}</dd>
              </div>
            ))}
          </dl>
          {funding}
          {USE_TX_STUB && (
            <>
              <p className={`${badge("cobalt")} mt-4 lg:mt-3 compact:mt-2 self-start`}>{t("review.stub")}</p>
              <label className="mt-3 lg:mt-2 compact:mt-1 flex cursor-pointer items-center gap-2 text-sm text-ink-soft">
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
          <div className="mt-auto pt-6 lg:pt-2 compact:pt-1">
            {error && !confirmOpen && <ErrorNotice error={error} />}
            {flow.pending && <div className="space-y-2">
              <p>{t("protect.retry")}</p>
              <button className={btnGhost} disabled={phase !== "idle"} onClick={() => void register(flow.pending!)}>{t("protect.resume")}</button>
            </div>}
            <button
              type="button"
              className={`${btnPrimary} mt-4 lg:mt-1 w-full py-3.5 lg:py-2.5 text-base`}
              disabled={!ready}
              onClick={() => {
                setChecked(false);
                setError(undefined);
                setConfirmOpen(true);
              }}
            >
              {t("review.confirm")}
            </button>
          </div>
        </section>
      </div>

      <Modal open={confirmOpen} onClose={() => phase === "idle" && setConfirmOpen(false)} title={t("review.modal.title")}>
        <p className={label}>{t("review.modal.asset")}</p>
        <p className="mt-1 font-display text-4xl lg:text-3xl text-ink">
          {formatUsd(borrow).replace("$", "")} {asset}
        </p>
        <p className="text-sm text-ink-soft">
          {t(chain === "cardano-preprod" ? "review.receiveCardano" : "review.receiveSepolia")}
        </p>
        <p className={`${label} mt-5 lg:mt-2`}>{t("review.address")}</p>
        <p className="mt-1 break-all rounded-xl border border-line bg-bone p-3 font-mono text-base leading-relaxed lg:p-2 lg:text-sm lg:leading-normal">
          {address}
        </p>
        {funding}
        {terms}
        <label className="mt-5 lg:mt-3 flex cursor-pointer items-center gap-3 font-semibold">
          <input
            type="checkbox"
            className="h-5 w-5 shrink-0 accent-[var(--color-cobalt)]"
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
        <div className="mt-6 lg:mt-3 flex flex-wrap justify-end gap-2">
          <button type="button" className={btnGhost} onClick={() => setConfirmOpen(false)} disabled={phase !== "idle"}>
            {t("review.modal.cancel")}
          </button>
          <button type="button" className={btnPrimary} disabled={!ready || !checked || phase !== "idle"} onClick={submit}>
            {phase === "signing" ? t("review.signing") : phase === "posting" ? t("review.posting") : t("review.modal.sign")}
          </button>
        </div>
      </Modal>
    </div>
  );
}
