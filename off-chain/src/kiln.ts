import { walletSpendParts, type WalletSpendParams } from "@contracts-library/meshjs";
import {
  applyParamsToScript,
  type BuiltTx,
  type Data,
  deserializeAddress,
  deserializeDatum,
  guard,
  mConStr0,
  mConStr1,
  mConStr2,
  mConStr3,
  mint,
  type NetworkInput,
  output,
  type Payer,
  type Protocol,
  pubKeyAddress,
  referenceInput,
  resolveScriptHash,
  serializeAddressObj,
  spend,
  TxBuilder,
  type UTxO,
  validity,
} from "@meshsdk/core";
import { KilnError, parseTerms, termsCommitment, type Terms } from "@kiln/shared";

import {
  findSettingsUtxo,
  findValidator,
  type KilnProvider,
  LANGUAGE_VERSION,
  requireBundledBlueprint,
  type SettingsRef,
} from "./contract.js";

// Off-chain bindings for the Kiln validator (on-chain/validators/kiln.ak; spec
// in spec/kiln.md). No Node-only dependencies: a browser frontend and the
// Solver both import this module.
//
//   const kiln = new KilnContract({ provider, network, wallet, deployment });
//   const built = await kiln.buildLock({ terms, feeLovelace, refundAfterMs });
//   await built.sign();      // the wallet signs (CIP-30 signTx in a browser)
//   await built.submit();
//   built.txHash             // -> POST /orders { terms, lockTxHash }

// ------------------------------- Types ---------------------------------------

export type KilnNetwork = "preprod" | "preview" | "mainnet" | "devnet";

/** What a Kiln deployment is: the validator's parameters. */
export type KilnDeployment = {
  network: KilnNetwork;
  smartWallet?: import("./smart-wallet.js").WalletDeployment;
  /** Published identities, when loading an existing deployment. */
  policyId?: string;
  lockAddress?: string;
  /** The contracts-library Settings instance holding pause_protocol. */
  settings: SettingsRef;
  /** The validator's min_fee parameter, lovelace, as an integer string. */
  minFeeLovelace: string;
  /**
   * The validator's min_refund_delay parameter, ms: how long after the lock's
   * deadline the owner must wait to refund. 3_600_000 on preprod.
   */
  minRefundDelayMs: number;
  /** The Solver's payment key hash (56 hex chars): solver_pkh. */
  solverPkh: string;
};

/** The parameterised validator and what derives from it. */
export type KilnScripts = {
  /** The parameterised script (CBOR hex). */
  kiln: string;
  /** The receipt policy id = the script hash. */
  policyId: string;
  /** The enterprise script address collateral is locked at. */
  lockAddress: string;
  /**
   * Where lock transactions pay the Solver's fee: the enterprise address of
   * `solverPkh`. The Solver's wallet may use a base address (same key, with a
   * stake key) and then does not list these UTxOs: query this address.
   */
  feeAddress: string;
};

/** The lock datum, decoded. Field order matches on-chain LockDatum. */
export type LockDatum = {
  /** The owner's payment key hash, 56 hex chars. */
  owner: string;
  collateral: bigint;
  /** USDC base units. */
  borrowAmount: bigint;
  /** Origination fee paid to the Solver, lovelace. */
  fee: bigint;
  /** 64 hex chars; also the receipt's asset name. */
  termsCommitment: string;
  /** POSIX ms. */
  refundAfter: bigint;
};

export type BuildLockInput = {
  terms: Terms;
  smartWallet?: Pick<WalletSpendParams, "walletUtxo" | "settingsUtxo" | "script" | "datum" | "spenderScripts">;
  reserve?: { amount: bigint; expiresAt: number };
  /** The origination fee, lovelace; at least the deployment's minFeeLovelace. */
  feeLovelace: bigint;
  /**
   * POSIX ms from which the owner may refund. Must fall between the
   * deployment's minRefundDelayMs and 7 days after the lock's validity upper
   * bound (see `lockDeadline`); `earliestRefundAfter` gives the minimum.
   */
  refundAfterMs: number;
  /** "Now" for the validity window, POSIX ms; defaults to Date.now(). */
  now?: number;
};

