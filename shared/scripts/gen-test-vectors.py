#!/usr/bin/env python3
"""Generate shared/test-vectors.json for the terms commitment.

Deliberately independent of the TypeScript code: the canonical JSON comes from
Python's json module and the hash from hashlib's BLAKE2b, so the vitest suite
cross-checks @noble/hashes against a second implementation.

Run it (just -f shared/Justfile vectors) only after the team agrees to change
the commitment algorithm or the Terms shape. Standard library only.
"""

import hashlib
import json
from pathlib import Path

# --- Minimal bech32 (BIP-173) encoder, for valid preprod test addresses -------

CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l"


def _polymod(values):
    gen = [0x3B6A57B2, 0x26508E6D, 0x1EA119FA, 0x3D4233DD, 0x2A1462B3]
    chk = 1
    for v in values:
        top = chk >> 25
        chk = (chk & 0x1FFFFFF) << 5 ^ v
        for i in range(5):
            chk ^= gen[i] if ((top >> i) & 1) else 0
    return chk


def _hrp_expand(hrp):
    return [ord(c) >> 5 for c in hrp] + [0] + [ord(c) & 31 for c in hrp]


def _to_5bit(data):
    acc, bits, out = 0, 0, []
    for byte in data:
        acc = (acc << 8) | byte
        bits += 8
        while bits >= 5:
            bits -= 5
            out.append((acc >> bits) & 31)
    if bits:
        out.append((acc << (5 - bits)) & 31)
    return out


def bech32_encode(hrp, data):
    words = _to_5bit(data)
    poly = _polymod(_hrp_expand(hrp) + words + [0] * 6) ^ 1
    checksum = [(poly >> 5 * (5 - i)) & 31 for i in range(6)]
    return hrp + "1" + "".join(CHARSET[w] for w in words + checksum)


def base_address(payment_key_hash, stake_key_hash):
    # Header 0x00: key payment credential, key stake credential, testnet.
    return bech32_encode("addr_test", bytes([0x00]) + payment_key_hash + stake_key_hash)


def enterprise_address(payment_key_hash):
    # Header 0x60: key payment credential, no stake credential, testnet.
    return bech32_encode("addr_test", bytes([0x60]) + payment_key_hash)


# --- Fixtures -----------------------------------------------------------------

PKH_A = bytes(range(1, 29))  # 0x0102...1c
SKH_A = bytes(range(101, 129))
PKH_B = bytes([0xAB] * 28)

OWNER_BASE = base_address(PKH_A, SKH_A)
OWNER_ENTERPRISE = enterprise_address(PKH_B)

FIXTURES = [
    {
        "description": "25 USDC delivered as USDCx to the owner's own preprod base address",
        "terms": {
            "version": 1,
            "marketId": "aave-v3-sepolia-usdc",
            "borrowAsset": "USDC",
            "borrowAmount": "25000000",
            "collateralLovelace": "250000000",
            "receiveChain": "cardano-preprod",
            "receiveAddress": OWNER_BASE,
            "receiveAsset": "USDCx",
            "ownerAddress": OWNER_BASE,
            "expiresAt": 1765400000000,
            "nonce": "00112233445566778899aabbccddeeff",
        },
    },
    {
        "description": "100 USDC delivered as USDC to a Sepolia address",
        "terms": {
            "version": 1,
            "marketId": "aave-v3-sepolia-usdc",
            "borrowAsset": "USDC",
            "borrowAmount": "100000000",
            "collateralLovelace": "1000000000",
            "receiveChain": "ethereum-sepolia",
            "receiveAddress": "0x8ba1f109551bD432803012645Ac136ddd64DBA72",
            "receiveAsset": "USDC",
            "ownerAddress": OWNER_BASE,
            "expiresAt": 1765400600000,
            "nonce": "ffeeddccbbaa99887766554433221100",
        },
    },
    {
        "description": "Large amounts (100,000 USDC) from an enterprise address",
        "terms": {
            "version": 1,
            "marketId": "aave-v3-sepolia-usdc",
            "borrowAsset": "USDC",
            "borrowAmount": "100000000000",
            "collateralLovelace": "1000000000000",
            "receiveChain": "cardano-preprod",
            "receiveAddress": OWNER_ENTERPRISE,
            "receiveAsset": "USDCx",
            "ownerAddress": OWNER_ENTERPRISE,
            "expiresAt": 1893456000000,
            "nonce": "0f1e2d3c4b5a69788796a5b4c3d2e1f0",
        },
    },
]


def main():
    vectors = []
    for fixture in FIXTURES:
        canonical = json.dumps(
            fixture["terms"], sort_keys=True, separators=(",", ":"), ensure_ascii=False
        )
        digest = hashlib.blake2b(canonical.encode("utf-8"), digest_size=32).hexdigest()
        vectors.append({**fixture, "canonicalJson": canonical, "commitment": digest})

    out = Path(__file__).resolve().parent.parent / "test-vectors.json"
    out.write_text(json.dumps({"algorithm": "blake2b-256(canonical JSON, sorted keys)", "vectors": vectors}, indent=2) + "\n")
    print(f"Wrote {len(vectors)} vectors to {out}")


if __name__ == "__main__":
    main()
