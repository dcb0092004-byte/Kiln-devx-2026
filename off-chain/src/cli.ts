import {
  fromBaseUnits,
  newNonce,
  QUOTE_TTL_MS,
  RECEIVE_ASSET_FOR,
  RISK_PARAMS,
  type ReceiveChain,
  type Terms,
  termsCommitment,
  toBaseUnits,
} from "@kiln/shared";

import { protectionPrice, SolverOffline } from "./protection.js";
import { hasBundledBlueprint } from "./contract.js";
import {
  DEFAULT_MIN_REFUND_DELAY_MS,
  decodeLockDatum,
  readReserve,
  deriveKilnScripts,
  earliestRefundAfter,
  type KilnDeployment,
  paymentKeyHashOf,
} from "./kiln.js";
import {
  createKilnFromEnv,
  createWalletFromEnv,
  type DeploymentFile,
  deploymentName,
  deploymentPath,
  type KilnEnv,
  loadDeploymentFile,
  loadEnv,
  requireKilnDeployment,
  resolveNetwork,
  saveDeploymentFile,
  topupOnDevnet,
  waitForTx,
  waitUntil,
} from "./node.js";
import { chainTime, launchSettings, settingsRefFor } from "./settings.js";

// Runnable entry point for `just dev` / `npm start` and the Kiln commands. It
// submits real transactions when the blueprint is bundled and the environment
// is set (see .env.example), and degrades to guidance otherwise. Where it
// submits follows ../.env: a local devnet when INDEXER_URL is set, else
// Demeter for CARDANO_NETWORK.
//
//   npx tsx src/cli.ts                         # status
//   npx tsx src/cli.ts settings-init [delayMs] # launch the Settings instance
//   npx tsx src/cli.ts deploy [solverPkh] [minFeeLovelace] [minRefundDelayMs]
//   npx tsx src/cli.ts pause | unpause
//   npx tsx src/cli.ts lock <collateralAda> <borrowUsdc> <receiveAddress> [reserveAda]
//   npx tsx src/cli.ts refund <lockTxHash>
//   npx tsx src/cli.ts locks [all]

const DEFAULT_MIN_FEE_LOVELACE = "1500000";
const DEVNET_MIN_REFUND_DELAY_MS = 30_000;
const DEVNET_QUOTE_TTL_MS = 60_000;
const HASH_56 = /^[0-9a-f]{56}$/;

function requireEnv(): KilnEnv {
  if (!hasBundledBlueprint()) {
    throw new Error("No blueprint bundled. Build on-chain first: just -f ../on-chain/Justfile build");
  }
  const env = loadEnv();
  if (!env.ok) {
    throw new Error(`Missing required configuration: ${env.missing.join(", ")}. See .env.example.`);
  }
  return env.env;
}

function requireFile(env: KilnEnv): DeploymentFile {
  const name = deploymentName(env);
  const file = loadDeploymentFile(name);
  if (file === null) {
    throw new Error(`No ${deploymentPath(name)} yet. Launch Settings first: just settings-init`);
  }
  return file;
}

async function connectKiln() {
  const env = requireEnv();
  const file = requireFile(env);
  const kiln = await createKilnFromEnv({ env, file });
  if (kiln.contract === null) requireKilnDeployment(file); // throws with guidance
  return { ...kiln, contract: kiln.contract!, file, deployment: requireKilnDeployment(file) };
}