export type KilnContractInput = {
  /** Reads chain state and submits. */
  provider: KilnProvider;
  /** "preview", "preprod", "mainnet", or a devnet's customNetwork(...). */
  network: NetworkInput;
  /**
   * Who pays, signs and gets the change: a browser's CIP-30 API (the object
   * `enable()` returns) or a MeshWallet. Any Mesh `Payer` works for building
   * (an address, or a `{ changeAddress, utxos }` snapshot), but only a wallet
   * can then `sign()`. Not needed to read locks.
   */
  wallet?: Payer;
  deployment: KilnDeployment;
  /** Protocol parameters to build with instead of reading them from the provider. */
  params?: Protocol;
  /** Cost models (V1, V2, V3) to build with instead of reading them from the provider. */
  costModels?: number[][];
};

// ------------------------------ Constants ------------------------------------

/** min_refund_delay for a preprod or mainnet deployment: 1 hour. */
export const DEFAULT_MIN_REFUND_DELAY_MS = 3_600_000;
/** refund_after - validity upper bound is at most this (on-chain max_refund_delay). */
export const MAX_REFUND_DELAY_MS = 604_800_000;
/** How long a lock transaction stays valid when the quote allows it. */
export const LOCK_TTL_MS = 10 * 60_000;
/**
 * The validity upper bound becomes the slot containing it, so the script can
 * see a bound up to one slot earlier. Keep this margin below the 7-day limit.
 */
const SLOT_MARGIN_MS = 60_000;

// Redeemers, in constructor order.
const MINT_RECEIPT = mConStr0([]);
const BURN_RECEIPT = mConStr1([]);
export const SPEND_REDEEMERS = { Refund: mConStr0([]), Close: mConStr1([]), Liquidate: mConStr2([]), TopUp: mConStr3([]) };
const REFUND = SPEND_REDEEMERS.Refund;

// ----------------------------- Pure helpers ----------------------------------

/** The kiln validator's compiled code from the bundled blueprint. */
export function kilnCompiledCode(): string {
  return findValidator(requireBundledBlueprint(), "kiln.spend");
}

/** Apply the deployment's parameters and derive the policy id and lock address. */
export function deriveKilnScripts(
  deployment: KilnDeployment,
  network: NetworkInput,
  compiledCode = kilnCompiledCode(),
): KilnScripts {
  const kiln = applyParamsToScript(compiledCode, [
    deployment.settings.policyId,
    deployment.settings.tokenName,
    BigInt(deployment.minFeeLovelace),
    BigInt(deployment.minRefundDelayMs),
    deployment.solverPkh,
  ]);
  const policyId = resolveScriptHash(kiln, LANGUAGE_VERSION);
  const builder = new TxBuilder({ network });
  const lockAddress = builder.scriptAddress({ code: kiln, version: LANGUAGE_VERSION });
  const feeAddress = serializeAddressObj(
    pubKeyAddress(deployment.solverPkh),
    builder.network.networkId,
  );
  return { kiln, policyId, lockAddress, feeAddress };
}

/** policy id + asset name: the receipt's unit for a commitment. */
export function receiptUnit(policyId: string, commitment: string): string {
  return policyId + commitment;
}

/** LockDatum as Plutus data: Constr 0 [owner, collateral, borrow_amount, fee, terms_commitment, refund_after]. */
export function lockDatumData(datum: LockDatum): Data {
  return mConStr0([
    datum.owner,
    datum.collateral,
    datum.borrowAmount,
    datum.fee,
    datum.termsCommitment,
    datum.refundAfter,
  ]);
}

type JsonField = { bytes?: string; int?: number | bigint | string };

