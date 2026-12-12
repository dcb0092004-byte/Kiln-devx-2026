import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { encodeAbiParameters, toFunctionSelector } from "viem";
import { AAVE_SEPOLIA_POOL, AAVE_SEPOLIA_USDC, AAVE_SEPOLIA_WETH, CIRCLE_SEPOLIA_USDC, DELIVERY_DELAYED_AFTER_MS,
  RISK_PARAMS, termsCommitment } from "@kiln/shared";
import { appFor, MOCK_FAILURE_NONCE, MOCK_SIMULATED_NONCE, originAllowed, toView } from "../dist/api.js";
import { credentials, encodeRecipient } from "../dist/cardano.js";
import { Evm, Outbox } from "../dist/evm.js";
import { Pipeline } from "../dist/pipeline.js";
import { Store } from "../dist/store.js";

const vector = JSON.parse(readFileSync(new URL("../../shared/test-vectors.json", import.meta.url))).vectors[0];
const hash = "31".repeat(32);
const key = "0x" + "64".repeat(20);
const config = {
  mock: false, maxBorrowBase: 100_000_000n, adaPriceBase: 400_000n, bridgeFee: 5_000_000n,
  minHealthWad: 1_500_000_000_000_000_000n, MAX_RETRIES: 1,
  publicConfig: { ...RISK_PARAMS, adaUsdPrice: 0.4, simulatedPrice: true, maxBorrowUsdc: 100 },
};
function makeTerms(overrides = {}) {
  return { ...vector.terms, expiresAt: Date.now() + 600_000, ...overrides };
}

test("Aave top-up leaves room for debt accrued before the post-supply check", async t => {
  const wethPrice = 400_000_000_000n;
  let collateral = 181_818_184n;
  let debt = 100_000_000n;
  let available = 45_000_000n;
  const accountData = toFunctionSelector("getUserAccountData(address)");
  const assetPrice = toFunctionSelector("getAssetPrice(address)");
  const reserveConfiguration = toFunctionSelector("getConfiguration(address)");
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    const { id, method, params: [{ data }] } = JSON.parse(options.body);
    assert.equal(method, "eth_call");
    const selector = data.slice(0, 10);
    let values;
    if (selector === accountData) values = [collateral, debt, available, 8250n, 8000n, 0n];
    else if (selector === assetPrice) values = [data.endsWith(AAVE_SEPOLIA_USDC.slice(2).toLowerCase()) ? 100_000_000n : wethPrice];
    else if (selector === reserveConfiguration) values = [(8250n << 16n) + 8000n];
    else assert.fail("Unexpected Aave call " + selector);
    const result = encodeAbiParameters(values.map(() => ({ type: "uint256" })), values);
    return Response.json({ jsonrpc: "2.0", id, result });
  });
  const evm = new Evm("http://127.0.0.1:8545", "0x" + "22".repeat(32));
  const amount = 25_000_000n;
  const supply = await evm.collateralNeeded(amount, config.minHealthWad);
  assert.ok(supply > 0n);
  collateral += supply * wethPrice / 10n ** 18n;
  debt += 1700n;
  available = collateral * 8000n / 10000n - debt;
  assert.equal(await evm.collateralNeeded(amount, config.minHealthWad), 0n);
});
const create = (app, terms, lockTxHash = hash) => app.request("/orders", {
  method: "POST", headers: { "content-type": "application/json", origin: "http://localhost:3000" },
  body: JSON.stringify({ terms, lockTxHash }),
});