async function printStatus(): Promise<void> {
  if (!hasBundledBlueprint()) {
    console.log("No blueprint bundled.");
    console.log("Build the on-chain component first:  just -f ../on-chain/Justfile build");
    return;
  }
  console.log("Blueprint bundled (kiln validator).");
  const env = loadEnv();
  if (!env.ok) {
    console.log("To submit transactions, set the following (see .env.example):");
    for (const key of env.missing) console.log(`  - ${key}`);
    return;
  }
  const name = deploymentName(env.env);
  const file = loadDeploymentFile(name);
  if (file === null) {
    console.log(`Environment ready (${name}). No Settings instance yet: just settings-init`);
    return;
  }
  console.log(`Deployment: ${deploymentPath(name)}`);
  if (file.lockAddress) {
    console.log(`  lock address: ${file.lockAddress}`);
    console.log(`  policy id:    ${file.policyId}`);
  } else {
    console.log("  Kiln parameters not set yet: just deploy <solverPkh>");
  }
  const { settings } = await createKilnFromEnv({ env: env.env, file });
  try {
    const state = await settings.read();
    console.log(`  pause_protocol = ${state.paused}`);
    if (state.pending) {
      const at = new Date(state.pending.applyAfter).toISOString();
      console.log(`  pending: pause_protocol = ${state.pending.paused} (apply after ${at})`);
    }
  } catch (err) {
    console.log(err instanceof Error ? err.message : String(err));
  }
}

async function settingsInit(applyDelay: number): Promise<void> {
  const env = requireEnv();
  const { wallet, provider } = await createWalletFromEnv(env);

  // On a local devnet, top the wallet up from the faucet (amount in ADA).
  const address = await wallet.getChangeAddress();
  if (await topupOnDevnet(provider, address, "10000")) {
    console.log(`Funded ${address.slice(0, 20)}... from the devnet faucet.`);
  }

  const { built, deployment } = await launchSettings({
    provider,
    wallet,
    network: await resolveNetwork(env, provider),
    applyDelay,
  });
  await built.sign();
  await built.submit();
  const { txHash } = built;
  await waitForTx(provider, txHash, address);

  const path = saveDeploymentFile({
    network: deploymentName(env),
    settings: settingsRefFor(deployment, env.networkId),
    settingsDeployment: deployment,
    settingsTxHash: txHash,
  });
  console.log("Settings launched with pause_protocol = false.");
  console.log(`  tx: ${txHash}`);
  console.log(`  saved to ${path}. Next: just deploy <solverPkh>`);
}

async function deploy(args: string[]): Promise<void> {
  const env = requireEnv();
  const file = requireFile(env);
  const devnet = file.network === "devnet";

  let solverPkh = args[0];
  if (solverPkh === undefined) {
    if (!devnet) throw new Error("usage: deploy <solverPkh> [minFeeLovelace] [minRefundDelayMs]");
    // On a devnet, the CLI wallet plays the Solver too.
    const { wallet } = await createWalletFromEnv(env);
    solverPkh = paymentKeyHashOf(await wallet.getChangeAddress());
  }
  if (!HASH_56.test(solverPkh)) throw new Error("solverPkh must be 56 lowercase hex chars");
  const minFeeLovelace = args[1] ?? DEFAULT_MIN_FEE_LOVELACE;
  const minRefundDelayMs = Number(
    args[2] ?? (devnet ? DEVNET_MIN_REFUND_DELAY_MS : DEFAULT_MIN_REFUND_DELAY_MS),
  );
  if (!/^[0-9]+$/.test(minFeeLovelace) || !Number.isSafeInteger(minRefundDelayMs)) {
    throw new Error("minFeeLovelace and minRefundDelayMs must be whole numbers");
  }

  const deployment: KilnDeployment = {
    network: file.network,
    settings: file.settings,
    minFeeLovelace,
    minRefundDelayMs,
    solverPkh,
  };
  // The address and policy id only depend on the network id, not the slot clock.
  const { policyId, lockAddress, feeAddress } = deriveKilnScripts(
    deployment,
    file.network === "mainnet" ? "mainnet" : "preprod",
  );
  const path = saveDeploymentFile({ ...file, ...deployment, policyId, lockAddress, feeAddress });
  console.log(`Kiln deployment written to ${path}`);
  console.log(`  solver pkh:        ${solverPkh}`);
  console.log(`  min fee:           ${minFeeLovelace} lovelace`);
  console.log(`  min refund delay:  ${minRefundDelayMs} ms`);
  console.log(`  policy id:         ${policyId}`);
  console.log(`  lock address:      ${lockAddress}`);
  console.log(`  fee address:       ${feeAddress}`);
}

