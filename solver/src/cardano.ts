import { bech32 } from "@scure/base";
import { deserializeDatum } from "@meshsdk/core";
import { concatHex, encodeAbiParameters, keccak256, sliceHex, type Hex } from "viem";
import { CIRCLE_SEPOLIA_USDC, USDCX_PREPROD_UNIT, XRESERVE_CARDANO_DOMAIN, type Terms } from "@kiln/shared";
import type { Order } from "./store.js";

const koios = "https://preprod.koios.rest/api/v1/";
const circle = "https://xreserve-api-testnet.circle.com/v1/attestations";
// Verified against the two public Preprod mint transactions in experiments/solver.
const attestationValidator = "9c52730e1f0889106470e28eb37223bb8546da347ece2c7e3c285be4";

export type Deployment = { network: "preprod"; lockAddress: string; policyId: string };
type Quantity = { unit: string; quantity: string };
type KoiosAsset = { policy_id: string; asset_name: string; quantity: string };
type KoiosOutput = { payment_addr: { bech32: string }; tx_hash: string; tx_index: number;
  value: string; asset_list?: KoiosAsset[]; inline_datum?: { bytes: string | null } | null };
type KoiosTx = { tx_hash: string; block_height: number; tx_timestamp: number; outputs: KoiosOutput[];
  inputs: KoiosOutput[]; assets_minted?: KoiosAsset[];
  plutus_contracts?: { script_hash: string; valid_contract: boolean; input: { redeemer: {
    purpose: string; datum: { value: { fields?: { list?: { bytes?: string }[] }[] } };
  } } }[];
};
type BlockfrostOutput = { address: string; output_index: number; amount: Quantity[]; inline_datum?: string };
type LockDatum = { owner: string; collateral: bigint; borrow: bigint; fee: bigint; commitment: string; refundAfter: bigint };
export type Lock = { index: number; time: number; height: number; datum: LockDatum };

export function credentials(address: string) {
  const { prefix, words } = bech32.decode(address as `${string}1${string}`, 1000);
  const bytes = Buffer.from(bech32.fromWords(words));
  const type = bytes[0] >> 4;
  const base = [0, 1, 2, 3].includes(type);
  if (prefix !== "addr_test" || (bytes[0] & 15) !== 0 ||
    (base ? bytes.length !== 57 : ![6, 7].includes(type) || bytes.length !== 29)) throw new Error("Invalid Cardano testnet payment address");
  return { type, payment: bytes.subarray(1, 29).toString("hex"), stake: bytes.subarray(29).toString("hex") };
}

export function encodeRecipient(address: string): { remoteRecipient: Hex; hookData: Hex } {
  const { type, payment, stake } = credentials(address);
  return {
    remoteRecipient: `0x000000${type & 1 ? "02" : "01"}${payment}`,
    hookData: stake ? `0x${"00".repeat(66)}${type & 2 ? "02" : "01"}${stake}` : "0x",
  };
}

function decodeDatum(hex: string): LockDatum {
  const data = deserializeDatum<{ constructor: number | bigint; fields: ({ bytes?: string; int?: number | bigint })[] }>(hex);
  if (Number(data.constructor) !== 0 || data.fields.length !== 6) throw new Error("Invalid Lock datum");
  const [owner, collateral, borrow, fee, commitment, refund] = data.fields;
  if (!/^[0-9a-f]{56}$/.test(owner.bytes ?? "") || !/^[0-9a-f]{64}$/.test(commitment.bytes ?? "") ||
      [collateral, borrow, fee, refund].some(field => field.int === undefined)) throw new Error("Invalid Lock datum fields");
  if ([collateral, borrow, refund].some(field => BigInt(field.int!) <= 0n) || BigInt(fee.int!) < 0n) throw new Error("Invalid Lock datum amounts");
  return { owner: owner.bytes!, collateral: BigInt(collateral.int!), borrow: BigInt(borrow.int!), fee: BigInt(fee.int!), commitment: commitment.bytes!, refundAfter: BigInt(refund.int!) };
}