/** Decode a lock datum from its CBOR hex. Throws on any other shape. */
export function decodeLockDatumCbor(cbor: string): LockDatum {
  const raw = deserializeDatum<{ constructor?: number | bigint; fields?: JsonField[] }>(cbor);
  const fields = raw.fields;
  if (Number(raw.constructor) !== 0 || !Array.isArray(fields) || fields.length !== 6) {
    throw new Error("Not a Kiln LockDatum: expected Constr 0 with 6 fields");
  }
  const bytes = (i: number, len: number): string => {
    const value = fields[i]?.bytes;
    if (typeof value !== "string" || value.length !== len * 2) {
      throw new Error(`Not a Kiln LockDatum: field ${i} must be ${len} bytes`);
    }
    return value;
  };
  const int = (i: number): bigint => {
    const value = fields[i]?.int;
    if (value === undefined) throw new Error(`Not a Kiln LockDatum: field ${i} must be an integer`);
    return BigInt(value);
  };
  return {
    owner: bytes(0, 28),
    collateral: int(1),
    borrowAmount: int(2),
    fee: int(3),
    termsCommitment: bytes(4, 32),
    refundAfter: int(5),
  };
}

/** Read the fixed grant for a matching lock without building or signing a transaction. */
export function readReserve(reserve: UTxO, datum: LockDatum, now = Date.now()) {
  const grant = deserializeDatum<{ constructor: number; fields: JsonField[] }>(reserve.output.plutusData ?? "");
  const [owner, commitment, amount, expiry] = grant.fields;
  const delta = BigInt(amount?.int ?? 0);
  const expiresAt = Math.min(Number(expiry?.int), Number(datum.refundAfter));
  if (Number(grant.constructor) !== 0 || grant.fields.length !== 4 || owner?.bytes !== datum.owner ||
      commitment?.bytes !== datum.termsCommitment || delta <= 0n || !Number.isSafeInteger(expiresAt) || expiresAt <= now) {
    throw new Error("Invalid or expired reserve");
  }
  return { amount: delta, expiresAt };
}

/** Decode the inline datum of a lock UTxO. */
export function decodeLockDatum(utxo: UTxO): LockDatum {
  const cbor = utxo.output.plutusData;
  if (cbor === undefined) throw new Error("The UTxO has no inline datum");
  return decodeLockDatumCbor(cbor);
}

/**
 * The payment key hash of an address, bech32 or hex (CIP-30 wallets give
 * hex). Throws for a script address.
 */
export function paymentKeyHashOf(address: string): string {
  if (/^[0-9a-fA-F]+$/.test(address)) {
    const header = Number.parseInt(address.slice(0, 2), 16) >> 4;
    // Shelley types 0-7: even types have a key payment credential.
    if (header > 7 || header % 2 !== 0) throw new Error("Not a key-hash payment address");
    return address.slice(2, 58).toLowerCase();
  }
  const { pubKeyHash } = deserializeAddress(address);
  if (!pubKeyHash) throw new Error("Not a key-hash payment address");
  return pubKeyHash;
}

/**
 * The validity upper bound a lock transaction gets: the quote's expiry, but at
 * most LOCK_TTL_MS from now. Pick refundAfterMs relative to it.
 */
export function lockDeadline(terms: Pick<Terms, "expiresAt">, now = Date.now()): number {
  return Math.min(terms.expiresAt, now + LOCK_TTL_MS);
}

/** The earliest refundAfterMs a lock built at `now` accepts. */
export function earliestRefundAfter(
  deployment: Pick<KilnDeployment, "minRefundDelayMs">,
  terms: Pick<Terms, "expiresAt">,
  now = Date.now(),
): number {
  return lockDeadline(terms, now) + deployment.minRefundDelayMs;
}

// ------------------------------- Contract ------------------------------------

export class KilnContract {
  private readonly provider: KilnProvider;
  private readonly wallet?: Payer;
  private readonly deployment: KilnDeployment;
  private readonly builder: TxBuilder;
  private readonly scripts: KilnScripts;

