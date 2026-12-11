import {
  createPublicClient, createWalletClient, encodeFunctionData, http, keccak256, parseAbi, parseEventLogs,
  TransactionReceiptNotFoundError, type Address, type Hex, type TransactionReceipt,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { AAVE_SEPOLIA_POOL as pool, AAVE_SEPOLIA_WETH as weth, AAVE_SEPOLIA_USDC as usdc,
  CIRCLE_SEPOLIA_USDC as circle, XRESERVE_SEPOLIA as reserve, XRESERVE_CARDANO_DOMAIN as domain } from "@kiln/shared";
import { encodeRecipient } from "./cardano.js";
import type { Order, Store, Tx } from "./store.js";

const token = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address,address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)",
  "function transfer(address,uint256) returns (bool)",
  "event Transfer(address indexed from,address indexed to,uint256 value)",
]);
const aave = parseAbi([
  "function getUserAccountData(address) view returns (uint256,uint256,uint256,uint256,uint256,uint256)",
  "function getConfiguration(address) view returns (uint256)",
  "function supply(address,uint256,address,uint16)",
  "function borrow(address,uint256,uint256,uint16,address)",
  "event Borrow(address indexed reserve,address user,address indexed onBehalfOf,uint256 amount,uint8 interestRateMode,uint256 borrowRate,uint16 indexed referralCode)",
]);
const oracle = "0x2da88497588bf89281816106C7259e31AF45a663";
const prices = parseAbi(["function getAssetPrice(address) view returns (uint256)"]);
const bridge = parseAbi([
  "function getRemoteToken(uint32,address) view returns (bytes32)",
  "function domainDepositsPaused(uint32) view returns (bool)",
  "function depositToRemote(uint256,uint32,bytes32,address,uint256,bytes)",
  "event DepositedToRemote(address indexed localToken,uint256 value,address indexed localDepositor,bytes32 indexed remoteRecipient,uint32 remoteDomain,bytes32 remoteToken,uint256 maxFee,bytes hookData)",
]);

export type Call = { to: Address; data: Hex };
type Receipt = { hash: Hex; status: "success" | "reverted"; blockNumber: bigint; logs: TransactionReceipt["logs"] };
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const ceil = (a: bigint, b: bigint) => (a + b - 1n) / b;
const positive = (n: bigint) => n > 0n ? n : 0n;

export class Evm {
  address: Address;
  private account;
  private reader;
  private wallet;

  constructor(rpc: string, key: Hex) {
    this.account = privateKeyToAccount(key);
    this.address = this.account.address;
    const transport = http(rpc, { timeout: 12_000, retryCount: 1 });
    this.reader = createPublicClient({ chain: sepolia, transport });
    this.wallet = createWalletClient({ chain: sepolia, account: this.account, transport });
  }

  async ensureChain() {
    if (await this.reader.getChainId() !== sepolia.id) throw new Error("Expected Ethereum Sepolia");
  }

  async prepare(call: Call) {
    await this.ensureChain();
    await this.reader.call({ ...call, account: this.address });
    const request = await this.wallet.prepareTransactionRequest({ ...call, account: this.account });
    const raw = await this.wallet.signTransaction(request);
    return { hash: keccak256(raw), raw, nonce: request.nonce };
  }

  async receipt(hash: Hex): Promise<Receipt | undefined> {
    const receipt = await this.reader.getTransactionReceipt({ hash }).catch(error => {
      if (error instanceof TransactionReceiptNotFoundError) return undefined;
      throw error;
    });
    if (!receipt || receipt.blockNumber + 1n > await this.reader.getBlockNumber({ cacheTime: 0 })) return undefined;
    return { ...receipt, hash };
  }

  async broadcast(raw: Hex) {
    await this.ensureChain();
    return this.wallet.sendRawTransaction({ serializedTransaction: raw });
  }

  balance(asset: Address) {
    return this.reader.readContract({ address: asset, abi: token, functionName: "balanceOf", args: [this.address] });
  }

  allowance(asset: Address, spender: Address) {
    return this.reader.readContract({ address: asset, abi: token, functionName: "allowance", args: [this.address, spender] });
  }

  approve(asset: Address, spender: Address, amount: bigint): Call {
    return { to: asset, data: encodeFunctionData({ abi: token, functionName: "approve", args: [spender, amount] }) };
  }

  async collateralNeeded(amount: bigint, health: bigint) {
    const [account, price, collateralPrice, config] = await Promise.all([
      this.reader.readContract({ address: pool, abi: aave, functionName: "getUserAccountData", args: [this.address] }),
      this.reader.readContract({ address: oracle, abi: prices, functionName: "getAssetPrice", args: [usdc] }),
      this.reader.readContract({ address: oracle, abi: prices, functionName: "getAssetPrice", args: [weth] }),
      this.reader.readContract({ address: pool, abi: aave, functionName: "getConfiguration", args: [weth] }),
    ]);
    const [value, debt, available, liquidation] = account;
    const ltv = config & 65535n;
    const wethLiquidation = (config >> 16n) & 65535n;
    if (!price || !collateralPrice || !ltv || !wethLiquidation) throw new Error("Aave reserve pricing unavailable");
    const addedDebt = ceil(amount * price, 1_000_000n);
    const lackHealth = positive(ceil((debt + addedDebt) * health * 10000n, 10n ** 18n) - value * liquidation);
    const lackCapacity = positive(addedDebt - available) * 10000n;
    if (!lackHealth && !lackCapacity) return 0n;
    const fromHealth = ceil(lackHealth, wethLiquidation);
    const fromCapacity = ceil(lackCapacity, ltv);
    const requiredBase = fromHealth > fromCapacity ? fromHealth : fromCapacity;
    // Allow for interest accruing while the approval and supply are being confirmed.
    const supplyBuffer = ceil(value + requiredBase, 1000n);
    return ceil((requiredBase + supplyBuffer + 2n) * 10n ** 18n, collateralPrice);
  }