export function matchesLock(lock: Lock, terms: Terms, commitment: string) {
  const owner = credentials(terms.ownerAddress);
  return !(owner.type & 1) && owner.payment === lock.datum.owner && lock.datum.commitment === commitment &&
    lock.datum.collateral === BigInt(terms.collateralLovelace) && lock.datum.borrow === BigInt(terms.borrowAmount);
}

async function request<T>(base: string, path: string, body?: object, empty404 = false): Promise<T | undefined> {
  const response = await fetch(new URL(path, base), {
    method: body ? "POST" : "GET", headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(12_000),
  });
  if (response.status === 404 && empty404) return undefined;
  if (!response.ok) throw new Error(`Chain provider HTTP ${response.status}`);
  return response.json();
}

function normalize(outputs: KoiosOutput[]): BlockfrostOutput[] {
  return outputs.map(output => ({ address: output.payment_addr.bech32, output_index: output.tx_index,
    inline_datum: output.inline_datum?.bytes ?? undefined,
    amount: [{ unit: "lovelace", quantity: output.value },
      ...(output.asset_list ?? []).map(asset => ({ unit: asset.policy_id + asset.asset_name, quantity: asset.quantity }))],
  }));
}

const payloads = (tx: KoiosTx) => (tx.plutus_contracts ?? []).flatMap(contract => {
  const redeemer = contract.input.redeemer;
  return contract.valid_contract && contract.script_hash === attestationValidator && redeemer.purpose === "reward"
    ? (redeemer.datum.value.fields ?? []).flatMap(field => (field.list ?? [])
      .flatMap(entry => entry.bytes?.startsWith("5a2e0acd") ? [`0x${entry.bytes}` as Hex] : []))
    : [];
});

function credited(tx: KoiosTx, addr: string) {
  const sum = (outputs: KoiosOutput[]) => outputs.filter(o => o.payment_addr.bech32 === addr)
    .flatMap(o => o.asset_list ?? []).filter(a => a.policy_id + a.asset_name === USDCX_PREPROD_UNIT)
    .reduce((n, a) => n + BigInt(a.quantity), 0n);
  return sum(tx.outputs) - sum(tx.inputs);
}

export class Cardano {
  constructor(private deployment: Deployment, private blockfrost?: string) {}

  private transactions(hashes: string[], scripts = false, bytecode = false) {
    return request<KoiosTx[]>(koios, "tx_info", { _tx_hashes: hashes, _inputs: true, _assets: true, _scripts: scripts, _bytecode: bytecode });
  }

  async tip() {
    const tip = await request<{ block_height: number }[]>(koios, "tip");
    if (!Number.isSafeInteger(tip?.[0]?.block_height)) throw new Error("Cardano tip unavailable");
    return tip![0].block_height;
  }