  constructor(input: KilnContractInput) {
    this.provider = input.provider;
    this.wallet = input.wallet;
    this.deployment = input.deployment;
    this.builder = new TxBuilder({
      network: input.network,
      provider: input.provider,
      ...(input.params ? { params: input.params } : {}),
      ...(input.costModels ? { costModels: input.costModels } : {}),
    });
    this.scripts = deriveKilnScripts(input.deployment, input.network);
    const { policyId, lockAddress } = input.deployment;
    if ((policyId !== undefined && policyId !== this.scripts.policyId) ||
        (lockAddress !== undefined && lockAddress !== this.scripts.lockAddress)) {
      throw new Error("Kiln deployment does not match the bundled blueprint. Use the matching script version.");
    }
  }

  /** The parameterised script, policy id, lock address and fee address. Pure: no network. */
  getScripts(): KilnScripts {
    return this.scripts;
  }

  getReserveScript() {
    const code = applyParamsToScript(findValidator(requireBundledBlueprint(), "reserve.spend"), [
      this.scripts.policyId, this.deployment.solverPkh,
    ]);
    const script = { code, version: LANGUAGE_VERSION };
    return { script, address: this.builder.scriptAddress(script) };
  }

  private requireWallet(): Payer {
    if (this.wallet === undefined) {
      throw new Error("This KilnContract has no wallet: pass one to build transactions");
    }
    return this.wallet;
  }

  /**
   * Build the lock transaction: mint the receipt, lock the collateral with the
   * LockDatum, pay the fee to the Solver, read Settings, require the owner's
   * signature, and expire at `lockDeadline(terms)`. Returns the UNSIGNED
   * transaction: `await built.sign()`, then `await built.submit()`.
   */
  buildLock = async (input: BuildLockInput): Promise<BuiltTx> => {
    const wallet = this.requireWallet();
    const terms = parseTerms(input.terms);
    const now = input.now ?? Date.now();
    const until = lockDeadline(terms, now);
    if (until <= now) {
      throw new KilnError("QUOTE_EXPIRED", `The quote expired at ${new Date(terms.expiresAt).toISOString()}`);
    }

    const minFee = BigInt(this.deployment.minFeeLovelace);
    if (input.feeLovelace < minFee) {
      throw new Error(`feeLovelace ${input.feeLovelace} is below the minimum ${minFee}`);
    }
    const earliest = until + this.deployment.minRefundDelayMs;
    const latest = until + MAX_REFUND_DELAY_MS - SLOT_MARGIN_MS;
    if (input.refundAfterMs < earliest || input.refundAfterMs > latest) {
      throw new Error(
        `refundAfterMs must be between ${new Date(earliest).toISOString()} and ` +
          `${new Date(latest).toISOString()} (min_refund_delay to 7 days after the lock deadline)`,
      );
    }

    const payer = await this.builder.readPayer(wallet);
    const owner = paymentKeyHashOf(payer.changeAddress);
    const termsOwner = paymentKeyHashOf(terms.ownerAddress);
    if (owner !== termsOwner) {
      throw new Error("terms.ownerAddress does not belong to the wallet that pays and signs");
    }

    const settingsUtxo = await findSettingsUtxo(this.provider, this.deployment.settings);
    if (settingsUtxo === undefined) {
      throw new Error(
        `Settings UTxO not found at ${this.deployment.settings.address}. ` +
          "Launch the Settings instance first (`just settings-init`).",
      );
    }

    const commitment = termsCommitment(terms);
    const collateral = BigInt(terms.collateralLovelace);
    const { kiln, policyId, lockAddress } = this.scripts;
    const datum: LockDatum = {
      owner,
      collateral,
      borrowAmount: BigInt(terms.borrowAmount),
      fee: input.feeLovelace,
      termsCommitment: commitment,
      refundAfter: BigInt(input.refundAfterMs),
    };

    const grant = input.reserve;
    if (grant && (grant.amount <= 0n || !Number.isSafeInteger(grant.expiresAt) ||
        grant.expiresAt <= until || grant.expiresAt > input.refundAfterMs)) {
      throw new Error("Choose a positive reserve expiring after the lock deadline and by refundAfter");
    }
    const source = input.smartWallet;
    const withdrawal = collateral + (grant?.amount ?? 0n);
    const funds = source?.walletUtxo.output.amount ?? [];
    if (source && BigInt(funds.find(a => a.unit === "lovelace")?.quantity ?? 0) <= withdrawal) {
      throw new Error("Insufficient Smart Wallet balance for the lock, reserve and wallet continuation");
    }
    // Replace the library's unlabelled payout with Kiln's own lock and optional reserve.
    const funding = source ? walletSpendParts({
      ...source, signers: [owner], payoutAddress: lockAddress,
      payoutAmount: [{ unit: "lovelace", quantity: withdrawal.toString() }],
      changeAmount: funds.map(a => a.unit === "lovelace"
        ? { ...a, quantity: (BigInt(a.quantity) - withdrawal).toString() } : a),
    }).filter(part => !part || !("kind" in part) || part.kind !== "output" || part.label !== undefined)
      : [guard.pubKey({ keyHash: owner })];

    const built = await this.builder.build(
      [
        ...funding,
        mint.plutus({
          script: { code: kiln, version: LANGUAGE_VERSION },
          redeemer: { data: MINT_RECEIPT },
          assets: { [commitment]: 1n },
          label: "receipt",
        }),
        output({
          address: lockAddress,
          value: { lovelace: collateral, [receiptUnit(policyId, commitment)]: 1n },
          datum: { type: "inline", data: lockDatumData(datum) },
          label: "lock",
        }),
        output({
          address: this.scripts.feeAddress,
          value: { lovelace: input.feeLovelace },
          label: "fee",
        }),
        referenceInput({ utxo: settingsUtxo, label: "settings" }),
        grant && output({
          address: this.getReserveScript().address,
          value: { lovelace: grant.amount },
          datum: { type: "inline", data: mConStr0([owner, commitment, grant.amount, BigInt(grant.expiresAt)]) },
          label: "reserve",
        }),
        validity({ until }),
      ],
      { payer: wallet },
    );
    if (grant && built.outputs.find(o => o.address === this.getReserveScript().address)?.value.lovelace !== grant.amount) {
      throw new Error("Reserve is below the ledger minimum");
    }
    return built;
  };

