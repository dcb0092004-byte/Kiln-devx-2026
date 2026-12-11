import test from "node:test";
import assert from "node:assert/strict";
import { serializeData, mConStr0 } from "@meshsdk/core";
import { Cardano } from "../dist/cardano.js";

test("Cardano reads the canonical receipt and checks the live ledger separately", async t => {
  const lock = "14".repeat(32);
  const policyId = "15".repeat(28);
  const commitment = "16".repeat(32);
  const lockAddress = "locked-address";
  const inlineDatum = serializeData(mConStr0(["17".repeat(28), 250_000_000n, 25_000_000n, 1_500_000n, commitment, 1_800_000_000_000n]));
  const asset = { policy_id: policyId, asset_name: commitment, quantity: "1" };
  const tx = {
    tx_hash: lock, block_height: 100, tx_timestamp: 1_797_000_000,
    outputs: [{ payment_addr: { bech32: lockAddress }, tx_index: 0, inline_datum: { bytes: inlineDatum },
      value: "250000000", asset_list: [asset] }],
    assets_minted: [asset],
    plutus_contracts: [{ script_hash: policyId, valid_contract: true, input: { redeemer: { purpose: "mint" } } }],
  };
  let spent = false;
  let tip = 100;
  t.mock.method(globalThis, "fetch", async (endpoint, options) => {
    const path = new URL(endpoint).pathname.replace("/api/v1/", "");
    if (path === "tip") return Response.json([{ block_height: tip }]);
    if (path === "tx_info") {
      const request = JSON.parse(options.body);
      assert.equal(request._scripts, true);
      const response = structuredClone(tx);
      if (!request._bytecode) response.outputs[0].inline_datum.bytes = null;
      return Response.json([response]);
    }
    if (path === "utxo_info") return Response.json([{ tx_hash: lock, tx_index: 0, is_spent: spent }]);
    assert.fail("Unexpected endpoint " + path);
  });
  const reader = new Cardano({ network: "preprod", lockAddress, policyId });
  assert.equal(await reader.lock(lock), undefined);
  tip++;
  assert.equal((await reader.lock(lock)).datum.commitment, commitment);
  assert.equal(await reader.live(lock, 0), true);
  spent = true;
  assert.equal(await reader.live(lock, 0), false);
  assert.equal((await reader.lock(lock)).index, 0);
  tx.plutus_contracts[0].valid_contract = false;
  assert.equal(await reader.lock(lock), null);
});
