// Decimal amounts <-> integer base-unit strings, without floating point.
// USDC and ADA both have 6 decimals (1 ADA = 1,000,000 lovelace).

const DECIMAL = /^(0|[1-9][0-9]*)(\.[0-9]+)?$/;

/** "25.5" -> "25500000" (6 decimals). Throws on more decimals than allowed. */
export function toBaseUnits(amount: string, decimals = 6): string {
  const trimmed = amount.trim();
  if (!DECIMAL.test(trimmed)) throw new Error(`Not a non-negative decimal: "${amount}"`);
  const [whole, digits = ""] = trimmed.split(".") as [string, string?];
  if (digits.length > decimals) {
    throw new Error(`"${amount}" has more than ${decimals} decimal places`);
  }
  const base = BigInt(whole) * 10n ** BigInt(decimals) + BigInt(digits.padEnd(decimals, "0") || "0");
  return base.toString();
}

/** "25500000" -> "25.5" (6 decimals). Trailing zeros are dropped. */
export function fromBaseUnits(base: string | bigint, decimals = 6): string {
  const value = typeof base === "bigint" ? base : BigInt(base);
  if (value < 0n) throw new Error("Negative amounts are not supported");
  const scale = 10n ** BigInt(decimals);
  const whole = value / scale;
  const fraction = (value % scale).toString().padStart(decimals, "0").replace(/0+$/, "");
  return fraction.length > 0 ? `${whole}.${fraction}` : whole.toString();
}
