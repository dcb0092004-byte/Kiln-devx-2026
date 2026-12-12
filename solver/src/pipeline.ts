import { type Terms, AAVE_SEPOLIA_POOL, AAVE_SEPOLIA_WETH, CIRCLE_SEPOLIA_USDC, XRESERVE_SEPOLIA } from "@kiln/shared";
import type { Address } from "viem";
import { matchesLock, type Cardano } from "./cardano.js";
import type { Config } from "./config.js";
import { Outbox, type Evm } from "./evm.js";
import type { Failure, Order, Store } from "./store.js";

type CardanoReader = Pick<Cardano, "lock" | "live" | "positionChange" | "tip" | "mint">;
type Sepolia = Pick<Evm, "prepare" | "broadcast" | "receipt" | "balance" | "allowance" | "approve" | "collateralNeeded" |
  "supply" | "borrow" | "transfer" | "bridgeReady" | "deposit" | "verifyBorrow" | "verifyTransfer" | "depositEvidence">;

export class Pipeline {
  private running = false;
  private outbox: Outbox;
  private positionChecked = new Map<string, number>();

  constructor(
    private store: Store,
    private cardano: CardanoReader,
    private evm: Sepolia,
    private config: Pick<Config, "MAX_RETRIES" | "minHealthWad" | "bridgeFee">,
    private report: (id: string) => void = id => console.warn("Solver: chain operation deferred for order " + id),
  ) {
    this.outbox = new Outbox(store, evm, config.MAX_RETRIES);
  }

  private save(order: Order, changes: Partial<Order>) {
    this.store.save({ ...order, ...changes, updatedAt: Date.now() });
  }

