import Database from "better-sqlite3";
import type { ErrorCode, Terms } from "@kiln/shared";
import type { Hex } from "viem";

export type Phase = "waiting" | "locked" | "borrowing" | "borrowed" | "sending" | "relaying" | "delivered" | "failed";
export type Failure = { at: "lock" | "borrow" | "deliver"; code: ErrorCode; message: string };
export type Order = {
  id: string;
  phase: Phase;
  terms: Terms;
  commitment: string;
  createdAt: number;
  updatedAt: number;
  outputIndex?: number;
  lockTime?: number;
  lockHeight?: number;
  refundAfter?: string;
  supplyBase?: string;
  borrowedAt?: number;
  borrowHash?: Hex;
  deliverHash?: Hex;
  mintHash?: string;
  depositLogIndex?: number;
  depositBlockTime?: number;
  depositValue?: string;
  deliverySubmittedAt?: number;
  bridgeFee?: string;
  bridgeStart?: number;
  continuation?: { hash: string; index: number; height: number; collateral: string };
  refunded?: boolean;
  error?: Failure;
};
export type Tx = { id: string; action: string; attempt: number; nonce: number; hash: Hex; raw: Hex; status: "pending" | "success" | "reverted"; started?: number };

export class Store {
  private db: Database.Database;
  private claimed = false;
  constructor(path: string) {
    this.db = new Database(path);
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("synchronous = FULL");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, phase TEXT NOT NULL, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS candidates (id TEXT NOT NULL, commitment TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (id, commitment));
      CREATE TABLE IF NOT EXISTS outbox (
        id TEXT NOT NULL, action TEXT NOT NULL, attempt INTEGER NOT NULL, nonce INTEGER NOT NULL UNIQUE,
        hash TEXT NOT NULL UNIQUE, raw TEXT NOT NULL, status TEXT NOT NULL, started INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (id, action, attempt)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS one_pending_nonce ON outbox(status) WHERE status = 'pending';
      CREATE TABLE IF NOT EXISTS identity (wallet TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS writer (id INTEGER PRIMARY KEY CHECK (id = 1), pid INTEGER NOT NULL);
    `);
  }

  bindWallet(wallet: string) {
    this.db.transaction(() => {
      const current = this.db.prepare("SELECT wallet FROM identity").get() as { wallet: string } | undefined;
      if (current && current.wallet !== wallet) throw new Error("Use a different Solver database for this EVM wallet");
      if (!current) this.db.prepare("INSERT INTO identity VALUES (?)").run(wallet);
    }).immediate();
  }

  claimWriter() {
    this.db.transaction(() => {
      const current = this.db.prepare("SELECT pid FROM writer WHERE id = 1").get() as { pid: number } | undefined;
      if (current) {
        let running = true;
        try { process.kill(current.pid, 0); }
        catch (error) { if ((error as { code?: string }).code === "ESRCH") running = false; }
        if (running) throw new Error("Another Solver writer owns this database");
      }
      this.db.prepare("INSERT OR REPLACE INTO writer VALUES (1, ?)").run(process.pid);
    }).immediate();
    this.claimed = true;
  }

  register(order: Order) {
    return this.db.transaction(() => {
      const previous = this.get(order.id);
      if (previous?.commitment === order.commitment) return "duplicate";
      if (previous?.outputIndex !== undefined) return "conflict";
      if (previous && previous.phase !== "waiting" && previous.error?.at !== "lock") return "conflict";
      const candidate = this.db.prepare("INSERT OR IGNORE INTO candidates VALUES (?, ?, ?)").run(order.id, order.commitment, JSON.stringify(order));
      if (!previous) {
        this.save(order);
        return "created";
      }
      if (candidate.changes === 0) return "duplicate";
      if (previous.phase === "failed") this.save({ ...previous, phase: "waiting", error: undefined });
      return "duplicate";
    }).immediate();
  }

  candidate(id: string, commitment: string): Order | undefined {
    const row = this.db.prepare("SELECT data FROM candidates WHERE id = ? AND commitment = ?").get(id, commitment) as { data: string } | undefined;
    return row && JSON.parse(row.data);
  }

  get(id: string): Order | undefined {
    const row = this.db.prepare("SELECT data FROM orders WHERE id = ?").get(id) as { data: string } | undefined;
    return row && JSON.parse(row.data);
  }

  save(order: Order) {
    this.db.prepare("INSERT INTO orders VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET phase=excluded.phase,data=excluded.data")
      .run(order.id, order.phase, JSON.stringify(order));
  }

  all(): Order[] {
    return (this.db.prepare("SELECT data FROM orders ORDER BY rowid").all() as { data: string }[]).map(row => JSON.parse(row.data));
  }

  latest(id: string, action: string): Tx | undefined {
    return this.db.prepare("SELECT * FROM outbox WHERE id = ? AND action = ? ORDER BY attempt DESC LIMIT 1").get(id, action) as Tx | undefined;
  }

  pending(): Tx | undefined {
    return this.db.prepare("SELECT * FROM outbox WHERE status = 'pending'").get() as Tx | undefined;
  }

  insert(tx: Tx) {
    this.db.prepare("INSERT INTO outbox (id,action,attempt,nonce,hash,raw,status) VALUES (?, ?, ?, ?, ?, ?, ?)").run(tx.id, tx.action, tx.attempt, tx.nonce, tx.hash, tx.raw, tx.status);
  }

  markBroadcast(hash: Hex) {
    this.db.prepare("UPDATE outbox SET started = 1 WHERE hash = ? AND status = 'pending'").run(hash);
  }

  discardUnsent(hash: Hex) {
    return this.db.prepare("DELETE FROM outbox WHERE hash = ? AND status = 'pending' AND started = 0").run(hash).changes === 1;
  }

  settle(hash: Hex, status: "success" | "reverted") {
    this.db.prepare("UPDATE outbox SET status = ? WHERE hash = ?").run(status, hash);
  }

  close() {
    if (this.claimed) this.db.prepare("DELETE FROM writer WHERE id = 1 AND pid = ?").run(process.pid);
    this.db.close();
  }
}