  async lock(id: string): Promise<Lock | null | undefined> {
    let data: { height: number; time: number; outputs: BlockfrostOutput[] };
    let tip: number;
    let koiosLock: KoiosTx | undefined;
    if (this.blockfrost) {
      const tx = await request<{ block: string; block_height: number; block_time?: number; invalid?: boolean; valid_contract?: boolean }>(
        this.blockfrost, `txs/${id}`, undefined, true);
      if (!tx) return undefined;
      if (tx.invalid === true || tx.valid_contract === false || (tx.invalid !== false && tx.valid_contract !== true)) return null;
      const [outputs, block, latest] = await Promise.all([
        request<{ outputs: BlockfrostOutput[] }>(this.blockfrost, `txs/${id}/utxos`),
        tx.block_time === undefined ? request<{ time: number }>(this.blockfrost, `blocks/${tx.block ?? tx.block_height}`) : null,
        request<{ height: number }>(this.blockfrost, "blocks/latest"),
      ]);
      data = { height: tx.block_height, time: (tx.block_time ?? block?.time ?? NaN) * 1000, outputs: outputs!.outputs };
      tip = latest!.height;
    } else {
      // Koios omits inline datum CBOR unless _bytecode is enabled.
      const [transactions, latest] = await Promise.all([this.transactions([id], true, true), this.tip()]);
      koiosLock = transactions?.find(tx => tx.tx_hash === id);
      if (!koiosLock) return undefined;
      if (!koiosLock.plutus_contracts?.some(script => script.script_hash === this.deployment.policyId &&
          script.valid_contract && script.input.redeemer.purpose === "mint")) return null;
      data = { height: koiosLock.block_height, time: koiosLock.tx_timestamp * 1000, outputs: normalize(koiosLock.outputs) };
      tip = latest;
    }
    if (![data.height, data.time, tip].every(Number.isSafeInteger) || tip < data.height + 1) return undefined;
    const candidates: Lock[] = [];
    for (const output of data.outputs) {
      if (output.address !== this.deployment.lockAddress || !output.inline_datum) continue;
      try {
        const datum = decodeDatum(output.inline_datum);
        const minted = output.amount.filter(asset => asset.unit.startsWith(this.deployment.policyId));
        const ada = output.amount.find(asset => asset.unit === "lovelace");
        const receiptMintedHere = !koiosLock || koiosLock.assets_minted?.some(asset =>
          asset.policy_id === this.deployment.policyId && asset.asset_name === datum.commitment && asset.quantity === "1");
        if (receiptMintedHere && minted.length === 1 && minted[0].unit === this.deployment.policyId + datum.commitment && minted[0].quantity === "1" &&
          ada && BigInt(ada.quantity) >= datum.collateral) {
          candidates.push({ index: output.output_index, time: data.time, height: data.height, datum });
        }
      } catch { /* An unrelated output can carry an arbitrary datum. */ }
    }
    return candidates.length === 1 ? candidates[0] : null;
  }

  async live(id: string, index: number) {
    // The UTxO query reads the current ledger. The tx detail above also returns spent outputs.
    const utxo = await request<{ is_spent: boolean; tx_hash: string; tx_index: number }[]>(koios, "utxo_info",
      { _utxo_refs: [`${id}#${index}`], _extended: true });
    return utxo?.length === 1 && utxo[0].tx_hash === id && utxo[0].tx_index === index && utxo[0].is_spent === false;
  }

  private async addressTxs(address: string, from: number) {
    const hashes: string[] = [];
    for (let offset = 0; ; offset += 100) {
      const data = await request<{ tx_hash: string }[]>(koios, `address_txs?limit=100&offset=${offset}`,
        { _addresses: [address], _after_block_height: from });
      hashes.push(...(data ?? []).map(tx => tx.tx_hash));
      if (!data || data.length < 100) return hashes;
    }
  }

