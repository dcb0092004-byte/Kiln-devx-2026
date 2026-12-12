# Kiln lock validator

The on-chain half of Kiln. A user locks tADA as collateral on Cardano preprod. A Solver sees the lock, borrows USDC on Aave V3 Sepolia and delivers it to the user (USDCx on preprod through Circle xReserve, or USDC on Sepolia). This validator holds the collateral and issues a receipt token that proves a lock went through its checks.

Source: [`on-chain/validators/kiln.ak`](../on-chain/validators/kiln.ak). Off-chain builder: `KilnContract` in `off-chain/` (task D4).

## Actors

| Actor | Key | Role |
| --- | --- | --- |
| User (owner) | `owner` in the datum | Locks collateral, pays the origination fee, can refund after `refund_after` |
| Solver | `solver_pkh` (validator parameter) | Receives the fee, borrows and delivers off-chain; co-signs Close (P1), liquidates (P2) |
| Settings admin | Owner of the contracts-library Settings instance | Pauses and unpauses the protocol |

## Assets

- **Collateral**: lovelace at the lock script address.
- **Receipt token**: minted by this validator's mint handler. Policy id = the script hash of `kiln` (one validator with mint and spend handlers compiles to one script). Asset name = `terms_commitment` (32 bytes). Exactly one exists per lock and it lives in the lock UTxO.
- **Settings NFT**: from the contracts-library Settings instance; its UTxO is read as a reference input to get `pause_protocol`.

The Solver only acts on lock UTxOs that carry a receipt token. Anyone can send a UTxO with a forged datum to the script address without running the mint checks; the receipt is what tells a real lock from a forged one.

## Parameters

```aiken
validator kiln(
  settings_policy: PolicyId,          // Settings instance NFT policy
  settings_token_name: AssetName,     // Settings instance NFT name
  min_fee: Int,                       // minimum origination fee, lovelace
  min_refund_delay: Int,              // ms; 3_600_000 (1 hour) on preprod
  solver_pkh: VerificationKeyHash,    // the Solver's payment key hash
)
```

`min_refund_delay` is a parameter rather than a constant so a local devnet deployment can use a short delay (30 seconds) and test Refund end to end; preprod uses 1 hour. Each value gives a different script, so a deployment cannot change it later.

## Datum

Inline, on the lock output. Field order is fixed: off-chain encodes it as `Constr 0 [owner, collateral, borrow_amount, fee, terms_commitment, refund_after]`.

```aiken
pub type LockDatum {
  owner: VerificationKeyHash,   // 28 bytes
  collateral: Int,              // lovelace locked
  borrow_amount: Int,           // USDC base units (6 decimals)
  fee: Int,                     // origination fee paid to the Solver, lovelace
  terms_commitment: ByteArray,  // 32 bytes, @kiln/shared termsCommitment(terms)
  refund_after: Int,            // POSIX ms; Refund is allowed from this time on
}
```

## Redeemers

- Mint: `MintReceipt` (constructor 0) | `BurnReceipt` (constructor 1)
- Spend: `Refund` (0) | `Close` (1) | `Liquidate` (2) | `TopUp` (3)

## Transactions

### Lock (mint `MintReceipt`)

Inputs: the user's UTxOs. Reference input: the Settings UTxO. Outputs: the lock output, the fee output to the Solver, change.

The mint handler checks all of the following:

1. This policy mints exactly one token, quantity 1, and its name is 32 bytes long.
2. Exactly one output sits at the script address (payment credential = this script; any stake credential).
3. That output holds only lovelace plus this one receipt token, and an inline datum that decodes as `LockDatum`.
4. `datum.terms_commitment` equals the minted token name.
5. `datum.collateral > 0`, `datum.borrow_amount > 0`, and the output holds at least `datum.collateral` lovelace.
6. `datum.owner` is among the transaction's required signers.
7. `datum.fee >= min_fee`, and the outputs paid to `solver_pkh` (payment credential) add up to at least `datum.fee` lovelace. Off-chain pays the fee to the enterprise address of `solver_pkh` (`KilnScripts.feeAddress`, `feeAddress` in the deployment file). A Solver wallet on a base address with the same key does not list those UTxOs, so the Solver reads its fees from that address.
8. The validity range has a finite upper bound `U`, and `U + min_refund_delay <= datum.refund_after <= U + 7 days`.
9. The Settings reference input is present and `pause_protocol` is `False`.

### Optional strategy selection before signing

The borrower enters one amount and selects a delivery network, term preference and risk preference. The user explicitly requests a plan. The term guides planning only. The DeepSeek request contains no wallet, address or signing data. The model recommends a profile and proposes collateral buffers within the application risk policy (liquidity 0%, balanced 4–8%, conservative 12–18%). Its response cannot overwrite the entered amount or chain. The browser independently computes and displays the collateral, reserve, origination fee and total. A plan requires explicit selection. Standard borrowing is an explicit alternative without a reserve.

