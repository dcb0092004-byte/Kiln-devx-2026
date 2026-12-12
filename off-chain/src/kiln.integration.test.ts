import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import { type BuiltTx, MeshWallet, YaciProvider } from "@meshsdk/core";
import { newNonce, termsCommitment, type Terms } from "@kiln/shared";
import { describe, expect, it } from "vitest";

import { hasBundledBlueprint } from "./contract.js";
import {
  decodeLockDatum,
  earliestRefundAfter,
  KilnContract,
  type KilnDeployment,
  paymentKeyHashOf,
} from "./kiln.js";
import { resolveNetwork, waitForTx, waitUntil } from "./node.js";
import { launchSettings, ProtocolSettings } from "./settings.js";

// End-to-end test against a real local devnet (Yaci DevKit): launch Settings,
// lock collateral, see an early refund rejected, pause the protocol (a new
// lock is then rejected), and refund while paused. It runs ONLY when a devnet
// is available and the blueprint has been built:
//
//   - INDEXER_URL: written to ../.env by `just -f devnet/Justfile dev`, or
//     exported by the devnet component's ephemeral `just test`.
//   - a bundled blueprint: produced by the on-chain `just build`.
//
// Otherwise it skips, so `just test` stays green with no devnet.

for (const path of ["../.env", ".env.local", ".env"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}

const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();
const canRun = indexerUrl !== "" && hasBundledBlueprint();
const requireDevnet = (process.env.CARDANO_INIT_REQUIRE_DEVNET ?? "").trim() !== "";

if (requireDevnet && indexerUrl !== "" && !hasBundledBlueprint()) {
  describe("Kiln on a Yaci devnet", () => {
    it("must run under CARDANO_INIT_REQUIRE_DEVNET (devnet is live)", () => {
      throw new Error("Devnet is live but no bundled blueprint: build the on-chain component first.");
    });
  });
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function signAndSubmit(built: BuiltTx): Promise<string> {
  await built.sign();
  await built.submit();
  return built.txHash;
}

async function poll<T>(fn: () => Promise<T>, ok: (v: T) => boolean, tries = 60): Promise<T> {
  let last!: T;
  for (let i = 0; i < tries; i++) {
    last = await fn();
    if (ok(last)) return last;
    await wait(1000);
  }
  throw new Error("timed out waiting for the devnet to reach the expected state");
}

async function newWallet(provider: YaciProvider): Promise<{ wallet: MeshWallet; address: string; words: string[] }> {
  const brewed = MeshWallet.brew();
  const words = Array.isArray(brewed) ? brewed : String(brewed).split(" ");
  const wallet = new MeshWallet({
    networkId: 0,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words },
  });
  await wallet.init();
  return { wallet, address: await wallet.getChangeAddress(), words };
}

(canRun ? describe : describe.skip)("Kiln on a Yaci devnet", () => {
  it("locks, tops up with only the Solver, refuses an early refund and new locks while paused, refunds while paused", async () => {
    const provider = new YaciProvider(indexerUrl, adminUrl);
    const user = await newWallet(provider);
    const solver = await newWallet(provider);

    // Yaci's topup amount is in ADA. A small UTxO for collateral, big ones to spend.
    await provider.addressTopup(user.address, "10");
    await provider.addressTopup(user.address, "10000");
    await provider.addressTopup(user.address, "10000");
    await poll(() => provider.fetchAddressUTxOs(user.address), (u) => u.length >= 3);

    await provider.addressTopup(solver.address, "10");
    await provider.addressTopup(solver.address, "100");
    await poll(() => provider.fetchAddressUTxOs(solver.address), (u) => u.length >= 2);

    const network = await resolveNetwork(
      {
        network: "preprod",
        networkId: 0,
        provider: { kind: "yaci", url: indexerUrl, adminUrl },
        mnemonic: user.words,
      },
      provider,
    );

    // Settings, unpaused; the user's key administers it in this test.
    const launch = await launchSettings({ provider, wallet: user.wallet, network, applyDelay: 0 });
    await waitForTx(provider, await signAndSubmit(launch.built), user.address);
    const settings = new ProtocolSettings({
      provider,
      wallet: user.wallet,
      network,
      deployment: launch.deployment,
    });
    expect(await settings.read()).toEqual({ paused: false, pending: null });

    const deployment: KilnDeployment = {
      network: "devnet",
      settings: settings.ref,
      minFeeLovelace: "1500000",
      minRefundDelayMs: 30_000,
      solverPkh: paymentKeyHashOf(solver.address),
    };
    const kiln = new KilnContract({ provider, network, wallet: user.wallet, deployment });

    const makeTerms = (now: number): Terms => ({
      version: 1,
      marketId: "aave-v3-sepolia-usdc",
      borrowAsset: "USDC",
      borrowAmount: "25000000",
      collateralLovelace: "250000000",
      receiveChain: "cardano-preprod",
      receiveAddress: user.address,
      receiveAsset: "USDCx",
      ownerAddress: user.address,
      expiresAt: now + 60_000,
      nonce: newNonce(),
    });

    // Lock.
    let now = Date.now();
    const terms = makeTerms(now);
    const refundAfterMs = earliestRefundAfter(deployment, terms, now);
    const lockTx = await signAndSubmit(
      await kiln.buildLock({ terms, feeLovelace: 2_000_000n, refundAfterMs, now,
        reserve: { amount: 32_051_283n, expiresAt: refundAfterMs } }),
    );
    await waitForTx(provider, lockTx, user.address);

    const lockUtxo = await kiln.findLockByTx(lockTx);
    expect(lockUtxo, "the lock tx should create a lock with a receipt").toBeDefined();
    const datum = decodeLockDatum(lockUtxo!);
    expect(datum.termsCommitment).toBe(termsCommitment(terms));
    expect(datum.owner).toBe(paymentKeyHashOf(user.address));
    expect(await kiln.listLocks(datum.owner)).toHaveLength(1);
    // The fee goes to the enterprise address of the Solver's key, not to the
    // base address its wallet uses.
    const { feeAddress } = kiln.getScripts();
    const feeUtxos = await provider.fetchAddressUTxOs(feeAddress);
    expect(feeUtxos.find((u) => u.input.txHash === lockTx)?.output.amount).toContainEqual({
      unit: "lovelace",
      quantity: "2000000",
    });

    // Only the Solver signs this second transaction. The owner can go offline.
    const executor = new KilnContract({ provider, network, wallet: solver.wallet, deployment });
    const reserveAddress = executor.getReserveScript().address;
    const funds = (await provider.fetchAddressUTxOs(reserveAddress)).find(u => u.input.txHash === lockTx)!;
    const topUp = await executor.buildTopUp(lockUtxo!, funds, 150_000n);
    expect(topUp.signers.keyHashes).toEqual([deployment.solverPkh]);
    await waitForTx(provider, await signAndSubmit(topUp), kiln.getScripts().lockAddress);
    const updated = (await kiln.findLockByTx(topUp.txHash))!;
    expect(decodeLockDatum(updated)).toEqual({ ...datum, collateral: 282_051_283n });
    expect((await provider.fetchAddressUTxOs(reserveAddress)).some(u => u.input.txHash === lockTx)).toBe(false);

    // An early refund is rejected: by the builder's check, and by the chain
    // when the check is bypassed (the tx is not valid yet).
    await expect(kiln.buildRefund(updated)).rejects.toThrow(/Refund opens/);
    await expect(
      (async () => signAndSubmit(await kiln.buildRefund(updated, { now: refundAfterMs })))(),
    ).rejects.toThrow();

    // Pause: a new lock is rejected by the validator.
    const proposal = await settings.proposePaused(true);
    await waitForTx(provider, await signAndSubmit(proposal.built), user.address);
    await waitUntil(provider, proposal.applyAfter);
    await waitForTx(provider, await signAndSubmit(await settings.apply()), user.address);
    expect((await settings.read()).paused).toBe(true);

    now = Date.now();
    const terms2 = makeTerms(now);
    await expect(
      kiln.buildLock({
        terms: terms2,
        feeLovelace: 2_000_000n,
        refundAfterMs: earliestRefundAfter(deployment, terms2, now),
        now,
      }),
    ).rejects.toThrow();

    // Refund while paused, once refund_after has passed.
    await waitUntil(provider, refundAfterMs);
    const refundTx = await signAndSubmit(await kiln.buildRefund(updated, { now: refundAfterMs }));
    await waitForTx(provider, refundTx, user.address);
    // listLocks reads unspent outputs only; findLockByTx reads the lock tx's
    // outputs, spent or not.
    await poll(() => kiln.listLocks(datum.owner), (locks) => locks.length === 0);
  }, 900_000);
});
