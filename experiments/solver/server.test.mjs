import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { isAddress } from "viem";
import { shared, vectors } from "./shared.mjs";
import { addressCredentials, allowsBorrow, checkLock, encodeRecipient, testAddress } from "./cardano.mjs";

const { API_PATHS, API_ROUTES, FRONTEND_DEV_ORIGIN, RISK_PARAMS, termsCommitment, isApiError } = shared;
const vector = vectors.vectors[0];
const lockHash = "17".repeat(32);
const mockFailureNonce = "fa".repeat(16);
const bridgePendingNonce = "fb".repeat(16);

test("D2 hash vectors agree and the same lock is authorized independently of JSON key order", () => {
  for (const v of vectors.vectors) {
    assert.equal(termsCommitment(v.terms), v.commitment);
    const reordered = Object.fromEntries(Object.entries(v.terms).reverse());
    assert.equal(termsCommitment(reordered), v.commitment);
  }
  const { terms, commitment } = vector;
  const deployment = { policyId: "ba".repeat(28), lockAddress: "script-address" };
  const input = { txHash: lockHash, outputIndex: 3 };
  const lock = { input, output: { address: deployment.lockAddress, plutusData: "cbor",
    amount: [{ unit: "lovelace", quantity: "250000000" }, { unit: deployment.policyId + commitment, quantity: "1" }] } };
  const datum = { owner: addressCredentials(terms.ownerAddress).payment, termsCommitment: commitment,
    collateral: 250_000_000n, borrowAmount: 25_000_000n };
  const check = { terms, commitment, lock, datum, deployment, liveRef: input, blockTimeMs: terms.expiresAt };
  assert.equal(checkLock(check), "LOCK_CONFIRMED");
  assert.equal(checkLock({ ...check, liveRef: null }), "LOCK_UNAVAILABLE");
  assert.equal(checkLock({ ...check, liveRef: { ...input, outputIndex: 1 } }), "LOCK_UNAVAILABLE");
  assert.equal(checkLock({ ...check, blockTimeMs: terms.expiresAt + 1 }), "QUOTE_EXPIRED");
  for (const override of [{ owner: "fe".repeat(28) }, { termsCommitment: "ff".repeat(32) },
    { borrowAmount: 25_000_001n }, { collateral: 249_999_999n }]) {
    assert.equal(checkLock({ ...check, datum: { ...datum, ...override } }), "COMMITMENT_MISMATCH");
  }
  for (const override of [{ address: "wrong-script" }, { plutusData: null }, { amount: [{ unit: "lovelace", quantity: "250000000" }] },
    { amount: [{ unit: "lovelace", quantity: "249999999" }, lock.output.amount[1]] },
    { amount: [lock.output.amount[0], { ...lock.output.amount[1], quantity: "2" }] }]) {
    assert.equal(checkLock({ ...check, lock: { ...lock, output: { ...lock.output, ...override } } }), "COMMITMENT_MISMATCH");
  }
  assert.equal(allowsBorrow(250_000_000n, 25_000_000n), true);
  assert.equal(allowsBorrow(250_000_000n, 25_000_001n), false);
  assert.equal(allowsBorrow(10_000_000_000n, 100_000_001n), false);
  assert.equal(allowsBorrow(250_000_000n, 0n), false);
});

test("Circle encoding for all supported Cardano address types", () => {
  const payment = "11".repeat(28);
  const stake = "22".repeat(28);
  for (const [type, paymentTag, stakeTag] of [[0, "01", "01"], [1, "02", "01"], [2, "01", "02"], [3, "02", "02"],
    [6, "01", ""], [7, "02", ""]]) {
    const addr = testAddress(type, payment, stakeTag ? stake : "");
    const result = encodeRecipient(addr);
    assert.equal(result.remoteRecipient, "0x000000" + paymentTag + payment);
    assert.equal(result.hookData, stakeTag ? "0x" + "00".repeat(66) + stakeTag + stake : "0x");
  }
  assert.throws(() => encodeRecipient(testAddress(4, payment)));
  assert.throws(() => encodeRecipient(testAddress(6, payment, stake)));
  assert.throws(() => encodeRecipient(testAddress(0, payment)));
  const valid = testAddress(6, payment);
  assert.throws(() => encodeRecipient(valid.slice(0, -1) + (valid.endsWith("q") ? "p" : "q")));
});

