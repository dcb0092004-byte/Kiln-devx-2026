import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { spawn } from "node:child_process";
import Database from "better-sqlite3";
import { createPublicClient, createWalletClient, encodeFunctionData, http, isAddress, keccak256, parseAbi,
  parseEventLogs, parseEther, toHex, zeroHash } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import { shared } from "./shared.mjs";
import { addressCredentials, encodeRecipient, testAddress } from "./cardano.mjs";

const rpc = new URL(process.env.FORK_RPC_URL ?? "http://127.0.0.1:18545");
assert.equal(rpc.hostname, "127.0.0.1", "This runner only writes to a loopback Anvil fork");
const client = createPublicClient({ chain: foundry, transport: http(rpc.href, { timeout: 45_000 }) });
assert.equal(await client.getChainId(), 31337);
const nodeInfo = await client.request({ method: "anvil_nodeInfo" });
assert.ok(nodeInfo.forkConfig?.forkBlockNumber, "Start Anvil in fork mode");
const upstream = createPublicClient({ transport: http(nodeInfo.forkConfig.forkUrl) });
assert.equal(await upstream.getChainId(), 11155111, "Fork Sepolia with a local chain ID");

const { AAVE_SEPOLIA_POOL: pool, AAVE_SEPOLIA_WETH: weth, AAVE_SEPOLIA_USDC: aaveUsdc,
  CIRCLE_SEPOLIA_USDC: circleUsdc, XRESERVE_SEPOLIA: xreserve, XRESERVE_CARDANO_DOMAIN: domain } = shared;
const oracle = "0x2da88497588bf89281816106C7259e31AF45a663";
const wethAToken = "0x5b071b590a59395fE4025A0Ccc1FcC931AAc1830";
const erc20 = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)",
  "function transfer(address,uint256) returns (bool)",
  "event Transfer(address indexed from,address indexed to,uint256 value)",
]);
const aave = parseAbi([
  "function supply(address,uint256,address,uint16)",
  "function borrow(address,uint256,uint256,uint16,address)",
  "function getUserAccountData(address) view returns (uint256,uint256,uint256,uint256,uint256,uint256)",
  "event Borrow(address indexed reserve,address user,address indexed onBehalfOf,uint256 amount,uint8 interestRateMode,uint256 borrowRate,uint16 indexed referralCode)",
]);
const aaveOracle = parseAbi([
  "function getAssetPrice(address) view returns (uint256)",
  "function BASE_CURRENCY_UNIT() view returns (uint256)",
]);
const circle = parseAbi([
  "function masterMinter() view returns (address)",
  "function configureMinter(address,uint256) returns (bool)",
  "function mint(address,uint256) returns (bool)",
]);
const bridge = parseAbi([
  "function isRemoteDomainRegistered(uint32) view returns (bool)",
  "function domainDepositsPaused(uint32) view returns (bool)",
  "function getRemoteToken(uint32,address) view returns (bytes32)",
  "function depositToRemote(uint256,uint32,bytes32,address,uint256,bytes)",
  "event DepositedToRemote(address indexed localToken,uint256 value,address indexed localDepositor,bytes32 indexed remoteRecipient,uint32 remoteDomain,bytes32 remoteToken,uint256 maxFee,bytes hookData)",
]);

const account = privateKeyToAccount(generatePrivateKey());
const recipient = process.argv[2] ?? privateKeyToAccount(generatePrivateKey()).address;
assert.ok(isAddress(recipient));
const wallet = createWalletClient({ chain: foundry, account, transport: http(rpc.href, { timeout: 45_000 }) });
const read = (address, abi, functionName, args = []) => client.readContract({ address, abi, functionName, args });
const balance = (token, who = account.address) => read(token, erc20, "balanceOf", [who]);
const receipt = async hash => {
  const result = await client.waitForTransactionReceipt({ hash, timeout: 90_000 });
  assert.equal(result.status, "success");
  return result;
};
const write = async (address, abi, functionName, args) => {
  const { request } = await client.simulateContract({ address, abi, functionName, args, account });
  return receipt(await wallet.writeContract(request));
};
async function localFunding(from, address, abi, functionName, args) {
  await client.request({ method: "anvil_setBalance", params: [from, toHex(parseEther("10"))] });
  await client.request({ method: "anvil_impersonateAccount", params: [from] });
  try {
    const data = encodeFunctionData({ abi, functionName, args });
    const hash = await client.request({ method: "eth_sendTransaction", params: [{ from, to: address, data }] });
    await receipt(hash);
  } finally {
    await client.request({ method: "anvil_stopImpersonatingAccount", params: [from] });
  }
}

const temp = await mkdtemp(join(tmpdir(), "kiln-fork-"));
const dbPath = join(temp, "outbox.sqlite");
const db = new Database(dbPath);
db.pragma("synchronous = FULL");
db.exec("CREATE TABLE tx (id TEXT PRIMARY KEY, raw TEXT NOT NULL, nonce INTEGER NOT NULL UNIQUE, hash TEXT NOT NULL UNIQUE, confirmed INTEGER NOT NULL DEFAULT 0)");
db.close();

async function child(id, mode) {
  const proc = spawn(process.execPath, [new URL("./send-child.mjs", import.meta.url).pathname, dbPath, rpc.href, id, mode],
    { stdio: ["ignore", "ignore", "inherit"] });
  const [code, signal] = await once(proc, "exit");
  if (mode === "recover") assert.equal(code, 0);
  else assert.equal(signal, "SIGKILL");
}

