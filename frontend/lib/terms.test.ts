import { parseTerms, termsCommitment } from "@kiln/shared";
import { describe, expect, it } from "vitest";

import { buildTerms, MOCK_FAILURE_NONCE } from "./terms";

const OWNER =
  "addr_test1qqqsyqcyq5rqwzqfpg9scrgwpugpzysnzs23v9ccrydpk8r9venks6t2ddkx6mn0wpchyum5w4m8w7re0fahclt707qqu4hp7l";

describe("buildTerms", () => {
  it("builds valid terms in base units with a 10-minute quote", () => {
    const terms = buildTerms({
      marketId: "aave-v3-sepolia-usdc",
      amountUsdc: "25",
      collateralAda: 250,
      receiveChain: "ethereum-sepolia",
      receiveAddress: " 0x8ba1f109551bD432803012645Ac136ddd64DBA72 ",
      ownerAddress: OWNER,
      now: 1_765_400_000_000,
    });
    expect(parseTerms(terms)).toEqual(terms);
    expect(terms).toMatchObject({
      borrowAmount: "25000000",
      collateralLovelace: "250000000",
      receiveAsset: "USDC",
      receiveAddress: "0x8ba1f109551bD432803012645Ac136ddd64DBA72",
      expiresAt: 1_765_400_600_000,
    });
    expect(terms.nonce).toMatch(/^[0-9a-f]{32}$/);
    expect(termsCommitment(terms)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("uses a given nonce, such as the mock Solver's failure nonce", () => {
    const terms = buildTerms({
      marketId: "aave-v3-sepolia-usdc",
      amountUsdc: "25",
      collateralAda: 250,
      receiveChain: "cardano-preprod",
      receiveAddress: OWNER,
      ownerAddress: OWNER,
      nonce: MOCK_FAILURE_NONCE,
    });
    expect(terms.nonce).toBe("fa".repeat(16));
    expect(parseTerms(terms)).toEqual(terms);
  });
});