test("mock HTTP, shared shapes, address encoding and exact risk boundary", async t => {
  const store = new Store(":memory:");
  t.after(() => store.close());
  let now = Date.now();
  const app = appFor({ conf: { ...config, mock: true }, store, ready: false, clock: () => now });
  const terms = makeTerms();
  const accept = await create(app, terms);
  assert.equal(accept.status, 201);
  assert.equal(accept.headers.get("access-control-allow-origin"), "http://localhost:3000");
  assert.deepEqual(await accept.json(), { orderId: hash });
  assert.equal((await create(app, terms)).status, 200);
  const tooHigh = await create(app, { ...terms, borrowAmount: "25000001" }, "32".repeat(32));
  assert.equal(tooHigh.status, 400);
  assert.equal((await tooHigh.json()).error.code, "LTV_TOO_HIGH");
  assert.equal((await create(app, { ...terms, receiveAddress: "mock-fail" })).status, 400);
  assert.equal((await create(app, { ...terms, nonce: MOCK_FAILURE_NONCE }, "fa".repeat(32))).status, 201);
  assert.equal((await create(app, { ...terms, nonce: MOCK_SIMULATED_NONCE }, "fd".repeat(32))).status, 201);
  assert.deepEqual(await (await app.request("/health")).json(), { ok: true, mock: true });
  assert.equal((await (await app.request("/config")).json()).simulatedPrice, true);
  assert.equal((await app.request("/orders/missing")).status, 404);
  const states = async (id = hash) => (await (await app.request("/orders/" + id)).json()).stages.map(stage => stage.state);
  assert.deepEqual(await states(), ["submitted", "pending", "pending"]);
  now += 5000;
  assert.deepEqual(await states(), ["confirmed", "submitted", "pending"]);
  now += 5000;
  assert.deepEqual(await states(), ["confirmed", "confirmed", "submitted"]);
  now += 5000;
  assert.deepEqual(await states(), ["confirmed", "confirmed", "confirmed"]);
  assert.deepEqual(await states("fa".repeat(32)), ["confirmed", "confirmed", "failed"]);
  assert.deepEqual(await states("fd".repeat(32)), ["confirmed", "confirmed", "simulated"]);
  const positions = await (await app.request("/positions?owner=" + terms.ownerAddress)).json();
  assert.equal(positions.length, 1);
  assert.ok(Math.abs(positions[0].healthFactor - 2.6) < 1e-9);
  assert.equal(encodeRecipient(terms.receiveAddress).remoteRecipient,
    "0x00000001" + credentials(terms.receiveAddress).payment);
});

test("CORS allows the configured origins and one-label wildcards only", async t => {
  const patterns = ["https://kiln-*.vercel.app", "http://localhost:3000"];
  assert.ok(originAllowed(patterns, "http://localhost:3000"));
  assert.ok(originAllowed(patterns, "https://kiln-devx-2026.vercel.app"));
  assert.ok(originAllowed(patterns, "https://kiln-git-main-team.vercel.app"));
  assert.ok(!originAllowed(patterns, "https://kiln-.vercel.app"));
  assert.ok(!originAllowed(patterns, "https://kiln-a.b.vercel.app"));
  assert.ok(!originAllowed(patterns, "https://kiln-x.vercel.app.evil.example"));
  assert.ok(!originAllowed(patterns, "http://localhost:3001"));
  const store = new Store(":memory:");
  t.after(() => store.close());
  const allowed = async (app, origin) => (await app.request("/health", { headers: { origin } })).headers.get("access-control-allow-origin");
  const fallback = appFor({ conf: { ...config, mock: true }, store, ready: false });
  assert.equal(await allowed(fallback, "http://localhost:3000"), "http://localhost:3000");
  assert.equal(await allowed(fallback, "https://kiln-devx-2026.vercel.app"), null);
  const hosted = appFor({ conf: { ...config, mock: true, corsOrigins: patterns }, store, ready: false });
  assert.equal(await allowed(hosted, "https://kiln-devx-2026.vercel.app"), "https://kiln-devx-2026.vercel.app");
  assert.equal(await allowed(hosted, "https://evil.example"), null);
});

function fakeChain() {
  let nonce = 0;
  const broadcasts = [];
  const receipts = new Map();
  const data = new Map();
  const evm = {
    broadcasts,
    async prepare({ data: action }) {
      const n = nonce++;
      const raw = "0x" + (n + 1).toString(16).padStart(2, "0");
      const hash = "0x" + (n + 1).toString(16).padStart(64, "0");
      data.set(raw, { hash, action });
      return { nonce: n, hash, raw };
    },
    async receipt(hash) { return receipts.get(hash); },
    async broadcast(raw) {
      const { hash, action } = data.get(raw);
      broadcasts.push(action);
      receipts.set(hash, { hash, status: "success", blockNumber: 1n, logs: [] });
      throw new Error("Node accepted the tx but the reply was lost");
    },
    async balance(asset) { return asset === AAVE_SEPOLIA_WETH ? 10n ** 18n : 100_000_000n; },
    async allowance() { return 100_000_000n; },
    async collateralNeeded() { return 0n; },
    approve() { return { data: "approve" }; },
    supply() { return { data: "supply" }; },
    borrow() { return { data: "borrow" }; },
    transfer() { return { data: "transfer" }; },
    deposit(addr, amount, fee) { assert.equal(amount + fee, 30_000_000n); return { data: "deposit" }; },
    async bridgeReady() { return true; },
    verifyBorrow() { return true; },
    verifyTransfer() { return true; },
    async depositEvidence() { return { logIndex: 5, blockTime: Date.now(), value: "30000000" }; },
  };
  return evm;
}

