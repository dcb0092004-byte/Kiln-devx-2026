// Public build-time settings (NEXT_PUBLIC_* are inlined into the browser bundle).

/** 1: the lock is simulated (2 s, random hash) and a demo wallet is offered. */
export const USE_TX_STUB = process.env.NEXT_PUBLIC_USE_TX_STUB === "1";

/**
 * A Blockfrost-compatible preprod endpoint for the browser, e.g. a Demeter URL
 * with a key made for this frontend only (it is public once deployed).
 */
export const CARDANO_PROVIDER_URL = process.env.NEXT_PUBLIC_CARDANO_PROVIDER_URL ?? "";

/** The demo wallet's address: the shared test vectors' owner (no key exists for it here). */
export const DEMO_ADDRESS =
  "addr_test1qqqsyqcyq5rqwzqfpg9scrgwpugpzysnzs23v9ccrydpk8r9venks6t2ddkx6mn0wpchyum5w4m8w7re0fahclt707qqu4hp7l";