async function setPaused(paused: boolean): Promise<void> {
  const env = requireEnv();
  const { settings, provider, wallet } = await createKilnFromEnv({ env, file: requireFile(env) });
  const address = await wallet.getChangeAddress();

  // The settings validator rejects a proposal that doesn't change the value.
  const state = await settings.read();
  if (state.paused === paused && state.pending === null) {
    console.log(`Already pause_protocol = ${paused}; nothing to do.`);
    return;
  }

  let applyAfter: number;
  if (state.pending?.paused === paused) {
    applyAfter = state.pending.applyAfter;
    console.log(`pause_protocol = ${paused} is already proposed; applying it.`);
  } else {
    const proposal = await settings.proposePaused(paused);
    await proposal.built.sign();
    await proposal.built.submit();
    console.log(`Proposed pause_protocol = ${paused}.`);
    console.log(`  tx: ${proposal.built.txHash}`);
    await waitForTx(provider, proposal.built.txHash, address);
    applyAfter = proposal.applyAfter;
  }

  console.log(`Waiting until ${new Date(applyAfter).toISOString()} to apply it...`);
  await waitUntil(provider, applyAfter);

  const apply = await settings.apply();
  await apply.sign();
  await apply.submit();
  await waitForTx(provider, apply.txHash, address);
  console.log(`Applied: pause_protocol = ${paused}.`);
  console.log(`  tx: ${apply.txHash}`);
}

/** The origination fee in lovelace: 0.15% of the loan, $0.60 to $60, at `adaUsd`. */
function originationFeeLovelace(borrowUsd: number, adaUsd: number, minFee: bigint): bigint {
  const feeUsd = Math.min(
    RISK_PARAMS.maxFeeUsd,
    Math.max(RISK_PARAMS.minFeeUsd, borrowUsd * RISK_PARAMS.originationFeeRate),
  );
  const fee = BigInt(Math.ceil((feeUsd / adaUsd) * 1_000_000));
  return fee > minFee ? fee : minFee;
}

async function lock(args: string[]): Promise<void> {
  const [collateralAda, borrowUsdc, receiveAddress, reserveAda] = args;
  if (receiveAddress === undefined) {
    throw new Error("usage: lock <collateralAda> <borrowUsdc> <receiveAddress> [reserveAda]");
  }
  const { contract, wallet, provider, file, deployment } = await connectKiln();
  const owner = await wallet.getChangeAddress();
  if (await topupOnDevnet(provider, owner, "10000")) {
    console.log(`Funded ${owner.slice(0, 20)}... from the devnet faucet.`);
  }

  const receiveChain: ReceiveChain = receiveAddress.startsWith("0x")
    ? "ethereum-sepolia"
    : "cardano-preprod";
  const now = Date.now();
  const terms: Terms = {
    version: 1,
    marketId: "aave-v3-sepolia-usdc",
    borrowAsset: "USDC",
    borrowAmount: toBaseUnits(borrowUsdc!),
    collateralLovelace: toBaseUnits(collateralAda!),
    receiveChain,
    receiveAddress,
    receiveAsset: RECEIVE_ASSET_FOR[receiveChain],
    ownerAddress: owner,
    expiresAt: now + (file.network === "devnet" ? DEVNET_QUOTE_TTL_MS : QUOTE_TTL_MS),
    nonce: newNonce(),
  };
  const adaUsd = Number(process.env.ADA_USD_PRICE ?? "0.40");
  const feeLovelace = originationFeeLovelace(
    Number(borrowUsdc),
    adaUsd,
    BigInt(deployment.minFeeLovelace),
  );
  const refundAfterMs = earliestRefundAfter(deployment, terms, now);

  if (reserveAda && file.network !== "preprod") throw new Error("Protected locks require Preprod");
  const reserve = reserveAda ? { amount: BigInt(toBaseUnits(reserveAda)), expiresAt: refundAfterMs } : undefined;
  const built = await contract.buildLock({ terms, feeLovelace, refundAfterMs, now, reserve });
  await built.sign();
  await built.submit();
  await waitForTx(provider, built.txHash, owner);

  console.log(`Locked ${collateralAda} ADA to borrow ${borrowUsdc} USDC.`);
  console.log(`  tx:          ${built.txHash}`);
  console.log(`  commitment:  ${termsCommitment(terms)}`);
  console.log(`  fee:         ${fromBaseUnits(feeLovelace)} ADA to the Solver`);
  console.log(`  refund from: ${new Date(refundAfterMs).toISOString()}`);
  console.log("POST /orders body for the Solver:");
  console.log(JSON.stringify({ terms, lockTxHash: built.txHash }));
}