  /** The executor supplies its own wallet for fees and collateral. */
  async buildTopUp(lock: UTxO, reserve: UTxO, priceMicroUsd: bigint, now = Date.now()): Promise<BuiltTx> {
    const wallet = this.requireWallet();
    const { script, address } = this.getReserveScript();
    if (!this.isLock(lock) || reserve.output.address !== address || reserve.input.txHash !== lock.input.txHash) {
      throw new Error("Expected the original lock and its companion reserve");
    }
    const datum = decodeLockDatum(lock);
    if (priceMicroUsd <= 0n || datum.collateral * priceMicroUsd * 65n >= datum.borrowAmount * 100_000_000n) {
      throw new Error("Price must be positive and health factor below one");
    }
    const { amount: delta, expiresAt } = readReserve(reserve, datum, now);
    const until = Math.min(expiresAt, now + LOCK_TTL_MS);
    const solver = this.deployment.solverPkh;
    if (paymentKeyHashOf((await this.builder.readPayer(wallet)).changeAddress) !== solver) {
      throw new Error("TopUp requires the Solver wallet");
    }
    const settings = await findSettingsUtxo(this.provider, this.deployment.settings);
    if (!settings) throw new Error("Settings UTxO not found");
    const current = BigInt(lock.output.amount.find(a => a.unit === "lovelace")!.quantity);
    return this.builder.build([
      spend.plutus({ utxo: lock, script: { code: this.scripts.kiln, version: LANGUAGE_VERSION },
        redeemer: { data: SPEND_REDEEMERS.TopUp } }),
      spend.plutus({ utxo: reserve, script, redeemer: { data: mConStr0([priceMicroUsd]) } }),
      output({ label: "lock", address: lock.output.address,
        value: { lovelace: current + delta, [receiptUnit(this.scripts.policyId, datum.termsCommitment)]: 1n },
        datum: { type: "inline", data: lockDatumData({ ...datum, collateral: datum.collateral + delta }) } }),
      referenceInput({ utxo: settings }), guard.pubKey({ keyHash: solver }), validity({ until }),
    ], { payer: wallet });
  }

