import assert from "node:assert/strict";
import { Cardano } from "../dist/cardano.js";

const reader = new Cardano({ network: "preprod", lockAddress: "", policyId: "" });
const recipient = "addr_test1qpz0xzgdejqsftke9x2mj6237shdle87la9h4s377tmaax7sr6ns34laxalrjlykldku5n6trrxlhj8e9fw4jslwnnuqf2puh2";
const cases = [
  ["0x7c0f784ccb99478d3bf366a37c578b69be8f9bb1a756daf8eb5e9e1c86177fe0", 40, "2026-12-04T22:38:36Z",
    "01e0e83b00f9454bdf5ccb3eb27df87f18b2df18337cec296ef6656f43ff1943"],
  ["0x11cd7e5b0c60e6571a7a21b8b74280d3c57aca35cef9d52a43b7b83ade9110bf", 342, "2026-12-04T23:23:36Z",
    "46998a9b03618d0abfe46afaf584f2aadd0fd5a3149bff83486c97a4c35f1609"],
  ["0xe7249291958de59090276ce6f13b6b22eb8aaeb52de94a2eaf1289544ca2db79", 273, "2026-12-11T10:51:00Z",
    "383444bea8ae241e7df9ba7341d3679d43585f9e4d32c05a4bf6cf5a89cb539f", {
      receiveAddress: "addr_test1qrr9t0gusl004ratd9dqse2guagqjtvrv74eplu5hk8a3hntp8urv0d3ekvaasf9qfe3jctllzqhysgey0zfy5ud2ddsmaut80",
      bridgeStart: 5516292, depositValue: "20000000", creditedAmount: "15000000",
    }],
];
for (const [hash, index, blockDate, mint, sample = {}] of cases) {
  const { receiveAddress = recipient, bridgeStart = 5490000, depositValue = "15000000",
    creditedAmount = "10000000" } = sample;
  const order = {
    deliverHash: hash, depositLogIndex: index, depositBlockTime: Date.parse(blockDate), bridgeStart,
    terms: { receiveAddress, borrowAmount: creditedAmount }, depositValue, bridgeFee: "10000000",
  };
  assert.equal(await reader.mint(order), mint);
  const aboveCredit = (BigInt(creditedAmount) + 1n).toString();
  assert.equal(await reader.mint({ ...order, terms: { receiveAddress, borrowAmount: aboveCredit } }), undefined);
  console.log(hash + " -> " + mint);
}