// One executor per Solver wallet. Discover grants from the chain, even after
// the owner closes the browser. Verify each grant against its delivered Solver order.
async function watchWallet(solver: URL) {
  const { file, contract, provider, wallet } = await connectKiln();
  if (file.network !== "preprod" || !file.policyId || !file.lockAddress ||
      paymentKeyHashOf(await wallet.getChangeAddress()) !== file.solverPkh) {
    throw new Error("Expected the published Preprod deployment and its Solver");
  }
  const address = contract.getReserveScript().address;
  const watched = new Set<string>();
  const scan = async () => {
    const grants = await provider.fetchAddressUTxOs(address);
    if (!grants.length) return;
    const locks = await contract.listLocks();
    for (const lock of locks) {
      const orderId = lock.input.txHash;
      const funds = grants.filter(u => u.input.txHash === orderId);
      if (funds.length !== 1) continue;
      const datum = decodeLockDatum(lock);
      if (Date.now() >= Number(datum.refundAfter)) continue;
      try {
        const price = await protectionPrice(solver, orderId, datum, readReserve(funds[0]!, datum));
        if (!watched.has(orderId)) {
          watched.add(orderId);
          console.log("Monitoring", orderId);
        }
        if (price !== undefined) return await contract.buildTopUp(lock, funds[0]!, price);
      } catch {
        console.warn("Protection deferred for", orderId);
      }
    }
  };
  for (;;) {
    const built = await scan().catch(() => console.warn("Position scan unavailable"));
    if (built) {
      // Stop on ambiguous submission. Never sign a replacement automatically.
      await built.sign();
      console.log("Submitting TopUp", built.txHash);
      await built.submit();
      await waitForTx(provider, built.txHash, contract.getScripts().lockAddress);
      console.log("TopUp indexed", built.txHash);
    }
    await new Promise(resolve => setTimeout(resolve, 15000));
  }
}

async function protection(id: string, solver?: URL) {
  if (!/^[a-f0-9]{64}$/.test(id)) throw new Error("Expected the original lock transaction hash");
  const { contract, provider, wallet, file } = await connectKiln();
  if (file.network !== "preprod" || !file.policyId || !file.lockAddress) throw new Error("Expected a published Preprod deployment");
  const { address } = contract.getReserveScript();
  const liveReserve = async () => {
    const grants = (await provider.fetchAddressUTxOs(address)).filter(u => u.input.txHash === id);
    if (grants.length !== 1) throw new Error("Expected one unspent reserve for this lock");
    return grants[0]!;
  };
  if (!solver) {
    const cancel = await contract.buildCancelReserve(await liveReserve());
    await cancel.sign();
    console.log("Cancelling reserve", cancel.txHash);
    await cancel.submit();
    await waitForTx(provider, cancel.txHash);
    return;
  }
  if (paymentKeyHashOf(await wallet.getChangeAddress()) !== file.solverPkh) throw new Error("Expected the Solver wallet");
  for (;;) {
    const lock = (await contract.listLocks()).find(u => u.input.txHash === id);
    if (!lock) throw new Error("Original lock not live. Check the position before restarting.");
    const funds = await liveReserve();
    const datum = decodeLockDatum(lock);
    if (Date.now() >= Number(datum.refundAfter)) throw new Error("The refund window has opened");
    const price = await protectionPrice(solver, id, datum).catch(error => {
      if (!(error instanceof SolverOffline)) throw error;
      console.warn("Solver unavailable. Checking again in 15 seconds.");
      return undefined;
    });
    if (price !== undefined) {
      const built = await contract.buildTopUp(lock, funds, price);
      await built.sign();
      console.log("Submitting TopUp", built.txHash);
      await built.submit();
      await waitForTx(provider, built.txHash, contract.getScripts().lockAddress);
      console.log("TopUp indexed", built.txHash);
      return;
    }
    await new Promise(resolve => setTimeout(resolve, 15_000));
  }
}