  private fail(order: Order, at: Failure["at"], code: Failure["code"], message: string) {
    this.save(order, { phase: "failed", error: { at, code, message } });
  }

  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const priority = this.store.pending()?.id;
      const orders = this.store.all().sort((a, b) => Number(b.id === priority) - Number(a.id === priority));
      const signs = (order: Order) => ["locked", "borrowing", "borrowed", "sending"].includes(order.phase);
      const signer = priority ?? orders.find(signs)?.id;
      for (const listing of orders) {
        // Re-read before processing so a HTTP replay or a previous action cannot replace this snapshot.
        const order = this.store.get(listing.id)!;
        try {
          if (!signs(order) || order.id === signer) await this.step(order);
          const current = this.store.get(order.id)!;
          if (current.borrowedAt !== undefined && !current.refunded && Date.now() >= (this.positionChecked.get(order.id) ?? 0)) {
            this.positionChecked.set(order.id, Date.now() + 60_000);
            const change = await this.cardano.positionChange(current);
            if (change) this.save(current, change);
          }
        } catch { this.report(order.id); }
      }
    } finally { this.running = false; }
  }

  private async step(order: Order) {
    switch (order.phase) {
      case "waiting": return this.lock(order);
      case "locked":
      case "borrowing": return this.borrow(order);
      case "borrowed":
      case "sending": return this.deliver(order);
      case "relaying": {
        const mintHash = await this.cardano.mint(order);
        if (mintHash) this.save(order, { phase: "delivered", mintHash });
        break;
      }
    }
  }

  private async lock(order: Order) {
    const lock = await this.cardano.lock(order.id);
    if (lock === undefined) return;
    if (!lock) return this.fail(order, "lock", "COMMITMENT_MISMATCH", "A confirmed Kiln lock was not found in this transaction");
    const match = this.store.candidate(order.id, lock.datum.commitment);
    if (!match || !matchesLock(lock, match.terms, match.commitment)) {
      return this.fail(order, "lock", "COMMITMENT_MISMATCH", "The registered terms do not match the lock");
    }
    if (lock.time > match.terms.expiresAt) return this.fail(match, "lock", "QUOTE_EXPIRED", "The lock was included after the quote expired");
    if (!await this.cardano.live(order.id, lock.index)) return;
    this.save(match, { phase: "locked", outputIndex: lock.index, lockTime: lock.time, lockHeight: lock.height,
      refundAfter: lock.datum.refundAfter.toString() });
  }

  private async guardBorrow(order: Order) {
    if (BigInt(Date.now()) >= BigInt(order.refundAfter!) || !await this.cardano.live(order.id, order.outputIndex!)) {
      this.fail(order, "borrow", "COMMITMENT_MISMATCH", "The collateral is spent or has entered its refund window");
      return false;
    }
    return true;
  }

  // Read-only preflight. Capacity is not reserved until a verified lock arrives.
  async capacity(terms: Terms) {
    const principal = BigInt(terms.borrowAmount);
    const [needed, weth] = await Promise.all([
      this.evm.collateralNeeded(principal, this.config.minHealthWad), this.evm.balance(AAVE_SEPOLIA_WETH),
    ]);
    if (needed > weth) return "Solver WETH collateral is insufficient";
    if (terms.receiveChain === "cardano-preprod") return this.bridgeIssue(principal);
  }

  async bridgeLimit(excludeId?: string) {
    const fee = this.config.bridgeFee;
    if (fee === undefined || !await this.evm.bridgeReady()) return undefined;
    const remaining = this.store.all().filter(row => row.id !== excludeId && row.bridgeFee !== undefined &&
      !["relaying", "delivered", "failed"].includes(row.phase))
      .reduce((sum, row) => sum + BigInt(row.terms.borrowAmount) + BigInt(row.bridgeFee!), 0n);
    const net = await this.evm.balance(CIRCLE_SEPOLIA_USDC) - fee - remaining;
    return net > 0n ? net : 0n;
  }

  private async bridgeIssue(principal: bigint, excludeId?: string) {
    const limit = await this.bridgeLimit(excludeId);
    if (limit === undefined) return "USDCx delivery is unavailable";
    if (principal > limit) return "Solver Circle USDC inventory is insufficient";
  }

  private async reserveBridge(order: Order, principal: bigint) {
    const issue = await this.bridgeIssue(principal, order.id);
    if (issue) return this.fail(order, "borrow", "NETWORK_ERROR", issue);
    const fee = this.config.bridgeFee!;
    this.save(order, { bridgeFee: fee.toString(), bridgeStart: await this.cardano.tip() });
  }

  private async borrow(order: Order) {
    const amount = BigInt(order.terms.borrowAmount);
    const active = this.store.pending();
    const hasUnsettledBorrow = ["pending", "success"].includes(this.store.latest(order.id, "borrow")?.status ?? "");
    if (order.phase === "locked" && !hasUnsettledBorrow) {
      if (active && active.id !== order.id) return;
      if (!active && !await this.guardBorrow(order)) return;
      if (order.terms.receiveChain === "cardano-preprod" && order.bridgeFee === undefined) {
        await this.reserveBridge(order, amount);
        return;
      }
      if (order.supplyBase === undefined) {
        const additional = await this.evm.collateralNeeded(amount, this.config.minHealthWad);
        if (additional > await this.evm.balance(AAVE_SEPOLIA_WETH)) {
          return this.fail(order, "borrow", "NETWORK_ERROR", "Solver WETH collateral is insufficient");
        }
        this.save(order, { supplyBase: additional.toString() });
        return;
      }
      const collateral = BigInt(order.supplyBase);
      if (collateral > 0n && (this.store.latest(order.id, "supply")?.status !== "success" || active?.action === "supply")) {
        const approval = this.store.latest(order.id, "approve-weth");
        if (approval?.status === "pending" ||
            (!this.store.latest(order.id, "supply") && await this.evm.allowance(AAVE_SEPOLIA_WETH, AAVE_SEPOLIA_POOL) < collateral)) {
          const result = await this.outbox.run(order.id, "approve-weth", () => this.evm.approve(AAVE_SEPOLIA_WETH, AAVE_SEPOLIA_POOL, collateral));
          if (result?.status === "reverted") this.fail(order, "borrow", "NETWORK_ERROR", "WETH approval reverted");
          return;
        }
        const result = await this.outbox.run(order.id, "supply", () => this.evm.supply(collateral));
        if (result?.status === "reverted") this.fail(order, "borrow", "NETWORK_ERROR", "Aave collateral supply reverted");
        return;
      }
      if (await this.evm.collateralNeeded(amount, this.config.minHealthWad) !== 0n) {
        return this.fail(order, "borrow", "NETWORK_ERROR", "Solver borrowing power or health factor is insufficient");
      }
      if (!active && !await this.guardBorrow(order)) return;
    } else if (!active && this.store.latest(order.id, "borrow")?.status === "reverted") {
      if (!await this.guardBorrow(order)) return;
      if (await this.evm.collateralNeeded(amount, this.config.minHealthWad) !== 0n) {
        return this.fail(order, "borrow", "NETWORK_ERROR", "Solver borrowing power or health factor is insufficient");
      }
    }
    const result = await this.outbox.run(order.id, "borrow", () => this.evm.borrow(amount), tx => {
      if (order.borrowHash !== tx.hash) this.save(order, { phase: "borrowing", borrowHash: tx.hash });
    }, async () => BigInt(Date.now()) < BigInt(order.refundAfter!) && await this.cardano.live(order.id, order.outputIndex!));
    if (!result) return;
    if (result.status === "canceled") {
      const current = this.store.get(order.id)!;
      return this.fail({ ...current, borrowHash: undefined }, "borrow", "COMMITMENT_MISMATCH", "The collateral is spent or has entered its refund window");
    }
    if (result.status !== "success" || !result.receipt || !this.evm.verifyBorrow(result.receipt, amount)) {
      return this.fail(this.store.get(order.id)!, "borrow", "NETWORK_ERROR", "Aave borrowing could not be verified");
    }
    this.save(this.store.get(order.id)!, { phase: "borrowed", borrowHash: result.hash, borrowedAt: Date.now() });
  }

  private async deliver(order: Order) {
    const cardano = order.terms.receiveChain === "cardano-preprod";
    const amount = BigInt(order.terms.borrowAmount);
    const fee = BigInt(order.bridgeFee ?? "0");
    const active = this.store.pending();
    if (active && active.id !== order.id) return;
    if (cardano && order.phase === "borrowed" &&
        (active?.action === "approve-circle" ||
        (!this.store.latest(order.id, "deposit") && await this.evm.allowance(CIRCLE_SEPOLIA_USDC, XRESERVE_SEPOLIA) < amount + fee))) {
      const approval = await this.outbox.run(order.id, "approve-circle",
        () => this.evm.approve(CIRCLE_SEPOLIA_USDC, XRESERVE_SEPOLIA, amount + fee));
      if (approval?.status === "reverted") this.fail(order, "deliver", "NETWORK_ERROR", "Circle USDC approval reverted");
      return;
    }
    const result = await this.outbox.run(order.id, cardano ? "deposit" : "transfer", () => cardano
      ? this.evm.deposit(order.terms.receiveAddress, amount, fee)
      : this.evm.transfer(order.terms.receiveAddress as Address, amount), tx => {
      if (order.deliverHash !== tx.hash) this.save(order, { phase: "sending", deliverHash: tx.hash,
        deliverySubmittedAt: order.deliverySubmittedAt ?? Date.now() });
    });
    if (!result) return;
    const current = this.store.get(order.id)!;
    if (result.status !== "success" || !result.receipt) return this.fail(current, "deliver", "NETWORK_ERROR", "Delivery transaction reverted");
    if (!cardano) {
      if (this.evm.verifyTransfer(result.receipt, order.terms.receiveAddress, amount)) this.save(current, { phase: "delivered", deliverHash: result.hash });
      else this.fail(current, "deliver", "NETWORK_ERROR", "The ERC-20 delivery event could not be verified");
      return;
    }
    const deposit = await this.evm.depositEvidence(result.receipt, order);
    if (!deposit) return this.fail(current, "deliver", "NETWORK_ERROR", "The xReserve deposit event could not be verified");
    this.save(current, { phase: "relaying", deliverHash: result.hash, depositLogIndex: deposit.logIndex, depositBlockTime: deposit.blockTime, depositValue: deposit.value });
  }
}