  // Follow one confirmed spend at a time, including spends that occurred
  // while the process was offline. A commitment alone cannot identify a lock.
  async positionChange(order: Order): Promise<Pick<Order, "continuation" | "refunded"> | undefined> {
    const current = order.continuation ?? {
      hash: order.id, index: order.outputIndex!, height: order.lockHeight!, collateral: order.terms.collateralLovelace,
    };
    if (await this.live(current.hash, current.index)) return;
    const { lockAddress, policyId } = this.deployment;
    const hashes = await this.addressTxs(lockAddress, current.height);
    const tip = await this.tip();
    const receipt = (asset: KoiosAsset) => asset.policy_id === policyId && asset.asset_name === order.commitment;
    for (let offset = 0; offset < hashes.length; offset += 25) {
      const page = await this.transactions(hashes.slice(offset, offset + 25), true, true);
      for (const tx of page ?? []) {
        const input = tx.inputs.find(i => i.tx_hash === current.hash && i.tx_index === current.index);
        if (!input || !Number.isSafeInteger(tx.block_height) || tx.block_height >= tip ||
            !tx.plutus_contracts?.some(c => c.script_hash === policyId && c.valid_contract &&
              c.input.redeemer.purpose === "spend")) continue;
        if (tx.assets_minted?.some(a => receipt(a) && a.quantity === "-1")) return { refunded: true };
        const outputs = tx.outputs.filter(o => o.payment_addr.bech32 === lockAddress);
        const next = outputs[0];
        if (tx.assets_minted?.length || outputs.length !== 1 || !input.inline_datum?.bytes ||
            !next.inline_datum?.bytes || next.asset_list?.length !== 1 || !receipt(next.asset_list[0]) ||
            next.asset_list[0].quantity !== "1" || !Number.isSafeInteger(next.tx_index)) return;
        const before = decodeDatum(input.inline_datum.bytes);
        const after = decodeDatum(next.inline_datum.bytes);
        const delta = after.collateral - before.collateral;
        if (before.collateral !== BigInt(current.collateral) || before.commitment !== order.commitment ||
            before.owner !== credentials(order.terms.ownerAddress).payment || before.borrow !== BigInt(order.terms.borrowAmount) ||
            before.refundAfter !== BigInt(order.refundAfter!) || after.commitment !== before.commitment ||
            after.owner !== before.owner || after.borrow !== before.borrow || after.refundAfter !== before.refundAfter ||
            after.fee !== before.fee || delta <= 0n || BigInt(next.value) - BigInt(input.value) !== delta ||
            BigInt(next.value) < after.collateral) return;
        return { continuation: { hash: tx.tx_hash, index: next.tx_index, height: tx.block_height,
          collateral: after.collateral.toString() } };
      }
    }
  }

  async mint(order: Order) {
    const ethHash = order.deliverHash!;
    const nonce = keccak256(concatHex([
      encodeAbiParameters([{ type: "uint32" }], [0]), ethHash,
      encodeAbiParameters([{ type: "uint256" }], [BigInt(order.depositLogIndex!)]),
    ]));
    const result = await request<{ attestations: { payload: Hex; remoteDomain: number; messageHash: Hex }[] }>(
      circle, `attestations?txHash=${ethHash}`, undefined, true);
    const { remoteRecipient, hookData } = encodeRecipient(order.terms.receiveAddress);
    const principal = BigInt(order.terms.borrowAmount);
    const fee = BigInt(order.bridgeFee!);
    const value = BigInt(order.depositValue!);
    const proof = result?.attestations.find(item => item.remoteDomain === XRESERVE_CARDANO_DOMAIN &&
      item.payload.startsWith("0x5a2e0acd00000001") && keccak256(item.payload) === item.messageHash &&
      sliceHex(item.payload, 204, 236) === nonce && sliceHex(item.payload, 76, 108) === remoteRecipient &&
      sliceHex(item.payload, 120, 140) === CIRCLE_SEPOLIA_USDC.toLowerCase() &&
      BigInt(sliceHex(item.payload, 8, 40)) === value && BigInt(sliceHex(item.payload, 172, 204)) === fee &&
      sliceHex(item.payload, 240) === hookData);
    if (!proof) return undefined;
    const [hashes, tip] = await Promise.all([this.addressTxs(order.terms.receiveAddress, order.bridgeStart!), this.tip()]);
    for (let offset = 0; offset < hashes.length; offset += 25) {
      const txs = await this.transactions(hashes.slice(offset, offset + 25), true);
      const match = txs?.find(tx => tip >= tx.block_height + 1 && tx.tx_timestamp * 1000 >= order.depositBlockTime! &&
        tx.assets_minted?.some(a => a.policy_id + a.asset_name === USDCX_PREPROD_UNIT && BigInt(a.quantity) > 0n) &&
        credited(tx, order.terms.receiveAddress) >= principal &&
        payloads(tx).filter(p => sliceHex(p, 76, 108) === remoteRecipient && sliceHex(p, 240) === hookData).length === 1 &&
        payloads(tx).includes(proof.payload));
      if (match) return match.tx_hash;
    }
  }
}
