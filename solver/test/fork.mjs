// Opt-in integration run. All writes are to a loopback Anvil fork at Sepolia's chain ID.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createPublicClient, encodeFunctionData, http, parseAbi, parseEther, toHex } from "viem";
import { sepolia } from "viem/chains";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { AAVE_SEPOLIA_USDC, AAVE_SEPOLIA_WETH, termsCommitment } from "@kiln/shared";
import { credentials } from "../dist/cardano.js";
import { Evm } from "../dist/evm.js";
import { Pipeline } from "../dist/pipeline.js";
import { Store } from "../dist/store.js";

const rpc = new URL(process.env.FORK_RPC_URL ?? "http://127.0.0.1:18545");
assert.equal(rpc.hostname, "127.0.0.1");
const reader = createPublicClient({ chain: sepolia, transport: http(rpc.href) });
const info = await reader.request({ method: "anvil_nodeInfo" });
assert.ok(info.forkConfig?.forkBlockNumber);
const remote = createPublicClient({ transport: http(info.forkConfig.forkUrl) });
assert.equal(await remote.getChainId(), sepolia.id);
assert.equal(await reader.getChainId(), sepolia.id);
const signer = generatePrivateKey();
const evm = new Evm(rpc.href, signer);
const recipient = privateKeyToAccount(generatePrivateKey()).address;
const wethHolder = "0x5b071b590a59395fE4025A0Ccc1FcC931AAc1830";
const erc20 = parseAbi(["function transfer(address,uint256) returns (bool)", "function balanceOf(address) view returns (uint256)"]);
for (const address of [evm.address, wethHolder]) {
  await reader.request({ method: "anvil_setBalance", params: [address, toHex(parseEther("5"))] });
}
await reader.request({ method: "anvil_impersonateAccount", params: [wethHolder] });
const data = encodeFunctionData({ abi: erc20, functionName: "transfer", args: [evm.address, parseEther("0.06")] });
const seed = await reader.request({ method: "eth_sendTransaction", params: [{ from: wethHolder, to: AAVE_SEPOLIA_WETH, data }] });
assert.equal((await reader.waitForTransactionReceipt({ hash: seed })).status, "success");
await reader.request({ method: "anvil_stopImpersonatingAccount", params: [wethHolder] });

const terms = {
  ...JSON.parse(readFileSync(new URL("../../shared/test-vectors.json", import.meta.url))).vectors[0].terms,
  receiveChain: "ethereum-sepolia", receiveAsset: "USDC", receiveAddress: recipient, expiresAt: Date.now() + 60_000,
};
const id = "dc".repeat(32);
const commitment = termsCommitment(terms);
const cardano = {
  async lock() { return { index: 0, time: Date.now(), height: 100,
    datum: { owner: credentials(terms.ownerAddress).payment, collateral: BigInt(terms.collateralLovelace),
      borrow: BigInt(terms.borrowAmount), commitment, refundAfter: BigInt(Date.now() + 3600_000) } }; },
  async live() { return true; }, async refunded() { return false; },
};
const store = new Store(":memory:");
try {
  store.register({ id, commitment, terms, phase: "waiting", createdAt: Date.now(), updatedAt: Date.now() });
  const poll = new Pipeline(store, cardano, evm, { minHealthWad: 1_500_000_000_000_000_000n, MAX_RETRIES: 0 },
    id => assert.fail("Chain operation deferred for " + id));
  for (let i = 0; i < 18 && store.get(id).phase !== "delivered"; i++) {
    await poll.tick();
    await reader.request({ method: "anvil_mine", params: ["0x1"] });
  }
  const order = store.get(id);
  assert.equal(order.phase, "delivered", JSON.stringify(order));
  const paid = await reader.readContract({ address: AAVE_SEPOLIA_USDC, abi: erc20, functionName: "balanceOf", args: [recipient] });
  assert.equal(paid, 25_000_000n);
  assert.equal(await reader.getTransactionCount({ address: evm.address }), 4);
  console.log(JSON.stringify({ forkBlock: info.forkConfig.forkBlockNumber, borrowTx: order.borrowHash,
    transferTx: order.deliverHash, receivedAaveUSDC: Number(paid) / 1e6 }));
} finally { store.close(); }
