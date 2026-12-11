import { describe, expect, it } from "vitest";

import { amountError, receiveAddressError } from "./validate";

const ADDR =
  "addr_test1qqqsyqcyq5rqwzqfpg9scrgwpugpzysnzs23v9ccrydpk8r9venks6t2ddkx6mn0wpchyum5w4m8w7re0fahclt707qqu4hp7l";

describe("validate", () => {
  it("checks the borrow amount", () => {
    expect(amountError("100", 100)).toBeNull();
    expect(amountError("25.5", 100)).toBeNull();
    expect(amountError("", 100)).toBe("intent.err.empty");
    expect(amountError("0", 100)).toBe("intent.err.number");
    expect(amountError("-1", 100)).toBe("intent.err.number");
    expect(amountError("1.1234567", 100)).toBe("intent.err.number");
    expect(amountError("abc", 100)).toBe("intent.err.number");
    expect(amountError("100.01", 100)).toBe("intent.err.max");
  });

  it("checks receive addresses per chain", () => {
    expect(receiveAddressError("cardano-preprod", ADDR, false)).toBeNull();
    expect(receiveAddressError("cardano-preprod", "0x8ba1f109551bD432803012645Ac136ddd64DBA72", false)).toBe(
      "review.err.cardano",
    );
    expect(receiveAddressError("ethereum-sepolia", "0x8ba1f109551bD432803012645Ac136ddd64DBA72", false)).toBeNull();
    expect(receiveAddressError("ethereum-sepolia", ADDR, false)).toBe("review.err.sepolia");
  });

  it("accepts the mock's fail addresses only when the lock is simulated", () => {
    expect(receiveAddressError("cardano-preprod", "addr_test1qfail", true)).toBeNull();
    expect(receiveAddressError("cardano-preprod", "addr_test1qfail", false)).toBe("review.err.cardano");
    expect(receiveAddressError("ethereum-sepolia", "0xfail", true)).toBeNull();
  });
});
