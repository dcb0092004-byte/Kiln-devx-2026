import assert from "node:assert/strict";
import { join } from "node:path";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { setTimeout } from "node:timers/promises";
import { checkout, shared } from "./shared.mjs";
import { checkLock } from "./cardano.mjs";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const api = new URL(process.env.INDEXER_URL ?? "http://127.0.0.1:8080/api/v1/");
const admin = new URL(process.env.YACI_ADMIN_URL ?? "http://127.0.0.1:10000");
assert.equal(api.hostname, "127.0.0.1", "Run only against a local Yaci chain");
assert.equal(admin.hostname, "127.0.0.1");
const root = pathToFileURL(join(checkout, "off-chain/dist/"));
const { MeshWallet, YaciProvider } = await import(pathToFileURL(join(checkout, "off-chain/node_modules/@meshsdk/core/dist/index.js")));
const { KilnContract, decodeLockDatum, earliestRefundAfter, launchSettings, paymentKeyHashOf, settingsRefFor } =
  await import(new URL("index.js", root));
const { resolveNetwork, waitForTx, waitUntil } = await import(new URL("node.js", root));
const provider = new YaciProvider(api.href, admin.href.replace(/\/$/, ""));
const words = () => MeshWallet.brew();
async function newWallet() {
  const mnemonic = words();
  const wallet = new MeshWallet({
    networkId: 0, fetcher: provider, submitter: provider, key: { type: "mnemonic", words: mnemonic },
  });
  await wallet.init();
  return { wallet, address: await wallet.getChangeAddress(), mnemonic };
}
async function submit(built) {
  await built.sign();
  await built.submit();
  return built.txHash;
}
async function poll(fn, condition, message) {
  for (let attempt = 0; attempt < 60; attempt++) {
    const value = await fn();
    if (condition(value)) return value;
    await setTimeout(1000);
  }
  assert.fail(message);
}

const user = await newWallet();
const solver = await newWallet();
await provider.addressTopup(user.address, "10");
await provider.addressTopup(user.address, "1500");
await provider.addressTopup(user.address, "1500");
await poll(() => provider.fetchAddressUTxOs(user.address), value => value.length >= 3, "Wallet funding must be indexed");
const network = await resolveNetwork({
  network: "preprod", networkId: 0, provider: { kind: "yaci", url: api.href, adminUrl: admin.href }, mnemonic: user.mnemonic,
}, provider);
const initial = await launchSettings({ provider, wallet: user.wallet, network, applyDelay: 0 });
const settingsTx = await submit(initial.built);
await waitForTx(provider, settingsTx, user.address);
const deployment = { network: "devnet", settings: settingsRefFor(initial.deployment, 0), minFeeLovelace: "1500000",
  minRefundDelayMs: 30_000, solverPkh: paymentKeyHashOf(solver.address) };
const kiln = new KilnContract({ provider, network, wallet: user.wallet, deployment });
const now = Date.now();
const recipient = privateKeyToAccount(generatePrivateKey()).address;
const terms = {
  version: 1, marketId: "aave-v3-sepolia-usdc", borrowAsset: "USDC", borrowAmount: "25000000",
  collateralLovelace: "250000000", receiveChain: "ethereum-sepolia", receiveAddress: recipient,
  receiveAsset: "USDC", ownerAddress: user.address, expiresAt: now + 60_000, nonce: shared.newNonce(),
};
const refundAt = earliestRefundAfter(deployment, terms, now);
const lockTx = await submit(await kiln.buildLock({ terms, feeLovelace: 2_000_000n, refundAfterMs: refundAt, now }));
await waitForTx(provider, lockTx, user.address);
const lock = await poll(() => kiln.findLockByTx(lockTx), Boolean, "Lock unavailable");
const datum = decodeLockDatum(lock);
const script = kiln.getScripts();
const indexed = await provider.get("txs/" + lockTx);
assert.equal(indexed.invalid, false);
const block = Number.isSafeInteger(indexed.block_time) ? null : await provider.get("blocks/" + (indexed.block ?? indexed.block_height));
const blockTime = indexed.block_time ?? block?.time;
assert.ok(Number.isSafeInteger(blockTime), JSON.stringify({ lockTx, txKeys: Object.keys(indexed), blockKeys: Object.keys(block ?? {}) }));
const check = { terms, commitment: shared.termsCommitment(terms), lock, datum, deployment: script,
  blockTimeMs: blockTime * 1000 };
const byRef = locks => locks.find(({ input }) => input.txHash === lockTx && input.outputIndex === lock.input.outputIndex)?.input;
assert.equal(checkLock({ ...check, liveRef: byRef(await kiln.listLocks(datum.owner)) }), "LOCK_CONFIRMED");
const tampered = { ...terms, receiveAddress: "0x" + "cd".repeat(20) };
assert.equal(checkLock({ ...check, terms: tampered, commitment: shared.termsCommitment(tampered),
  liveRef: lock.input }), "COMMITMENT_MISMATCH");
if (process.argv.includes("--with-fork")) {
  const runner = fileURLToPath(new URL("./sepolia-fork.mjs", import.meta.url));
  const child = spawn(process.execPath, [runner, terms.receiveAddress, terms.borrowAmount], { stdio: "inherit" });
  const [code] = await once(child, "exit");
  assert.equal(code, 0, "Aave fork must deliver to the recipient committed in the live Cardano lock");
  console.log({ lockTx, outputIndex: lock.input.outputIndex, termsCommitment: check.commitment, recipient });
} else {
  await assert.rejects(kiln.buildRefund(lock), /Refund opens/);
  await waitUntil(provider, refundAt);
  const refundTx = await submit(await kiln.buildRefund(lock, { now: refundAt }));
  await waitForTx(provider, refundTx, user.address);
  await poll(() => kiln.listLocks(datum.owner), locks => !byRef(locks), "Refunded lock must leave the live set");
  assert.ok(await kiln.findLockByTx(lockTx), "The historical lock must still exist after refund");
  assert.equal(checkLock({ ...check, liveRef: byRef(await kiln.listLocks(datum.owner)) }), "LOCK_UNAVAILABLE");
  console.log({ settingsTx, lockTx, refundTx, outputIndex: lock.input.outputIndex, lockAddress: script.lockAddress });
}