function fixture(terms) {
  let live = true, minted, refunded = false;
  const lock = { index: 0, height: 100, time: Date.now(), datum: {
    owner: credentials(terms.ownerAddress).payment, collateral: BigInt(terms.collateralLovelace),
    borrow: BigInt(terms.borrowAmount), commitment: termsCommitment(terms), refundAfter: BigInt(Date.now() + 3600_000),
  } };
  return {
    control(input) { ({ live = live, minted = minted, refunded = refunded } = input); },
    async lock() { return lock; }, async live() { return live; },
    async positionChange() { return refunded ? { refunded } : undefined; }, async tip() { return 200; }, async mint() { return minted; },
  };
}

test("outbox recovers a signed transaction before and after ambiguous broadcast", async () => {
  const folder = mkdtempSync(join(tmpdir(), "kiln-runtime-"));
  const db = join(folder, "state.db");
  const evm = fakeChain();
  let store = new Store(db);
  try {
    const prepared = await evm.prepare(evm.borrow());
    store.insert({ ...prepared, id: hash, action: "borrow", attempt: 1, status: "pending" });
    store.close();
    store = new Store(db);
    await new Outbox(store, evm, 1).run(hash, "borrow", () => assert.fail("must reuse signature"));
    store.close();
    store = new Store(db);
    const result = await new Outbox(store, evm, 1).run(hash, "borrow", () => assert.fail("must reuse signature"));
    assert.equal(result.hash, prepared.hash);
    assert.equal(result.status, "success");
    assert.deepEqual(evm.broadcasts, ["borrow"]);
  } finally { store.close(); rmSync(folder, { recursive: true, force: true }); }
});

test("a valid Cardano order replaces an unverified candidate and pays out once on Sepolia", async t => {
  const store = new Store(":memory:");
  t.after(() => store.close());
  const terms = makeTerms({ receiveChain: "ethereum-sepolia", receiveAsset: "USDC", receiveAddress: key });
  const cardano = fixture(terms);
  const evm = fakeChain();
  const pipeline = new Pipeline(store, cardano, evm, config, id => assert.fail(id));
  const app = appFor({ conf: config, store, ready: true });
  assert.equal((await create(app, { ...terms, nonce: "ff".repeat(16) })).status, 201);
  await pipeline.tick();
  assert.equal(store.get(hash).error.code, "COMMITMENT_MISMATCH");
  assert.equal((await create(app, terms)).status, 200);
  for (let i = 0; i < 9; ++i) await pipeline.tick();
  assert.equal(store.get(hash).phase, "delivered");
  assert.deepEqual(evm.broadcasts, ["borrow", "transfer"]);
  assert.deepEqual(toView(store.get(hash), Date.now(), false).stages.map(step => step.state), ["confirmed", "confirmed", "confirmed"]);
});

test("a saved borrow resumes after confirmation before the order state was written", async t => {
  const store = new Store(":memory:");
  t.after(() => store.close());
  const terms = makeTerms({ receiveChain: "ethereum-sepolia", receiveAsset: "USDC", receiveAddress: key });
  const cardano = fixture(terms);
  const evm = fakeChain();
  const pipeline = new Pipeline(store, cardano, evm, config, id => assert.fail(id));
  const app = appFor({ conf: config, store, ready: true });
  await create(app, terms);
  await pipeline.tick();
  const prepared = await evm.prepare(evm.borrow());
  store.insert({ ...prepared, id: hash, action: "borrow", attempt: 1, status: "pending" });
  await evm.broadcast(prepared.raw).catch(() => undefined);
  cardano.control({ live: false, refunded: true });
  evm.collateralNeeded = () => assert.fail("recovery must not estimate a second borrow");
  await pipeline.tick();
  assert.equal(store.get(hash).phase, "borrowed");
  assert.equal(store.get(hash).refunded, true);
  assert.deepEqual(evm.broadcasts, ["borrow"]);
});