test("browser-facing Hono probe on a real loopback socket", async t => {
  let now = vector.terms.expiresAt - 60_000;
  const orders = new Map();
  let bridgeEvidence = false;
  const app = new Hono();
  app.use("*", cors({ origin: FRONTEND_DEV_ORIGIN }));
  const error = (c, code, status = 400) => c.json({ error: { code, message: code } }, status);
  const { minSolverHealthFactor, ...riskConfig } = RISK_PARAMS;
  app.get(API_ROUTES.health, c => c.json({ ok: true, mock: true }));
  app.get(API_ROUTES.config, c => c.json({ ...riskConfig, simulatedPrice: true, adaUsdPrice: 0.4, maxBorrowUsdc: 100 }));
  app.post(API_ROUTES.orders, async c => {
    let request;
    try { request = await c.req.json(); } catch { return error(c, "INVALID_REQUEST"); }
    const { terms, lockTxHash } = request ?? {};
    if (!terms || !/^[a-f0-9]{64}$/.test(lockTxHash ?? "")) return error(c, "INVALID_REQUEST");
    let commitment;
    try {
      commitment = termsCommitment(terms);
      const { receiveChain, receiveAddress, receiveAsset } = terms;
      if (receiveChain === "ethereum-sepolia" && !(receiveAsset === "USDC" && isAddress(receiveAddress))) {
        return error(c, "INVALID_REQUEST");
      }
      if (receiveChain === "cardano-preprod" && receiveAsset !== "USDCx") return error(c, "INVALID_REQUEST");
      if (receiveChain === "cardano-preprod") encodeRecipient(receiveAddress);
    } catch { return error(c, "INVALID_REQUEST"); }
    const previous = orders.get(lockTxHash);
    if (previous) {
      if (previous.commitment !== commitment) return error(c, "COMMITMENT_MISMATCH");
      return c.json({ orderId: lockTxHash }, 200);
    }
    if (terms.expiresAt < now) return error(c, "QUOTE_EXPIRED");
    if (!allowsBorrow(BigInt(terms.collateralLovelace), BigInt(terms.borrowAmount))) return error(c, "LTV_TOO_HIGH");
    orders.set(lockTxHash, { terms, commitment, createdAt: now });
    return c.json({ orderId: lockTxHash }, 201);
  });
  app.get(API_ROUTES.order, c => {
    const id = c.req.param("id");
    const row = orders.get(id);
    if (!row) return error(c, "INVALID_REQUEST", 404);
    const elapsed = now - row.createdAt;
    const stages = [["lock", 5000], ["borrow", 10000], ["deliver", 15000]].map(([name, at], index) => {
      if (name === "deliver" && row.terms.nonce === bridgePendingNonce && !bridgeEvidence) {
        const stageError = elapsed - 10_000 >= shared.DELIVERY_DELAYED_AFTER_MS
          ? { error: { code: "DELIVERY_DELAYED", message: "Still awaiting Cardano evidence" } } : {};
        return { name, state: elapsed >= 10_000 ? "submitted" : "pending", updatedAt: now, ...stageError };
      }
      const failed = name === "deliver" && elapsed >= at && row.terms.nonce === mockFailureNonce;
      const state = failed ? "failed" : elapsed >= at ? "confirmed" : index === 0 || elapsed >= at - 5000 ? "submitted" : "pending";
      const stageError = failed ? { error: { code: "DELIVERY_DELAYED", message: "Mock delivery failure" } } : {};
      return { name, state, updatedAt: now, ...stageError };
    });
    return c.json({ id, lockTxHash: id, terms: row.terms, createdAt: row.createdAt, stages });
  });
  app.get(API_ROUTES.positions, c => {
    const owner = c.req.query("owner");
    if (!owner) return error(c, "INVALID_REQUEST");
    return c.json(Array.from(orders).flatMap(([orderId, row]) => {
      if (row.terms.nonce === bridgePendingNonce && !bridgeEvidence) return [];
      if (row.terms.ownerAddress !== owner || now - row.createdAt < 15000 || row.terms.nonce === mockFailureNonce) return [];
      const { ownerAddress, collateralLovelace, borrowAmount, borrowAsset, marketId } = row.terms;
      const liquidationPriceUsd = Number(borrowAmount) / (Number(collateralLovelace) * 0.65);
      return [{ orderId, ownerAddress, collateralLovelace, borrowAmount, borrowAsset, marketId,
        adaUsdPrice: 0.4, liquidationPriceUsd, healthFactor: 0.4 / liquidationPriceUsd, status: "active" }];
    }));
  });

  const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 });
  await once(server, "listening");
  t.after(() => server.close());
  const call = (path, options) => fetch("http://127.0.0.1:" + server.address().port + path, options);
  const post = (terms, hash = lockHash) => call(API_PATHS.orders, {
    method: "POST", body: JSON.stringify({ terms, lockTxHash: hash }), headers: { "content-type": "application/json" },
  });
  const preflight = await call(API_PATHS.orders, { method: "OPTIONS", headers: {
    origin: FRONTEND_DEV_ORIGIN, "access-control-request-method": "POST", "access-control-request-headers": "content-type",
  } });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), FRONTEND_DEV_ORIGIN);
  assert.deepEqual(await (await call(API_PATHS.health)).json(), { ok: true, mock: true });
  const config = await (await call(API_PATHS.config)).json();
  assert.equal(config.simulatedPrice, true);
  assert.equal(config.aaveBorrowApr, undefined);
  const created = await post(vector.terms);
  assert.equal(created.status, 201);
  assert.deepEqual(await created.json(), { orderId: lockHash });
  const duplicate = await post(vector.terms);
  assert.equal(duplicate.status, 200);
  assert.deepEqual(await duplicate.json(), { orderId: lockHash });
  assert.equal((await post({ ...vector.terms, nonce: "f1".repeat(16) })).status, 400);
  const highLtv = await post({ ...vector.terms, borrowAmount: "25000001" }, "a1".repeat(32));
  assert.equal(highLtv.status, 400);
  assert.equal((await highLtv.json()).error.code, "LTV_TOO_HIGH");
  const invalidHash = await post(vector.terms, "bad");
  assert.equal(invalidHash.status, 400);
  assert.ok(isApiError(await invalidHash.json()));
  assert.equal((await post({ ...vector.terms, receiveAddress: "mock-fail" }, "fb".repeat(32))).status, 400);
  const mockFailure = "fa".repeat(32);
  const bridgePending = "fb".repeat(32);
  assert.equal((await post({ ...vector.terms, nonce: bridgePendingNonce }, bridgePending)).status, 201);
  assert.equal((await post({ ...vector.terms, nonce: mockFailureNonce }, mockFailure)).status, 201);

  const states = async () => (await (await call(API_PATHS.order(lockHash))).json()).stages.map(stage => stage.state);
  assert.deepEqual(await states(), ["submitted", "pending", "pending"]);
  now += 5000;
  assert.deepEqual(await states(), ["confirmed", "submitted", "pending"]);
  now += 5000;
  assert.deepEqual(await states(), ["confirmed", "confirmed", "submitted"]);
  now += 5000;
  assert.deepEqual(await states(), ["confirmed", "confirmed", "confirmed"]);
  assert.equal((await (await call(API_PATHS.order(mockFailure))).json()).stages[2].state, "failed");
  assert.equal((await call(API_PATHS.order("missing"))).status, 404);
  const positions = await (await call(API_PATHS.positions(vector.terms.ownerAddress))).json();
  assert.equal(positions.length, 1);
  assert.ok(Math.abs(positions[0].healthFactor - 2.6) < 1e-9);
  assert.deepEqual(await (await call(API_PATHS.positions("other-owner"))).json(), []);
  const bridgeStage = async () => (await (await call(API_PATHS.order(bridgePending))).json()).stages[2];
  assert.equal((await bridgeStage()).state, "submitted");
  assert.equal((await bridgeStage()).error, undefined);
  now += shared.DELIVERY_DELAYED_AFTER_MS;
  const delayed = await bridgeStage();
  assert.equal(delayed.state, "submitted");
  assert.equal(delayed.error.code, "DELIVERY_DELAYED");
  bridgeEvidence = true;
  assert.equal((await bridgeStage()).state, "confirmed");
  assert.equal((await bridgeStage()).error, undefined);
});
