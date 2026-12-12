import test from "node:test";
import assert from "node:assert/strict";
import { serializeData, mConStr0 } from "@meshsdk/core";
import { Cardano, credentials } from "../dist/cardano.js";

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

test("tracks confirmed TopUp by exact input, then follows the new output to Refund", async t => {
  const policyId = "35".repeat(28), commitment = "36".repeat(32);
  const id = "37".repeat(32), hash = "38".repeat(32), lockAddress = "kiln";
  const ownerAddress = "addr_test1qpz0xzgdejqsftke9x2mj6237shdle87la9h4s377tmaax7sr6ns34laxalrjlykldku5n6trrxlhj8e9fw4jslwnnuqf2puh2";
  const owner = credentials(ownerAddress).payment;
  const asset = { policy_id: policyId, asset_name: commitment, quantity: "1" };
  const refundAfter = "1800000000000";
  const order = { id, commitment, lockHeight: 100, outputIndex: 0, refundAfter,
    terms: { ownerAddress, collateralLovelace: "250000000", borrowAmount: "25000000" } };
  const output = (tx_hash, tx_index, value) => ({
    tx_hash, tx_index, payment_addr: { bech32: lockAddress }, asset_list: [asset], value,
    inline_datum: { bytes: serializeData(mConStr0([owner, BigInt(value), 25000000n, 1500000n, commitment, BigInt(refundAfter)])) },
  });
  const tx = { tx_hash: hash, inputs: [output(id, 0, "250000000")], block_height: 101,
    outputs: [output(hash, 2, "282051283")], assets_minted: [],
    plutus_contracts: [{ script_hash: policyId, valid_contract: true, input: { redeemer: { purpose: "spend" } } }] };
  let tip = 101;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const body = JSON.parse(options.body ?? "{}");
    switch (new URL(url).pathname.split("/").at(-1)) {
      case "tip": return Response.json([{ block_height: tip }]);
      case "utxo_info": return Response.json([{ is_spent: true, ...tx.inputs[0] }]);
      case "address_txs": return Response.json([{ tx_hash: tx.tx_hash }]);
      case "tx_info":
        assert.ok(body._inputs && body._bytecode && body._scripts);
        return Response.json([tx]);
      default: assert.fail(String(url));
    }
  });
  const reader = new Cardano({ network: "preprod", policyId, lockAddress });
  assert.equal(await reader.positionChange(order), undefined);
  tip = 104;
  tx.inputs[0].tx_index = 1;
  assert.equal(await reader.positionChange(order), undefined);
  tx.inputs[0].tx_index = 0;
  tx.outputs[0].value = "282051282";
  assert.equal(await reader.positionChange(order), undefined);
  tx.outputs[0].value = "282051283";
  const change = await reader.positionChange(order);
  assert.deepEqual(change, { continuation: { hash, index: 2, height: 101, collateral: "282051283" } });
  tx.tx_hash = "39".repeat(32);
  tx.block_height = 103;
  tx.inputs = tx.outputs;
  tx.outputs = [];
  tx.assets_minted = [{ ...asset, quantity: "-1" }];
  assert.deepEqual(await reader.positionChange({ ...order, ...change }), { refunded: true });
});
