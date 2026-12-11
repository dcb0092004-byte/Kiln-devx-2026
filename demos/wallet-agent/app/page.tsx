"use client";

import { useState, type FormEvent } from "react";
import { formatAda, type WalletPlan } from "../src/smart-wallet/plan";

const example = "Borrow 25 USDC and send it to my Sepolia wallet.";

type PlanResult = { provider: "preview" | "deepseek-harness"; plan: WalletPlan };
type Preview = { evaluated: true; depositLovelace: string; networkFee: string; outputs: { label: string; lovelace: string }[] };
type Protection = {
  evaluated: true; simulatedPrice: string; healthBefore: string; healthAfter: string;
  topUpLovelace: string; reserveAfter: string;
};

async function post<T>(url: string, body: object): Promise<T> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "The request failed. Try again.");
  return data;
}

export default function Page() {
  const [message, setMessage] = useState(example);
  const [result, setResult] = useState<PlanResult>();
  const [preview, setPreview] = useState<Preview>();
  const [protection, setProtection] = useState<Protection>();
  const [pending, setPending] = useState<"plan" | "wallet" | "protection">();
  const [error, setError] = useState("");
  const [walletError, setWalletError] = useState("");
  const [protectionError, setProtectionError] = useState("");
  const plan = result?.plan;

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending("plan");
    setError("");
    setWalletError("");
    setPreview(undefined);
    setProtection(undefined);
    setProtectionError("");
    setResult(undefined);
    try {
      setResult(await post<PlanResult>("/api/agent/plan", { message }));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The plan could not be generated.");
    } finally {
      setPending(undefined);
    }
  }

  async function previewSpend() {
    if (!plan) return;
    setPending("wallet");
    setWalletError("");
    setPreview(undefined);
    setProtection(undefined);
    setProtectionError("");
    try {
      setPreview(await post<Preview>("/api/wallet/preview", {
        borrowUsdc: formatAda(plan.borrowAmount),
        receiveChain: plan.receiveChain,
      }));
    } catch (failure) {
      setWalletError(failure instanceof Error ? failure.message : "The transaction could not be evaluated.");
    } finally {
      setPending(undefined);
    }
  }

  async function simulateProtection() {
    if (!plan) return;
    setPending("protection");
    setProtection(undefined);
    setProtectionError("");
    try {
      setProtection(await post<Protection>("/api/wallet/protect", {
        borrowUsdc: formatAda(plan.borrowAmount),
        receiveChain: plan.receiveChain,
      }));
    } catch (failure) {
      setProtectionError(failure instanceof Error ? failure.message : "The protection preview failed.");
    } finally {
      setPending(undefined);
    }
  }

  return (
    <>
      <header className="topbar">
        <div className="shell header-row">
          <div className="brand"><span className="brand-mark" aria-hidden="true">K</span> Kiln</div>
          <span className="badge"><span className="dot" />Local testnet preview</span>
        </div>
      </header>

      <main className="shell main">
        <div className="intro">
          <h1>Plan a wallet spend</h1>
          <p>Describe a borrow request, review the collateral split, and evaluate a Smart Wallet transaction with sample inputs.</p>
        </div>

        <div className="workspace">
          <section className="card request" aria-labelledby="request-heading">
            <h2 id="request-heading">Borrow request</h2>
            <div className="balance">
              <span>Sample Smart Wallet balance</span>
              <strong>300 <small>tADA</small></strong>
            </div>
            <form onSubmit={generate}>
              <label htmlFor="intent">What would you like to borrow?</label>
              <textarea
                id="intent"
                value={message}
                maxLength={500}
                required
                disabled={Boolean(pending)}
                onChange={(event) => {
                  setMessage(event.target.value);
                  setResult(undefined);
                  setPreview(undefined);
                  setProtection(undefined);
                  setError("");
                  setWalletError("");
                  setProtectionError("");
                }}
              />
              {error && <p role="alert" className="error">{error}</p>}
              <button className="primary" type="submit" disabled={!message.trim() || Boolean(pending)}>
                {pending === "plan" && <span className="spinner" />}
                {pending === "plan" ? "Generating plan…" : "Generate plan"}
                {pending !== "plan" && <span className="arrow" aria-hidden="true">→</span>}
              </button>
            </form>
          </section>

          <section className="card review" aria-labelledby="review-heading">
            <div className="section-heading">
              <h2 id="review-heading">Wallet plan</h2>
              {result && <span className="source">{result.provider === "deepseek-harness" ? "DeepSeek Harness" : "Preview parser"}</span>}
            </div>
            {!plan ? (
              <div className="empty" role="status">
                {pending === "plan" ? <span className="spinner dark" /> : <span className="stack" aria-hidden="true"><i /><i /><i /></span>}
                <span>{pending === "plan" ? "Working out the collateral split…" : "Generate a plan to see the wallet split."}</span>
              </div>
            ) : (
              <>
                <div className="quote">
                  <div><span>Requested amount</span><strong>{formatAda(plan.borrowAmount)} <small>{plan.receiveAsset}</small></strong></div>
                  <div className="network">{plan.receiveChain === "ethereum-sepolia" ? "Ethereum Sepolia" : "Cardano Preprod"}</div>
                </div>
                <div className="split" aria-hidden="true">
                  <span style={{ width: (Number(plan.collateralLovelace) / Number(plan.walletBalance) * 100) + "%" }} />
                </div>
                <dl className="amounts">
                  <div><dt><span className="marker locked" />Collateral to lock</dt><dd>{formatAda(plan.collateralLovelace)} tADA</dd></div>
                  <div><dt><span className="marker retained" />Remaining in Smart Wallet</dt><dd>{formatAda(plan.walletAfter)} tADA</dd></div>
                  <div><dt>Origination fee from signing wallet</dt><dd>{formatAda(plan.feeLovelace)} tADA</dd></div>
                </dl>
                <button className="secondary" type="button" onClick={previewSpend} disabled={Boolean(pending)}>
                  {pending === "wallet" && <span className="spinner dark" />}
                  {pending === "wallet" ? "Evaluating transaction…" : "Preview Smart Wallet transaction"}
                </button>
                {walletError && <p className="error" role="alert">{walletError}</p>}
              </>
            )}
          </section>
        </div>
        {preview && (
          <section className="card evidence" aria-labelledby="verified-heading">
            <div className="section-heading">
              <h2 id="verified-heading">Smart Wallet script evaluated</h2>
              <span className="source">Unsigned preview</span>
            </div>
            <dl className="amounts">
              <div><dt>Sample deposit</dt><dd>{formatAda(preview.depositLovelace)} tADA</dd></div>
              {preview.outputs.map(output => (
                <div key={output.label}><dt>{output.label}</dt><dd>{formatAda(output.lovelace)} tADA</dd></div>
              ))}
              <div><dt>Estimated network fee from signing wallet</dt><dd>{formatAda(preview.networkFee)} tADA</dd></div>
            </dl>
            <p className="caption" role="status">Evaluated locally with sample UTxOs. No on-chain transaction was submitted.</p>
          </section>
        )}
        {preview && (
          <section className="card evidence" aria-labelledby="protection-heading">
            <div className="section-heading">
              <h2 id="protection-heading">Liquidation protection</h2>
              <span className="source">Simulated position</span>
            </div>
            <button className="secondary" type="button" onClick={simulateProtection} disabled={Boolean(pending)}>
              {pending === "protection" && <span className="spinner dark" />}
              {pending === "protection" ? "Evaluating reserve spend…" : "Simulate price drop to $0.15"}
            </button>
            {protectionError && <p className="error" role="alert">{protectionError}</p>}
            {protection && (
              <>
                <dl className="amounts">
                  <div><dt>Health factor after price drop</dt><dd>{formatAda(protection.healthBefore)}</dd></div>
                  <div><dt>Top-up from reserve</dt><dd>{formatAda(protection.topUpLovelace)} tADA</dd></div>
                  <div><dt>Reserve remaining</dt><dd>{formatAda(protection.reserveAfter)} tADA</dd></div>
                  <div><dt>Projected health factor after top-up</dt><dd>{formatAda(protection.healthAfter)}</dd></div>
                </dl>
                <p className="caption" role="status">Reserve spend evaluated against the Smart Wallet script. Position recovery is simulated.</p>
              </>
            )}
          </section>
        )}
      </main>
    </>
  );
}