  async buildCancelReserve(reserve: UTxO): Promise<BuiltTx> {
    const wallet = this.requireWallet();
    const { script, address } = this.getReserveScript();
    if (reserve.output.address !== address) throw new Error("Wrong reserve address");
    const owner = paymentKeyHashOf((await this.builder.readPayer(wallet)).changeAddress);
    return this.builder.build([
      spend.plutus({ utxo: reserve, script, redeemer: { data: mConStr1([]) } }),
      guard.pubKey({ keyHash: owner }),
    ], { payer: wallet });
  }

  /**
   * Build the refund transaction: spend the lock (Refund), burn the receipt,
   * owner signs, valid from refund_after. The collateral returns to the
   * wallet as change. Works while the protocol is paused.
   */
  buildRefund = async (lockUtxo: UTxO, options: { now?: number } = {}): Promise<BuiltTx> => {
    const wallet = this.requireWallet();
    if (!this.isLock(lockUtxo)) {
      throw new Error("Not a Kiln lock UTxO (no receipt token or no valid datum)");
    }
    const datum = decodeLockDatum(lockUtxo);
    const refundAfter = Number(datum.refundAfter);
    if ((options.now ?? Date.now()) < refundAfter) {
      throw new Error(`Refund opens at ${new Date(refundAfter).toISOString()}`);
    }
    const payer = await this.builder.readPayer(wallet);
    if (paymentKeyHashOf(payer.changeAddress) !== datum.owner) {
      throw new Error("Only the owner of this lock can refund it");
    }

    const script = { code: this.scripts.kiln, version: LANGUAGE_VERSION };
    return this.builder.build(
      [
        spend.plutus({ utxo: lockUtxo, script, redeemer: { data: REFUND }, label: "lock" }),
        mint.plutus({
          script,
          redeemer: { data: BURN_RECEIPT },
          assets: { [datum.termsCommitment]: -1n },
          label: "receipt",
        }),
        guard.pubKey({ keyHash: datum.owner }),
        validity({ from: refundAfter }),
      ],
      { payer: wallet },
    );
  };

  /**
   * Whether a UTxO is a genuine lock: at this script, holding exactly one
   * receipt whose name equals the datum's terms_commitment.
   */
  isLock(utxo: UTxO): boolean {
    const { policyId } = this.scripts;
    try {
      if (deserializeAddress(utxo.output.address).scriptHash !== policyId) return false;
      const datum = decodeLockDatum(utxo);
      const unit = receiptUnit(policyId, datum.termsCommitment);
      return utxo.output.amount.some((a) => a.unit === unit && a.quantity === "1");
    } catch {
      return false;
    }
  }

  /**
   * The lock output created by transaction `txHash`, or undefined (not yet
   * indexed, or no genuine lock). Providers list a transaction's outputs
   * whether or not they were spent since: use `listLocks` for live locks.
   */
  findLockByTx = async (txHash: string): Promise<UTxO | undefined> => {
    const utxos = await this.provider.fetchUTxOs(txHash);
    return utxos.find((u) => this.isLock(u));
  };

  /** Every live lock at the lock address, optionally only one owner's. */
  listLocks = async (ownerPkh?: string): Promise<UTxO[]> => {
    const utxos = await this.provider.fetchAddressUTxOs(this.scripts.lockAddress);
    return utxos.filter(
      (u) => this.isLock(u) && (ownerPkh === undefined || decodeLockDatum(u).owner === ownerPkh),
    );
  };
}
