import assert from "node:assert/strict";
import { test } from "node:test";
import { previewIntent } from "../src/agent/intent";
import { evaluatePreview } from "../src/smart-wallet/demo-transaction";
import { planWallet, previewBalance, previewRules } from "../src/smart-wallet/plan";
import { protectionPlan } from "../src/smart-wallet/protection";

test("preview agent extracts the request and the wallet evaluates a deposit followed by an authorized spend", async () => {
  const intent = previewIntent("Borrow 25 USDC on Sepolia");
  const plan = planWallet(intent, previewRules, previewBalance);
  assert.equal(plan.collateralLovelace, "250000000");
  assert.equal(plan.feeLovelace, "1500000");
  const preview = await evaluatePreview(plan);
  assert.equal(preview.evaluated, true);
  assert.equal(preview.depositLovelace, "298500000");
  assert.deepEqual(preview.outputs.map(output => output.lovelace), ["250000000", "50000000"]);
  assert.ok(BigInt(preview.networkFee) > 0n);
});

test("rejects ambiguous input and a lock that cannot leave wallet change", () => {
  assert.throws(() => previewIntent("Borrow some USDC"));
  assert.throws(() => planWallet(previewIntent("Borrow 35 USDC"), previewRules, previewBalance), /continuation/);
});

test("the Smart Wallet validator rejects a spend from an unapproved key", async () => {
  const plan = planWallet(previewIntent("Borrow 25 USDC"), previewRules, previewBalance);
  await assert.rejects(evaluatePreview(plan, "78".repeat(28)), /script|evaluat/i);
});

test("liquidation protection uses the minimum reserve top-up for its target", async () => {
  const plan = planWallet(previewIntent("Borrow 25 USDC"), previewRules, previewBalance);
  const protection = protectionPlan(plan);
  assert.equal(protection.healthBefore, "975000");
  assert.equal(protection.healthAfter, "1100000");
  assert.equal(protection.topUpLovelace, "32051283");
  assert.equal(protection.reserveAfter, "17948717");
  const executed = await evaluatePreview({
    ...plan, walletBalance: plan.walletAfter, collateralLovelace: protection.topUpLovelace,
    walletAfter: protection.reserveAfter, feeLovelace: "0",
  });
  assert.deepEqual(executed.outputs.map(output => output.lovelace), ["32051283", "17948717"]);
  assert.throws(() => protectionPlan(plan, 400_000n), /threshold/);
  assert.throws(() => protectionPlan(plan, 100_000n), /reserve/);
});
