import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { createPublicClient, http, TransactionReceiptNotFoundError } from "viem";
import { foundry } from "viem/chains";

const [dbPath, endpoint, id, mode] = process.argv.slice(2);
const db = new Database(dbPath);
try {
  const client = createPublicClient({ chain: foundry, transport: http(endpoint, { timeout: 45_000 }) });
  const row = db.prepare("SELECT raw,hash,confirmed FROM tx WHERE id=?").get(id);
  if (mode === "before-send") process.kill(process.pid, "SIGKILL");
  if (mode === "after-send") {
    // The node accepts the raw transaction. Kill before the worker can record acknowledgement.
    await client.sendRawTransaction({ serializedTransaction: row.raw });
    process.kill(process.pid, "SIGKILL");
  }
  if (!row.confirmed) {
    const existing = await client.getTransactionReceipt({ hash: row.hash }).catch(error => {
      if (error instanceof TransactionReceiptNotFoundError) return null;
      throw error;
    });
    if (!existing) {
      assert.equal(await client.sendRawTransaction({ serializedTransaction: row.raw }), row.hash);
    }
    const result = existing ?? await client.waitForTransactionReceipt({ hash: row.hash, timeout: 90_000 });
    assert.equal(result.status, "success");
    if (mode === "after-receipt") process.kill(process.pid, "SIGKILL");
    db.prepare("UPDATE tx SET confirmed=1 WHERE id=?").run(id);
  }
} finally {
  db.close();
}
