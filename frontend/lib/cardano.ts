import { bech32 } from "@scure/base";

// Small Cardano helpers for the browser, without pulling MeshJS into every
// page: CIP-30 wallets return addresses as hex and balances as CBOR.

/** Hex address bytes -> bech32 (addr_test... on testnets, addr... on mainnet). */
export function addressToBech32(hex: string): string {
  if (!/^[0-9a-fA-F]+$/.test(hex) || hex.length < 58) return hex; // already bech32, or not an address
  const bytes = Uint8Array.from(hex.match(/../g)!.map((b) => parseInt(b, 16)));
  const prefix = (bytes[0]! & 0x0f) === 1 ? "addr" : "addr_test";
  return bech32.encode(prefix, bech32.toWords(bytes), 1000);
}

/** The lovelace in a CIP-30 getBalance() value: an unsigned int, or [int, multiasset]. */
export function lovelaceFromCborValue(hex: string): bigint {
  const bytes = Uint8Array.from((hex.match(/../g) ?? []).map((b) => parseInt(b, 16)));
  let at = 0;
  const head = () => {
    const b = bytes[at++];
    if (b === undefined) throw new Error("Truncated CBOR value");
    return { major: b >> 5, info: b & 0x1f };
  };
  const uint = (info: number): bigint => {
    if (info < 24) return BigInt(info);
    const len = { 24: 1, 25: 2, 26: 4, 27: 8 }[info];
    if (len === undefined) throw new Error("Unsupported CBOR length");
    let v = 0n;
    for (let i = 0; i < len; i++) v = (v << 8n) | BigInt(bytes[at++] ?? 0);
    return v;
  };
  let { major, info } = head();
  if (major === 4) ({ major, info } = head()); // [coin, multiasset]
  if (major !== 0) throw new Error("Not a CBOR value with a coin");
  return uint(info);
}

export function shortAddress(address: string, keep = 8): string {
  return address.length <= keep * 2 + 3 ? address : `${address.slice(0, keep + 2)}…${address.slice(-keep)}`;
}