test("check live collateral again before preparing a borrow", async t => {
  const store = new Store(":memory:");
  t.after(() => store.close());
  const terms = makeTerms({ receiveChain: "ethereum-sepolia", receiveAsset: "USDC", receiveAddress: key });
  const evm = fakeChain();
  const cardano = fixture(terms);
  const pipeline = new Pipeline(store, cardano, evm, config, id => assert.fail(id));
  const app = appFor({ conf: config, store, ready: true });
  await create(app, terms);
  await pipeline.tick();
  cardano.control({ live: false });
  await pipeline.tick();
  assert.equal(store.get(hash).phase, "failed");
  assert.deepEqual(evm.broadcasts, []);
});

test("P1 reserves gross Circle USDC and confirms a late mint after a restart without re-depositing", async t => {
  const folder = mkdtempSync(join(tmpdir(), "kiln-relaying-"));
  const db = join(folder, "state.db");
  let store = new Store(db);
  t.after(() => { store.close(); rmSync(folder, { recursive: true, force: true }); });
  const terms = makeTerms();
  const evm = fakeChain();
  const cardano = fixture(terms);
  let pipeline = new Pipeline(store, cardano, evm, config, id => assert.fail(id));
  const app = appFor({ conf: config, store, ready: true });
  assert.equal((await create(app, terms)).status, 201);
  for (let i = 0; i < 10; ++i) await pipeline.tick();
  const waiting = store.get(hash);
  assert.equal(waiting.phase, "relaying");
  assert.equal(waiting.depositLogIndex, 5);
  assert.deepEqual(evm.broadcasts, ["borrow", "deposit"]);
  const minute = 60_000;
  assert.equal(DELIVERY_DELAYED_AFTER_MS, 45 * minute);
  const delayStarts = waiting.deliverySubmittedAt + 45 * minute;
  // A later relay update must not reset the elapsed time shown in the UI.
  const relaying = { ...waiting, updatedAt: waiting.deliverySubmittedAt + minute };
  for (const now of [waiting.deliverySubmittedAt + 15 * minute, delayStarts - 1]) {
    const stage = toView(relaying, now, false).stages[2];
    assert.equal(stage.state, "submitted");
    assert.equal(stage.updatedAt, waiting.deliverySubmittedAt);
    assert.equal(stage.error, undefined);
  }

  store.close();
  store = new Store(db);
  pipeline = new Pipeline(store, cardano, evm, config, id => assert.fail(id));
  await pipeline.tick();
  const delayed = toView(store.get(hash), delayStarts, false).stages[2];
  assert.equal(delayed.state, "submitted");
  assert.equal(delayed.error.code, "DELIVERY_DELAYED");
  assert.equal(delayed.txHash, waiting.deliverHash);
  cardano.control({ minted: "ae".repeat(32) });
  await pipeline.tick();
  const completed = store.get(hash);
  assert.equal(completed.deliverHash, waiting.deliverHash);
  const stage = toView(completed, delayStarts + 60_000, false).stages[2];
  assert.equal(stage.state, "confirmed");
  assert.equal(stage.txHash, "ae".repeat(32));
  assert.equal(stage.error, undefined);
  assert.deepEqual(evm.broadcasts, ["borrow", "deposit"]);
});

test("read-only real mode and missing P1 fee cannot enqueue new orders", async t => {
  const store = new Store(":memory:");
  t.after(() => store.close());
  const readOnly = appFor({ conf: config, store, ready: false });
  assert.deepEqual(await (await readOnly.request("/health")).json(), { ok: true, mock: false });
  assert.equal((await create(readOnly, makeTerms())).status, 503);
  const missingFee = appFor({ conf: { ...config, bridgeFee: undefined }, store, ready: true });
  assert.equal((await create(missingFee, makeTerms())).status, 503);
  assert.deepEqual(store.all(), []);
  const evmTerms = makeTerms({ receiveChain: "ethereum-sepolia", receiveAsset: "USDC", receiveAddress: key });
  assert.equal((await create(missingFee, evmTerms)).status, 201);
});