  supply(amount: bigint): Call {
    return { to: pool, data: encodeFunctionData({ abi: aave, functionName: "supply", args: [weth, amount, this.address, 0] }) };
  }

  borrow(amount: bigint): Call {
    return { to: pool, data: encodeFunctionData({ abi: aave, functionName: "borrow", args: [usdc, amount, 2n, 0, this.address] }) };
  }

  transfer(to: Address, amount: bigint): Call {
    return { to: usdc, data: encodeFunctionData({ abi: token, functionName: "transfer", args: [to, amount] }) };
  }

  async bridgeReady() {
    const [mapped, paused] = await Promise.all([
      this.reader.readContract({ address: reserve, abi: bridge, functionName: "getRemoteToken", args: [domain, circle] }),
      this.reader.readContract({ address: reserve, abi: bridge, functionName: "domainDepositsPaused", args: [domain] }),
    ]);
    return !paused && BigInt(mapped) !== 0n;
  }

  deposit(recipient: string, amount: bigint, fee: bigint): Call {
    const { remoteRecipient, hookData } = encodeRecipient(recipient);
    return { to: reserve, data: encodeFunctionData({
      abi: bridge, functionName: "depositToRemote", args: [amount + fee, domain, remoteRecipient, circle, fee, hookData],
    }) };
  }

  verifyBorrow(receipt: Receipt, amount: bigint) {
    return parseEventLogs({ abi: aave, eventName: "Borrow", logs: receipt.logs }).some(
      ({ address, args }) => same(address, pool) && same(args.reserve, usdc) && same(args.onBehalfOf, this.address) &&
        args.amount === amount && args.interestRateMode === 2,
    );
  }

  verifyTransfer(receipt: Receipt, recipient: string, amount: bigint) {
    return parseEventLogs({ abi: token, eventName: "Transfer", logs: receipt.logs }).some(
      ({ address, args }) => same(address, usdc) && same(args.from, this.address) && same(args.to, recipient) && args.value === amount,
    );
  }

  async depositEvidence(receipt: Receipt, order: { bridgeFee?: string; terms: Pick<Order["terms"], "receiveAddress" | "borrowAmount"> }) {
    const { remoteRecipient, hookData } = encodeRecipient(order.terms.receiveAddress);
    const fee = BigInt(order.bridgeFee!);
    const logs = parseEventLogs({ abi: bridge, eventName: "DepositedToRemote", logs: receipt.logs }).filter(
      ({ address, args }) => same(address, reserve) && same(args.localToken, circle) && same(args.localDepositor, this.address) &&
        args.remoteDomain === domain && same(args.remoteRecipient, remoteRecipient) && same(args.hookData, hookData) &&
        args.value === BigInt(order.terms.borrowAmount) + fee && args.maxFee === fee,
    );
    if (logs.length !== 1) return undefined;
    const block = await this.reader.getBlock({ blockNumber: receipt.blockNumber });
    return { logIndex: logs[0].logIndex, blockTime: Number(block.timestamp) * 1000, value: logs[0].args.value.toString() };
  }
}

export class Outbox {
  constructor(private store: Store, private evm: Pick<Evm, "prepare" | "broadcast" | "receipt">, private retries: number) {}

  async run(order: string, action: string, call: () => Call, onPrepared?: (tx: Tx) => void, mayBroadcast?: () => Promise<boolean>) {
    const previous = this.store.latest(order, action);
    if (previous?.status === "success") {
      const receipt = await this.evm.receipt(previous.hash);
      return receipt?.status === "success" ? { ...previous, receipt } : undefined;
    }
    if (previous?.status === "reverted" && previous.attempt > this.retries) return { ...previous, receipt: undefined };
    const pending = this.store.pending();
    if (pending && (pending.id !== order || pending.action !== action)) return undefined;
    const tx = pending ?? await this.prepare(order, action, call(), (previous?.attempt ?? 0) + 1);
    if (!tx) return undefined;
    onPrepared?.(tx);
    const receipt = await this.evm.receipt(tx.hash);
    if (!receipt) {
      if (mayBroadcast && !await mayBroadcast()) {
        if (!tx.started && this.store.discardUnsent(tx.hash)) return { ...tx, status: "canceled" as const, receipt: undefined };
        return undefined;
      }
      // Persist the dispatch boundary before entering RPC, so an unsent action can be safely discarded.
      this.store.markBroadcast(tx.hash);
      // The previous call may have reached the node. Replay only the bytes already in SQLite.
      await this.evm.broadcast(tx.raw).catch(() => undefined);
      return undefined;
    }
    this.store.settle(tx.hash, receipt.status);
    if (receipt.status === "reverted" && tx.attempt <= this.retries) return undefined;
    return { ...tx, status: receipt.status, receipt };
  }

  private async prepare(id: string, action: string, call: Call, attempt: number): Promise<Tx | undefined> {
    const signed = await this.evm.prepare(call);
    const tx: Tx = { id, action, attempt, status: "pending", ...signed };
    try {
      this.store.insert(tx);
      return tx;
    } catch (error) {
      if ((error as { code?: string }).code?.startsWith("SQLITE_CONSTRAINT")) return undefined;
      throw error;
    }
  }
}