For a debt of B micro-USDC and a price of P micro-USD per ADA, the application rounds the 25% LTV minimum up to M = ceil(4B/P) whole tADA. It locks C = ceil(M × (100 + buffer)/100) whole tADA. Each stress case uses S = floor(3B/(2C)) micro-USD per ADA, corresponding to HF at most 0.975. The fixed reserve in lovelace is ceil(B × 110000000/(65S)) − C × 1000000. At S this is sufficient for HF 1.10. A further price fall can exhaust protection. The live trigger remains HF below 1.00.

Options must be distinct and the reserve must meet the planning floor of 1.2 tADA. The connected wallet funds both outputs and the fee. Its available balance must exceed that total. The MAX estimate excludes network fees and depends on the selected UTxOs at build time. The demo simulates funding without inventing balances. A changed owner, wallet balance, price, fee or delivery chain invalidates the selection. The builder checks ledger minimums. A live Solver preflight checks the signed terms candidate and current delivery capacity before the browser builds the transaction.

### One-shot automatic TopUp (testnet experiment)

The browser uses the owner's CIP-30 wallet as payer. One signature creates the lock, origination fee, independent per-position reserve and wallet change. The reserve is held by the reserve script. No pre-funded Smart Wallet or wallet NFT is required. The optional Smart Wallet input remains available to library clients. The watcher discovers unspent grants and checks matching locks and confirmed delivery from the configured Solver across owners. See the [browser flow](../docs/auto-top-up.md#browser-flow).

The owner opts in at Lock by allocating a separate ADA-only output at
`reserve(kiln_policy, solver_pkh)` with inline datum
`Constr 0 [owner, terms_commitment, amount_lovelace, expires_at_ms]`.
The signed amount is both the fixed increment and the maximum. Unallocated funds stay under owner control. The owner may spend the
reserve with Cancel (1) at any time, even while paused or after Refund.

Execute (0, [price in micro-USD per ADA]) requires the Solver's signature and
a finite upper bound at or before expiry. The Solver supplies the simulated
price and pays fees separately. The script checks a positive price and
`collateral × price × 65 < borrow_amount × 100 × 1_000_000` (HF below 1).
The Solver is trusted for price truth and waiting for delivery. This is not
a price oracle. For the demo, 32.051283 tADA takes a 250 tADA / 25 USDC
position from 0.975 to just above 1.10 at $0.15.

In the opt-in local Preprod demonstration, the watcher reports the matching grant to the Solver. The operator can request the selected order's stress price. The watcher calculates the stress price from the original debt and collateral, with the same micro-USD rounding as the strategy preview. This does not change the transaction, global quote, or authorization. The price override stops on confirmation or timeout.

The only script inputs are this reserve and the genuine lock created by the
**same transaction**, matching owner and commitment. This binds the grant
even if another Lock reuses the same terms. Both inputs are consumed once.
The full reserve must increase the lock's lovelace. No second grant can
count the same increase. A prior spend of the original lock invalidates the
grant and leaves Cancel available.

Kiln TopUp requires the Solver signature, unpaused Settings, a finite upper
bound no later than refund_after, one Kiln input and one continuation with
the identical full address, unchanged receipt and no mint or burn. Both
actual lovelace and datum collateral increase by the same positive amount.
All other datum fields remain unchanged. The Solver can also add its own
funds. Track continuations by spent output reference, never token name alone.
The updated script has a new policy and address. Existing deployments and
locks retain their old scripts.

### Refund (spend `Refund`, mint `BurnReceipt`)

1. The spent UTxO has a `LockDatum`.
2. `datum.owner` signs.
3. The validity range has a finite lower bound `L >= datum.refund_after`.
4. The transaction burns exactly one receipt named `datum.terms_commitment` (quantity -1).

Refund does not read Settings: pausing never traps collateral.

The mint handler under `BurnReceipt` only checks that every quantity of this policy in the transaction is negative. Receipts only exist inside lock UTxOs, so burning one always goes through the spend checks above.

### Close (P1, task D7) and Liquidate (P2, task D7)

Not implemented yet: both fail. Planned: Close needs the owner and the Solver to sign, returns the collateral to the owner and burns the receipt. Liquidate takes a signed price (oracle key as a new parameter), is allowed when `collateral x price x 0.65 < borrow_amount`, and is blocked while paused.

## Invariants

- One receipt per lock: a lock transaction mints exactly one token and creates exactly one script output.
- A receipt never leaves the script address except by being burned (Refund; later Close and Liquidate).
- The collateral can always be refunded by its owner after `refund_after`, paused or not.
- New locks are impossible while the protocol is paused.

## Known limitation: Refund after delivery

As specified in the dev plan, Refund only checks the owner's signature and the time. Nothing on chain records that the Solver already delivered the loan, so a user who received the USDC could still refund the collateral after `refund_after`. In the testnet demo the Solver bears this risk.

The proposed fix: a Solver-signed `Activate` spend action that re-locks the same value with an "active" marker once the Solver has borrowed, after which Refund is no longer allowed and only Close or Liquidate can release the collateral. It needs a new datum field (or a new datum variant), a change to `KilnContract`, and one extra Cardano transaction in the Solver's pipeline (M5), so it needs the team's agreement before it is built.