test("a definitively unsent borrow releases its nonce after collateral is spent", async t => {
  const store = new Store(":memory:");
  t.after(() => store.close());
  const evm = fakeChain();
  const prepared = await evm.prepare(evm.borrow());
  store.insert({ ...prepared, id: hash, action: "borrow", attempt: 1, status: "pending" });
  const result = await new Outbox(store, evm, 1).run(hash, "borrow", () => assert.fail("must reuse the record"),
    undefined, async () => false);
  assert.equal(result.status, "canceled");
  assert.equal(store.pending(), undefined);
  assert.deepEqual(evm.broadcasts, []);
});

test("a second signing process may not claim the same local database", t => {
  const folder = mkdtempSync(join(tmpdir(), "kiln-writer-"));
  const db = join(folder, "state.db");
  const first = new Store(db);
  const second = new Store(db);
  t.after(() => { first.close(); second.close(); rmSync(folder, { recursive: true, force: true }); });
  first.claimWriter();
  assert.throws(() => second.claimWriter(), /owns this database/);
});

test("position refresh updates collateral without rewriting signed terms or borrowing again", async t => {
  const store = new Store(":memory:");
  t.after(() => store.close());
  const terms = makeTerms({ borrowAmount: "25000000", collateralLovelace: "250000000" });
  const cardano = fixture(terms);
  const evm = fakeChain();
  const conf = { ...config, publicConfig: { ...config.publicConfig, adaUsdPrice: 0.15 } };
  const app = appFor({ conf, store, ready: true });
  store.save({ id: hash, phase: "delivered", terms, commitment: termsCommitment(terms), borrowedAt: Date.now(),
    createdAt: Date.now(), updatedAt: Date.now(), outputIndex: 0, lockHeight: 100 });
  const position = async () => (await (await app.request("/positions?owner=" + terms.ownerAddress)).json())[0];
  assert.ok(Math.abs((await position()).healthFactor - 0.975) < 1e-9);
  cardano.positionChange = async () => ({ continuation: { hash: "55".repeat(32), index: 1, height: 101, collateral: "282051283" } });
  await new Pipeline(store, cardano, evm, config, id => assert.fail(id)).tick();
  assert.equal((await position()).topUpTxHash, "55".repeat(32));
  assert.ok(Math.abs((await position()).healthFactor - 1.1) < 1e-8);
  assert.equal(store.get(hash).terms.collateralLovelace, "250000000");
  assert.deepEqual(evm.broadcasts, []);
});

test("preflight checks terms, routes and liquidity without registering or spending", async t => {
  const store = new Store(":memory:");
  t.after(() => store.close());
  const terms = makeTerms({ receiveChain: "ethereum-sepolia", receiveAsset: "USDC", receiveAddress: key });
  const check = (app, patch = {}) => app.request("/preflight", {
    method: "POST", body: JSON.stringify({ terms: { ...terms, ...patch } }),
  });
  const make = balance => {
    const pipeline = new Pipeline(store, {}, { collateralNeeded: async () => 10n, balance: async () => balance }, config);
    return appFor({ conf: config, store, ready: true, capacity: pipeline.capacity.bind(pipeline) });
  };
  assert.equal((await check(make(10n))).status, 200);
  const insufficient = await check(make(9n));
  assert.equal(insufficient.status, 503);
  assert.equal((await insufficient.json()).error.code, "DELIVERY_UNAVAILABLE");
  assert.equal((await check(make(10n), { collateralLovelace: "1" })).status, 400);
  assert.equal((await check(make(10n), { receiveAddress: "0x" + "00".repeat(20) })).status, 400);
  assert.equal((await check(appFor({ conf: config, store, ready: false }))).status, 503);
  assert.equal(store.all().length, 0);
});

