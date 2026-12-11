import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { AAVE_SEPOLIA_POOL, AAVE_SEPOLIA_WETH, CIRCLE_SEPOLIA_USDC, EXPLORER_SEPOLIA_TX,
  XRESERVE_SEPOLIA } from "@kiln/shared";
import { loadConfig, units } from "./config.js";
import { encodeRecipient } from "./cardano.js";
import { Evm, Outbox, type Call } from "./evm.js";
import { Store } from "./store.js";

async function main() {
  const [kind, id, recipient, size] = process.argv.slice(2);
  if ((kind !== "borrow" && kind !== "bridge") || !id || !/^[a-z0-9-]{1,50}$/.test(id)) {
    throw new Error("Use borrow <run-id> or bridge <run-id> <Preprod-address> [amount]");
  }
  const conf = loadConfig();
  if (conf.mock || !conf.SEPOLIA_RPC_URL || !/^0x[0-9a-fA-F]{64}$/.test(conf.SOLVER_EVM_PRIVATE_KEY ?? "")) {
    throw new Error("Set MOCK=0 and configure a dedicated Sepolia test wallet and RPC");
  }
  const evm = new Evm(conf.SEPOLIA_RPC_URL, conf.SOLVER_EVM_PRIVATE_KEY as `0x${string}`);
  await evm.ensureChain();
  mkdirSync(dirname(conf.dbPath), { recursive: true, mode: 0o700 });
  const store = new Store(conf.dbPath);
  try {
    store.bindWallet("11155111:" + evm.address.toLowerCase());
    store.claimWriter();
    const outbox = new Outbox(store, evm, conf.MAX_RETRIES);
    const probeId = "probe:" + kind + ":" + id;
    const current = store.pending();
    if (current && current.id !== probeId) throw new Error("Another transaction is pending in this database");
    async function submit(action: string, call: () => Call) {
      const deadline = Date.now() + 300_000;
      do {
        const result = await outbox.run(probeId, action, call);
        if (result?.status === "reverted" || result?.status === "canceled") throw new Error("Sepolia transaction did not complete");
        if (result?.receipt) return result.receipt;
        await wait(5000);
      } while (Date.now() < deadline);
      throw new Error("No confirmed receipt yet. Resume with the same run ID and arguments");
    }

    if (kind === "borrow") {
      const amount = 1_000_000n;
      const priorBorrow = store.latest(probeId, "borrow");
      if (!priorBorrow) {
        const collateral = await evm.collateralNeeded(amount, conf.minHealthWad);
        if (collateral > 0n || store.pending()?.action === "supply") {
          if (await evm.balance(AAVE_SEPOLIA_WETH) < collateral) throw new Error("Insufficient WETH collateral");
          if (await evm.allowance(AAVE_SEPOLIA_WETH, AAVE_SEPOLIA_POOL) < collateral || store.pending()?.action === "approve") {
            await submit("approve", () => evm.approve(AAVE_SEPOLIA_WETH, AAVE_SEPOLIA_POOL, collateral));
          }
          await submit("supply", () => evm.supply(collateral));
        }
        if (await evm.collateralNeeded(amount, conf.minHealthWad) !== 0n) throw new Error("Insufficient Aave borrowing power");
      }
      const receipt = await submit("borrow", () => evm.borrow(amount));
      if (!evm.verifyBorrow(receipt, amount)) throw new Error("Aave borrow evidence did not match");
      console.log(EXPLORER_SEPOLIA_TX + receipt.hash);
      return;
    }
    if (!recipient || (size && !/^\d+(\.\d{1,6})?$/.test(size)) || conf.bridgeFee === undefined || !await evm.bridgeReady()) {
      throw new Error("Provide a Preprod address, valid amount and a verified XRESERVE_FEE_USDC");
    }
    encodeRecipient(recipient);
    const fee = conf.bridgeFee;
    const amount = units(size ?? "5");
    if (amount <= 0n || amount > conf.maxBorrowBase) throw new Error("Invalid testnet deposit amount");
    if (!store.latest(probeId, "deposit")) {
      if (await evm.balance(CIRCLE_SEPOLIA_USDC) < amount + fee) throw new Error("Insufficient Circle USDC");
      if (await evm.allowance(CIRCLE_SEPOLIA_USDC, XRESERVE_SEPOLIA) < amount + fee || store.pending()?.action === "approve") {
        await submit("approve", () => evm.approve(CIRCLE_SEPOLIA_USDC, XRESERVE_SEPOLIA, amount + fee));
      }
    }
    const receipt = await submit("deposit", () => evm.deposit(recipient, amount, fee));
    const evidence = await evm.depositEvidence(receipt, {
      bridgeFee: fee.toString(), terms: { receiveAddress: recipient, borrowAmount: amount.toString() },
    });
    if (!evidence) throw new Error("xReserve deposit evidence did not match");
    console.log(EXPLORER_SEPOLIA_TX + receipt.hash);
  } finally { store.close(); }
}

try { await main(); }
catch (error) {
  const message = error instanceof Error ? error.message.split("\n")[0] : "Probe failed";
  console.error(message.replace(/https?:\/\/\S+/g, "[RPC URL]"));
  process.exitCode = 1;
}
