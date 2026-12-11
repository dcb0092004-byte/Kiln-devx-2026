import test from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { shared, vectors } from "./shared.mjs";

test("an unverified registration cannot reserve a live lock for the wrong terms", t => {
  const db = new Database(":memory:");
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE candidate (tx_hash TEXT, commitment TEXT, PRIMARY KEY (tx_hash, commitment));
    CREATE TABLE verified (tx_hash TEXT PRIMARY KEY, commitment TEXT, output_index INTEGER);
  `);
  const txHash = "21".repeat(32);
  const { terms, commitment } = vectors.vectors[0];
  const tampered = shared.termsCommitment({ ...terms, receiveAddress: terms.ownerAddress, nonce: "21".repeat(16) });
  const submit = db.prepare("INSERT OR IGNORE INTO candidate VALUES (?, ?)");
  submit.run(txHash, tampered);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM verified").get().count, 0);
  assert.equal(submit.run(txHash, commitment).changes, 1);
  assert.equal(submit.run(txHash, commitment).changes, 0);
  // Feed only the verified transaction's exact commitment and live output into finalization.
  const verify = db.prepare(`
    INSERT OR IGNORE INTO verified
    SELECT tx_hash, commitment, ? FROM candidate WHERE tx_hash = ? AND commitment = ?
  `);
  assert.equal(verify.run(3, txHash, commitment).changes, 1);
  assert.equal(verify.run(3, txHash, tampered).changes, 0);
  assert.deepEqual(db.prepare("SELECT * FROM verified").all(), [{ tx_hash: txHash, commitment, output_index: 3 }]);
});