async function refund(lockTxHash: string): Promise<void> {
  const { contract, provider, wallet } = await connectKiln();
  const lockUtxo = await contract.findLockByTx(lockTxHash);
  if (lockUtxo === undefined) throw new Error(`No Kiln lock found in tx ${lockTxHash}.`);
  const live = await contract.listLocks();
  if (!live.some((u) => u.input.txHash === lockTxHash && u.input.outputIndex === lockUtxo.input.outputIndex)) {
    throw new Error(`The lock from tx ${lockTxHash} was already spent.`);
  }

  const refundAfter = Number(decodeLockDatum(lockUtxo).refundAfter);
  const waitMs = refundAfter - (await chainTime(provider));
  if (waitMs > 15 * 60_000) {
    throw new Error(`Refund opens at ${new Date(refundAfter).toISOString()}; try again then.`);
  }
  if (waitMs > 0) {
    console.log(`Waiting until ${new Date(refundAfter).toISOString()} for the refund to open...`);
    await waitUntil(provider, refundAfter);
  }

  const built = await contract.buildRefund(lockUtxo, { now: await chainTime(provider) });
  await built.sign();
  await built.submit();
  await waitForTx(provider, built.txHash, await wallet.getChangeAddress());
  console.log("Refunded: collateral returned to your wallet, receipt burned.");
  console.log(`  tx: ${built.txHash}`);
}

async function listLocks(all: boolean): Promise<void> {
  const { contract, wallet } = await connectKiln();
  const owner = all ? undefined : paymentKeyHashOf(await wallet.getChangeAddress());
  const locks = await contract.listLocks(owner);
  if (locks.length === 0) {
    console.log(all ? "No live locks." : "No live locks for this wallet.");
    return;
  }
  for (const utxo of locks) {
    const d = decodeLockDatum(utxo);
    console.log(
      `${utxo.input.txHash}#${utxo.input.outputIndex}  ` +
        `${fromBaseUnits(d.collateral)} ADA -> ${fromBaseUnits(d.borrowAmount)} USDC  ` +
        `refund from ${new Date(Number(d.refundAfter)).toISOString()}` +
        (all ? `  owner ${d.owner}` : ""),
    );
  }
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);

  switch (command) {
    case undefined:
    case "status":
      await printStatus();
      break;
    case "settings-init": {
      const delay = Number(args[0] ?? "0");
      if (!Number.isSafeInteger(delay) || delay < 0) throw new Error("usage: settings-init [applyDelayMs]");
      await settingsInit(delay);
      break;
    }
    case "deploy":
      await deploy(args);
      break;
    case "pause":
      await setPaused(true);
      break;
    case "unpause":
      await setPaused(false);
      break;
    case "lock":
      await lock(args);
      break;
    case "watch-wallet":
      if (!args[0]) throw new Error("usage: watch-wallet <solverUrl>");
      await watchWallet(new URL(args[0]));
      break;
    case "protect":
      if (!args[0] || !args[1]) throw new Error("usage: protect <lockTxHash> <solverUrl>");
      await protection(args[0], new URL(args[1]));
      break;
    case "cancel-reserve":
      if (!args[0]) throw new Error("usage: cancel-reserve <lockTxHash>");
      await protection(args[0]);
      break;
    case "refund":
      if (args[0] === undefined) throw new Error("usage: refund <lockTxHash>");
      await refund(args[0]);
      break;
    case "locks":
      await listLocks(args[0] === "all");
      break;
    default:
      throw new Error(
        `Unknown command "${command}". ` +
          "Use: status | settings-init | deploy | pause | unpause | lock | protect | watch-wallet | cancel-reserve | refund | locks",
      );
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