async function sendWithCrash(id, to, abi, functionName, args, crash) {
  const data = encodeFunctionData({ abi, functionName, args });
  const prepared = await wallet.prepareTransactionRequest({ account, to, data });
  const raw = await wallet.signTransaction(prepared);
  const hash = keccak256(raw);
  const store = new Database(dbPath);
  store.prepare("INSERT INTO tx(id, raw, nonce, hash) VALUES (?, ?, ?, ?)").run(id, raw, prepared.nonce, hash);
  store.close();
  await child(id, crash);
  await child(id, "recover");
  await child(id, "recover");
  const reopened = new Database(dbPath, { readonly: true });
  assert.deepEqual(reopened.prepare("SELECT hash,confirmed FROM tx WHERE id=?").get(id), { hash, confirmed: 1 });
  reopened.close();
  assert.equal(await client.getTransactionCount({ address: account.address }), prepared.nonce + 1);
  return receipt(hash);
}

try {
  const block = nodeInfo.forkConfig.forkBlockNumber;
  await client.request({ method: "anvil_setBalance", params: [account.address, toHex(parseEther("10"))] });
  const collateral = parseEther("0.05");
  assert.ok(await balance(weth, wethAToken) >= collateral);
  await localFunding(wethAToken, weth, erc20, "transfer", [account.address, collateral]);
  await write(weth, erc20, "approve", [pool, collateral]);
  const supply = await write(pool, aave, "supply", [weth, collateral, account.address, 0]);
  const [value, existingDebt, available, threshold] = await read(pool, aave, "getUserAccountData", [account.address]);
  const amount = BigInt(process.argv[3] ?? "25000000");
  assert.ok(amount > 0n);
  const price = await read(oracle, aaveOracle, "getAssetPrice", [aaveUsdc]);
  const usdBase = amount * price / 1_000_000n;
  assert.ok(usdBase <= available);
  assert.ok(value * threshold * 2n >= (existingDebt + usdBase) * 30_000n);
  const borrowArgs = [aaveUsdc, amount, 2n, 0, account.address];
  await client.simulateContract({ address: pool, abi: aave, functionName: "borrow", args: borrowArgs, account });
  const borrow = await sendWithCrash("borrow", pool, aave, "borrow", borrowArgs, "after-send");
  const borrowed = parseEventLogs({ abi: aave, eventName: "Borrow", logs: borrow.logs });
  assert.equal(borrowed.length, 1);
  assert.equal(borrowed[0].args.amount, amount);
  assert.equal(await balance(aaveUsdc), amount);
  const accountAfter = await read(pool, aave, "getUserAccountData", [account.address]);
  assert.ok(accountAfter[5] >= 1_500_000_000_000_000_000n);

  const delivery = await sendWithCrash("transfer", aaveUsdc, erc20, "transfer", [recipient, amount], "before-send");
  assert.equal(await balance(aaveUsdc, recipient), amount);
  assert.equal(await balance(aaveUsdc), 0n);

  assert.equal(await read(xreserve, bridge, "isRemoteDomainRegistered", [domain]), true);
  assert.equal(await read(xreserve, bridge, "domainDepositsPaused", [domain]), false);
  assert.equal(await read(xreserve, bridge, "getRemoteToken", [domain, aaveUsdc]), zeroHash);
  const remoteToken = await read(xreserve, bridge, "getRemoteToken", [domain, circleUsdc]);
  assert.notEqual(remoteToken, zeroHash);
  const demoAddress = testAddress(0, "11".repeat(28), "22".repeat(28));
  assert.equal(addressCredentials(demoAddress).payment, "11".repeat(28));
  const { remoteRecipient, hookData } = encodeRecipient(demoAddress);
  const masterMinter = await read(circleUsdc, circle, "masterMinter");
  await localFunding(masterMinter, circleUsdc, circle, "configureMinter", [account.address, amount]);
  await write(circleUsdc, circle, "mint", [account.address, amount]);
  await write(circleUsdc, erc20, "approve", [xreserve, amount]);
  const args = [amount, domain, remoteRecipient, circleUsdc, 0n, hookData];
  await client.simulateContract({ address: xreserve, abi: bridge, functionName: "depositToRemote", args, account });
  const deposit = await sendWithCrash("deposit", xreserve, bridge, "depositToRemote", args, "after-receipt");
  const events = parseEventLogs({ abi: bridge, eventName: "DepositedToRemote", logs: deposit.logs });
  assert.equal(events.length, 1);
  assert.equal(events[0].args.value, amount);
  assert.equal(events[0].args.remoteDomain, domain);
  assert.equal(events[0].args.remoteRecipient, remoteRecipient);
  assert.equal(events[0].args.remoteToken, remoteToken);
  assert.equal(events[0].args.hookData, hookData);
  assert.equal(await balance(circleUsdc), 0n);
  console.log({ forkBlock: block, supply: supply.transactionHash, borrow: borrow.transactionHash,
    transfer: delivery.transactionHash, deposit: deposit.transactionHash,
    solverHealthFactor: Number(accountAfter[5]) / 1e18, recipient, recipientNetAaveUsdc: Number(amount) / 1e6 });
} finally {
  await rm(temp, { recursive: true, force: true });
}