test("USDCx limit and preflight share the same net inventory, including existing reservations", async t => {
  const store = new Store(":memory:");
  t.after(() => store.close());
  let inventory = 20_000_000n;
  const evm = { bridgeReady: async () => true, collateralNeeded: async () => 0n,
    balance: async token => token === CIRCLE_SEPOLIA_USDC ? inventory : 0n };
  const pipeline = new Pipeline(store, {}, evm, config);
  const options = { conf: config, store, ready: true, bridgeLimit: () => pipeline.bridgeLimit(),
    capacity: terms => pipeline.capacity(terms) };
  const app = appFor(options);
  const limit = async () => (await (await app.request("/usdcx-limit")).json()).maxPrincipal;
  const check = borrowAmount => app.request("/preflight", { method: "POST",
    body: JSON.stringify({ terms: makeTerms({ borrowAmount }) }) });
  assert.equal(await limit(), "15000000");
  assert.equal((await check("15000000")).status, 200);
  assert.equal((await check("15000001")).status, 503);
  const terms = makeTerms({ borrowAmount: "4000000" });
  store.save({ id: hash, phase: "borrowed", terms, bridgeFee: "5000000", commitment: termsCommitment(terms),
    createdAt: Date.now(), updatedAt: Date.now() });
  assert.equal(await limit(), "6000000");
  assert.equal(await pipeline.bridgeLimit(hash), 15_000_000n);
  inventory = 4_000_000n;
  assert.equal(await limit(), "0");
  inventory = 200_000_000n;
  assert.equal(await limit(), "100000000");
  const disabled = appFor({ ...options, conf: { ...config, bridgeFee: undefined } });
  assert.equal((await disabled.request("/usdcx-limit")).status, 503);
  evm.bridgeReady = async () => { throw new Error("RPC offline"); };
  assert.equal((await app.request("/usdcx-limit")).status, 503);
  assert.equal((await app.request("/config")).status, 200);
});

test("local price demo requires a live grant and isolates the drop until a real continuation", async t => {
  const store = new Store(":memory:");
  t.after(() => store.close());
  const origin = "http://127.0.0.1:3017";
  let now = Date.now();
  const terms = makeTerms({ collateralLovelace: "530000000", borrowAmount: "50000000" });
  const commitment = termsCommitment(terms);
  const expiresAt = now + 600_000;
  const row = { id: hash, phase: "delivered", terms, commitment, refundAfter: String(expiresAt),
    createdAt: now, updatedAt: now, borrowedAt: now, outputIndex: 0 };
  store.save(row);
  const other = "ee".repeat(32);
  store.save({ ...row, id: other });
  const options = { conf: { ...config, corsOrigins: [origin] }, ready: true, store, clock: () => now };
  const app = appFor({ ...options, localPriceDemo: true });
  const post = (api, path, body, from) => api.request("/orders/" + hash + "/" + path, {
    method: "POST", headers: { "Content-Type": "application/json", ...(from && { Origin: from }) },
    body: JSON.stringify(body) });
  const reserveLovelace = "67950552";
  const grant = { reserveLovelace, expiresAt, commitment };
  const body = { reserveLovelace, ownerAddress: terms.ownerAddress, stressPrice: 0.141509 };
  const watch = () => post(app, "reserve-watch", grant);
  const run = () => post(app, "price-drop", body, origin);
  const positions = async () => (await app.request("/positions?owner=" + terms.ownerAddress)).json();
  assert.equal((await post(appFor(options), "price-drop", body, origin)).status, 404);
  assert.equal((await run()).status, 409);
  assert.equal((await post(app, "reserve-watch", grant, origin)).status, 403);
  assert.equal((await post(app, "reserve-watch", { ...grant, commitment: hash })).status, 409);
  assert.deepEqual(await (await watch()).json(), { trigger: false });
  assert.equal((await positions())[0].priceDrop.state, "ready");
  assert.equal((await post(app, "price-drop", body, "https://other.example")).status, 403);
  assert.equal((await post(app, "price-drop", { ...body, stressPrice: 0.1 }, origin)).status, 409);
  now += 61_000;
  assert.equal((await run()).status, 409);
  await watch();
  assert.equal((await run()).status, 202);
  assert.equal((await run()).status, 409);
  assert.deepEqual(await (await watch()).json(), { trigger: true });
  const [dropped, normal] = await positions();
  assert.equal(dropped.adaUsdPrice, 0.141509);
  assert.ok(dropped.healthFactor < 1);
  assert.equal(normal.adaUsdPrice, 0.4);
  assert.equal(normal.priceDrop, undefined);
  assert.equal((await (await app.request("/config")).json()).adaUsdPrice, 0.4);
  store.save({ ...row, continuation: { collateral: "597950552", hash: other, index: 0, height: 101 } });
  const [confirmed] = await positions();
  assert.equal(confirmed.priceDrop.state, "confirmed");
  assert.equal(confirmed.priceDrop.topUpTxHash, other);
  assert.equal(confirmed.adaUsdPrice, 0.4);
  assert.equal((await run()).status, 409);
  assert.equal((await watch()).status, 409);
  store.save(row);
  now = expiresAt;
  assert.equal((await run()).status, 409);
  assert.equal((await positions())[0].priceDrop.state, "expired");
});
