import assert from "node:assert/strict";
import { Cardano } from "../dist/cardano.js";

const reader = new Cardano({ network: "preprod", lockAddress: "", policyId: "" });
const recipient = "addr_test1qpz0xzgdejqsftke9x2mj6237shdle87la9h4s377tmaax7sr6ns34laxalrjlykldku5n6trrxlhj8e9fw4jslwnnuqf2puh2";
const cases = [
  ["0x7c0f784ccb99478d3bf366a37c578b69be8f9bb1a756daf8eb5e9e1c86177fe0", 40, "2026-12-04T22:38:36Z",
    "01e0e83b00f9454bdf5ccb3eb27df87f18b2df18337cec296ef6656f43ff1943"],
  ["0x11cd7e5b0c60e6571a7a21b8b74280d3c57aca35cef9d52a43b7b83ade9110bf", 342, "2026-12-04T23:23:36Z",
    "46998a9b03618d0abfe46afaf584f2aadd0fd5a3149bff83486c97a4c35f1609"],
];
for (const [hash, index, blockDate, mint] of cases) {
  const order = {
    deliverHash: hash, depositLogIndex: index, depositBlockTime: Date.parse(blockDate), bridgeStart: 5490000,
    terms: { receiveAddress: recipient, borrowAmount: "10000000" }, depositValue: "15000000", bridgeFee: "10000000",
  };
  assert.equal(await reader.mint(order), mint);
  assert.equal(await reader.mint({ ...order, terms: { ...order.terms, borrowAmount: "10000001" } }), undefined);
  console.log(hash + " -> " + mint);
}
