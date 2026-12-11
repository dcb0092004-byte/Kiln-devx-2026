import { bech32 } from "@scure/base";
import { Buffer } from "node:buffer";

export function addressCredentials(address) {
  const { prefix, words } = bech32.decode(address, 1000);
  const bytes = Buffer.from(bech32.fromWords(words));
  const type = bytes[0] >> 4;
  const isBase = type >= 0 && type <= 3;
  if (prefix !== "addr_test" || (bytes[0] & 15) !== 0 ||
      (isBase ? bytes.length !== 57 : ![6, 7].includes(type) || bytes.length !== 29)) {
    throw new Error("Expected a Cardano testnet Base or Enterprise address");
  }
  return { type, payment: bytes.subarray(1, 29).toString("hex"), stake: bytes.subarray(29).toString("hex") };
}

export function encodeRecipient(address) {
  const { type, payment, stake } = addressCredentials(address);
  return {
    remoteRecipient: "0x" + ((type & 1) ? "00000002" : "00000001") + payment,
    hookData: stake ? "0x" + "00".repeat(66) + ((type & 2) ? "02" : "01") + stake : "0x",
  };
}

export function testAddress(type, payment, stake = "") {
  const bytes = Buffer.concat([Buffer.from([type << 4]), Buffer.from(payment + stake, "hex")]);
  return bech32.encode("addr_test", bech32.toWords(bytes), 1000);
}

// Independent, read-only business predicate. The reader must supply confirmed
// transaction/UTxO evidence from the selected chain, plus D4's decoded datum.
export function checkLock({ terms, commitment, lock, datum, deployment, blockTimeMs, liveRef }) {
  if (!lock || !liveRef || liveRef.txHash !== lock.input.txHash || liveRef.outputIndex !== lock.input.outputIndex) {
    return "LOCK_UNAVAILABLE";
  }
  if (blockTimeMs > terms.expiresAt) return "QUOTE_EXPIRED";
  const owner = addressCredentials(terms.ownerAddress);
  const receipt = lock.output.amount.filter(({ unit }) => unit === deployment.policyId + commitment);
  const ada = lock.output.amount.find(({ unit }) => unit === "lovelace");
  if (lock.output.address !== deployment.lockAddress || receipt.length !== 1 || receipt[0].quantity !== "1" ||
      !lock.output.plutusData || !datum || (owner.type & 1) || datum.owner !== owner.payment ||
      datum.termsCommitment !== commitment || datum.collateral !== BigInt(terms.collateralLovelace) ||
      datum.borrowAmount !== BigInt(terms.borrowAmount) || !ada || BigInt(ada.quantity) < datum.collateral) {
    return "COMMITMENT_MISMATCH";
  }
  return "LOCK_CONFIRMED";
}

export function allowsBorrow(collateral, amount, priceMicroUsd = 400_000n, maxBorrow = 100_000_000n) {
  return amount > 0n && amount <= maxBorrow && amount * 4n * 1_000_000n <= collateral * priceMicroUsd;
}
