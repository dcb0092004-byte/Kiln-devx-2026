import assert from "node:assert/strict";
import { concatHex, decodeEventLog, encodeAbiParameters, keccak256, parseAbi, sliceHex } from "viem";
import { encodeRecipient } from "./cardano.mjs";
import { shared } from "./shared.mjs";

const explorer = "https://eth-sepolia.blockscout.com/api/v2/transactions/";
const circle = "https://xreserve-api-testnet.circle.com/v1/attestations";
const koios = "https://preprod.koios.rest/api/v1/tx_info";
const cases = [
  { source: "0x7c0f784ccb99478d3bf366a37c578b69be8f9bb1a756daf8eb5e9e1c86177fe0",
    destination: "01e0e83b00f9454bdf5ccb3eb27df87f18b2df18337cec296ef6656f43ff1943" },
  { source: "0x11cd7e5b0c60e6571a7a21b8b74280d3c57aca35cef9d52a43b7b83ade9110bf",
    destination: "46998a9b03618d0abfe46afaf584f2aadd0fd5a3149bff83486c97a4c35f1609" },
];
const attestationValidator = "9c52730e1f0889106470e28eb37223bb8546da347ece2c7e3c285be4";
const eventAbi = parseAbi([
  "event DepositedToRemote(address indexed localToken,uint256 value,address indexed localDepositor,bytes32 indexed remoteRecipient,uint32 remoteDomain,bytes32 remoteToken,uint256 maxFee,bytes hookData)",
]);

async function json(url, options) {
  const res = await fetch(url, { ...options, signal: AbortSignal.timeout(25_000) });
  assert.ok(res.ok, new URL(url).hostname + " HTTP " + res.status);
  return res.json();
}

function hasPayload(tx, attestation) {
  return tx.plutus_contracts.some(script => {
    if (script.script_hash !== attestationValidator || !script.valid_contract ||
        script.input.redeemer.purpose !== "reward") return false;
    const fields = script.input.redeemer.datum.value.fields;
    return fields.some(field => (field.list ?? []).some(entry => entry.bytes === attestation.payload.slice(2)));
  });
}

const mintTransactions = await json(koios, {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ _tx_hashes: cases.map(item => item.destination), _assets: true, _scripts: true }),
});

const {
  XRESERVE_SEPOLIA: xreserve, XRESERVE_CARDANO_DOMAIN: domain,
  CIRCLE_SEPOLIA_USDC: token, USDCX_PREPROD_POLICY_ID: policy,
} = shared;
const destinationUnit = shared.USDCX_PREPROD_UNIT;
const found = await Promise.all(cases.map(async ({ source, destination }) => {
  const [sourceTx, logs, attestations] = await Promise.all([
    json(explorer + source),
    json(explorer + source + "/logs"),
    json(circle + "?txHash=" + source),
  ]);
  assert.equal(sourceTx.status, "ok");
  const deposits = logs.items.filter(log => log.address.hash === xreserve && log.decoded?.method_id === "2eef4ec6");
  assert.equal(deposits.length, 1);
  const log = deposits[0];
  const { args } = decodeEventLog({ abi: eventAbi, topics: log.topics, data: log.data });
  assert.equal(args.remoteDomain, domain);
  assert.equal(args.localToken, token);
  const nonce = keccak256(concatHex([
    encodeAbiParameters([{ type: "uint32" }], [0]),
    source,
    encodeAbiParameters([{ type: "uint256" }], [BigInt(log.index)]),
  ]));
  const attestation = attestations.attestations.find(item => item.remoteDomain === domain && sliceHex(item.payload, 204, 236) === nonce);
  assert.ok(attestation, "Circle attestation matches the transaction log's deposit nonce");
  assert.equal(keccak256(attestation.payload), attestation.messageHash);
  assert.equal(sliceHex(attestation.payload, 76, 108), args.remoteRecipient);
  assert.equal(BigInt(sliceHex(attestation.payload, 8, 40)), args.value);
  assert.equal(sliceHex(attestation.payload, 240), args.hookData);
  const mintTx = mintTransactions.find(tx => tx.tx_hash === destination);
  assert.ok(mintTx);
  assert.ok(hasPayload(mintTx, attestation), "Target witness must contain the exact Circle payload");
  assert.equal(mintTransactions.filter(tx => hasPayload(tx, attestation)).length, 1);
  const minted = mintTx.assets_minted.find(item => item.policy_id + item.asset_name === destinationUnit);
  assert.equal(minted.policy_id, policy);
  assert.equal(BigInt(minted.quantity), args.value);
  const claimed = mintTx.outputs.filter(output =>
    output.payment_addr.cred === args.remoteRecipient.slice(10) &&
    encodeRecipient(output.payment_addr.bech32).hookData === args.hookData,
  );
  assert.equal(claimed.length, 1);
  const paid = claimed[0].asset_list.find(item => item.policy_id + item.asset_name === destinationUnit);
  const recipient = claimed[0].payment_addr.bech32;
  assert.equal(mintTx.inputs.some(input => input.payment_addr.bech32 === recipient &&
    input.asset_list.some(item => item.policy_id + item.asset_name === destinationUnit)), false);
  assert.equal(BigInt(paid.quantity), 10_000_000n);
  return { source, sourceLogIndex: log.index, destination, messageHash: attestation.messageHash, recipient,
    depositedUsdc: Number(args.value) / 1e6, receivedUsdcx: Number(paid.quantity) / 1e6,
    elapsedSeconds: mintTx.tx_timestamp - Date.parse(sourceTx.timestamp) / 1000 };
}));

assert.equal(found[0].recipient, found[1].recipient);
assert.equal(found[0].depositedUsdc, found[1].depositedUsdc);
assert.notEqual(found[0].messageHash, found[1].messageHash);
assert.notEqual(found[0].destination, found[1].destination);
console.log(JSON.stringify(found, null, 2));
