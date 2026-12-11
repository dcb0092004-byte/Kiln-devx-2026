use aiken/collection/dict
use aiken/collection/list
use aiken/crypto.{VerificationKeyHash}
use aiken/interval.{Finite}
use aiken/primitive/bytearray
use cardano/address.{Script, VerificationKey}
use cardano/assets.{AssetName, Assets, PolicyId, add, from_asset, from_lovelace}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction, placeholder,
}
use helpers.{
  mock_output_reference, one_day, test_commitment, test_kiln_policy,
  test_min_fee, test_min_refund_delay, test_now, test_owner,
  test_settings_policy, test_settings_token_name, test_solver, test_stranger,
  with_settings,
}
use protocol_settings

// Kiln: a user locks tADA as collateral; a Solver borrows USDC on Aave Sepolia
// and delivers it. This validator holds the collateral (spend) and mints the
// receipt token that proves a lock passed its checks (mint). Both handlers live
// in one validator, so the receipt's policy id is this script's hash.
//
// The specification is spec/kiln.md: read it, and update it in the same change.

// ------------------------------- TYPES ----------------------------------------

/// The inline datum of a lock output. Field order is part of the off-chain
/// contract: Constr 0 [owner, collateral, borrow_amount, fee, terms_commitment,
/// refund_after].
pub type LockDatum {
  /// The user's payment key hash (28 bytes).
  owner: VerificationKeyHash,
  /// Lovelace locked as collateral.
  collateral: Int,
  /// USDC to borrow, base units (6 decimals).
  borrow_amount: Int,
  /// Origination fee paid to the Solver in the lock transaction, lovelace.
  fee: Int,
  /// blake2b-256 of the canonical terms JSON (@kiln/shared termsCommitment);
  /// also the receipt token's asset name.
  terms_commitment: ByteArray,
  /// POSIX ms. From this time on the owner can Refund.
  refund_after: Int,
}

pub type MintAction {
  MintReceipt
  BurnReceipt
}

pub type SpendAction {
  Refund
  Close
  Liquidate
}

/// refund_after is at most this long (7 days) after the lock's validity upper
/// bound, so collateral is never stuck for long. The minimum is the
/// `min_refund_delay` parameter (1 hour on preprod), which gives the Solver
/// time to borrow and deliver before the owner can refund.
pub const max_refund_delay: Int = 604_800_000

// ------------------------------ VALIDATOR -------------------------------------

validator kiln(
  settings_policy: PolicyId,
  settings_token_name: AssetName,
  min_fee: Int,
  min_refund_delay: Int,
  solver_pkh: VerificationKeyHash,
) {
  mint(redeemer: MintAction, policy_id: PolicyId, tx: Transaction) {
    when redeemer is {
      MintReceipt -> {
        let settings = protocol_settings.read(
          tx,
          settings_policy,
          settings_token_name,
        )
        !settings.pause_protocol && validate_lock(
          tx,
          policy_id,
          min_fee,
          min_refund_delay,
          solver_pkh,
        )
      }
      // Receipts only exist inside lock UTxOs, so burning one always runs the
      // spend handler too. Here we only forbid minting under this redeemer.
      BurnReceipt ->
        tx.mint
          |> assets.tokens(policy_id)
          |> dict.foldl(True, fn(_name, quantity, ok) { ok && quantity < 0 })
    }
  }

  spend(
    datum: Option<LockDatum>,
    redeemer: SpendAction,
    own_ref: OutputReference,
    tx: Transaction,
  ) {
    expect Some(lock) = datum
    when redeemer is {
      // Pausing never blocks a refund: Settings is not read here.
      Refund -> {
        let own_policy = own_script_hash(tx, own_ref)
        expect Finite(lower) = tx.validity_range.lower_bound.bound_type
        and {
          list.has(tx.extra_signatories, lock.owner),
          lower >= lock.refund_after,
          assets.quantity_of(tx.mint, own_policy, lock.terms_commitment) == -1,
        }
      }
      Close -> fail @"Close is not implemented yet (task D7)"
      Liquidate -> fail @"Liquidate is not implemented yet (task D7)"
    }
  }

  else(_) {
    fail
  }
}

// ------------------------------- CHECKS ---------------------------------------

/// The MintReceipt checks (spec/kiln.md, "Lock").
fn validate_lock(
  tx: Transaction,
  policy_id: PolicyId,
  min_fee: Int,
  min_refund_delay: Int,
  solver_pkh: VerificationKeyHash,
) -> Bool {
  let Transaction { mint, outputs, extra_signatories, validity_range, .. } = tx

  // Exactly one token of this policy is minted.
  expect [Pair(receipt_name, quantity)] = mint
    |> assets.tokens(policy_id)
    |> dict.to_pairs()

  // Exactly one output at this script's address (any stake credential).
  expect [lock_output] = list.filter(
    outputs,
    fn(output) { output.address.payment_credential == Script(policy_id) },
  )
  expect InlineDatum(raw_datum) = lock_output.datum
  expect lock: LockDatum = raw_datum

  // A lock must have an expiry, so refund_after can be bounded against it.
  expect Finite(upper) = validity_range.upper_bound.bound_type

  let paid_to_solver = list.foldl(
    outputs,
    0,
    fn(output, total) {
      if output.address.payment_credential == VerificationKey(solver_pkh) {
        total + assets.lovelace_of(output.value)
      } else {
        total
      }
    },
  )

  and {
    quantity == 1,
    bytearray.length(receipt_name) == 32,
    // Only lovelace and the receipt at the lock output.
    assets.flatten(assets.without_lovelace(lock_output.value)) == [
      (policy_id, receipt_name, 1),
    ],
    lock.terms_commitment == receipt_name,
    lock.collateral > 0,
    lock.borrow_amount > 0,
    assets.lovelace_of(lock_output.value) >= lock.collateral,
    list.has(extra_signatories, lock.owner),
    lock.fee >= min_fee,
    paid_to_solver >= lock.fee,
    lock.refund_after >= upper + min_refund_delay,
    lock.refund_after <= upper + max_refund_delay,
  }
}

/// The hash of the script guarding the UTxO being spent, which is also the
/// receipt policy id.
fn own_script_hash(tx: Transaction, own_ref: OutputReference) -> ByteArray {
  expect Some(input) = transaction.find_input(tx.inputs, own_ref)
  expect Script(hash) = input.output.address.payment_credential
  hash
}

// -------------------------------- TESTS ---------------------------------------
// ------------------------------------------------------------------------------

fn run_mint(redeemer: MintAction, tx: Transaction) -> Bool {
  kiln.mint(
    test_settings_policy,
    test_settings_token_name,
    test_min_fee,
    test_min_refund_delay,
    test_solver,
    redeemer,
    test_kiln_policy,
    tx,
  )
}

fn run_spend(datum: LockDatum, redeemer: SpendAction, tx: Transaction) -> Bool {
  kiln.spend(
    test_settings_policy,
    test_settings_token_name,
    test_min_fee,
    test_min_refund_delay,
    test_solver,
    Some(datum),
    redeemer,
    mock_output_reference(0),
    tx,
  )
}

fn good_datum() -> LockDatum {
  LockDatum {
    owner: test_owner,
    collateral: 250_000_000,
    borrow_amount: 25_000_000,
    fee: 2_000_000,
    terms_commitment: test_commitment,
    refund_after: test_now + one_day,
  }
}

fn receipt_value(lovelace: Int, name: ByteArray) -> Assets {
  from_lovelace(lovelace) |> add(test_kiln_policy, name, 1)
}

fn lock_output(datum: LockDatum, value: Assets) -> Output {
  Output {
    address: address.from_script(test_kiln_policy),
    value,
    datum: InlineDatum(datum),
    reference_script: None,
  }
}

fn fee_output(lovelace: Int) -> Output {
  Output {
    address: address.from_verification_key(test_solver),
    value: from_lovelace(lovelace),
    datum: NoDatum,
    reference_script: None,
  }
}

/// A valid lock transaction for `datum`, with an unpaused Settings reference.
fn lock_tx(datum: LockDatum) -> Transaction {
  Transaction {
    ..placeholder,
    mint: from_asset(test_kiln_policy, datum.terms_commitment, 1),
    outputs: [
      lock_output(
        datum,
        receipt_value(datum.collateral, datum.terms_commitment),
      ),
      fee_output(datum.fee),
    ],
    extra_signatories: [datum.owner],
    validity_range: interval.before(test_now),
  }
    |> with_settings(False)
}

/// A refund transaction valid from `from` (POSIX ms), signed by `signer`,
/// minting `burn` receipts.
fn refund_tx(
  datum: LockDatum,
  from: Int,
  signer: ByteArray,
  burn: Int,
) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [
      Input {
        output_reference: mock_output_reference(0),
        output: lock_output(
          datum,
          receipt_value(datum.collateral, datum.terms_commitment),
        ),
      },
    ],
    mint: from_asset(test_kiln_policy, datum.terms_commitment, burn),
    extra_signatories: [signer],
    validity_range: interval.after(from),
  }
}

// --- Lock (MintReceipt) ---

test lock_succeeds() {
  run_mint(MintReceipt, lock_tx(good_datum()))
}

test lock_succeeds_with_stake_credential_on_lock_address() {
  let datum = good_datum()
  let tx = lock_tx(datum)
  let staked = Output {
    ..lock_output(
      datum,
      receipt_value(datum.collateral, datum.terms_commitment),
    ),
    address: address.from_script(test_kiln_policy)
      |> address.with_delegation_key(test_owner),
  }
  run_mint(
    MintReceipt,
    Transaction { ..tx, outputs: [staked, fee_output(datum.fee)] },
  )
}

test lock_fails_when_paused() fail {
  let tx = lock_tx(good_datum())
  run_mint(MintReceipt, tx |> with_settings(True))
}

test lock_fails_without_settings_reference() fail {
  let tx = lock_tx(good_datum())
  run_mint(MintReceipt, Transaction { ..tx, reference_inputs: [] })
}

test lock_fails_when_fee_below_minimum() fail {
  run_mint(MintReceipt, lock_tx(LockDatum { ..good_datum(), fee: 1_000_000 }))
}

test lock_fails_without_fee_output() fail {
  let datum = good_datum()
  let tx = lock_tx(datum)
  run_mint(
    MintReceipt,
    Transaction {
      ..tx,
      outputs: [
        lock_output(
          datum,
          receipt_value(datum.collateral, datum.terms_commitment),
        ),
      ],
    },
  )
}

test lock_fails_when_fee_output_too_small() fail {
  let datum = good_datum()
  let tx = lock_tx(datum)
  run_mint(
    MintReceipt,
    Transaction {
      ..tx,
      outputs: [
        lock_output(
          datum,
          receipt_value(datum.collateral, datum.terms_commitment),
        ),
        fee_output(datum.fee - 1),
      ],
    },
  )
}

test lock_fails_when_owner_did_not_sign() fail {
  let tx = lock_tx(good_datum())
  run_mint(
    MintReceipt,
    Transaction { ..tx, extra_signatories: [test_stranger] },
  )
}

test lock_fails_when_commitment_is_not_32_bytes() fail {
  run_mint(
    MintReceipt,
    lock_tx(LockDatum { ..good_datum(), terms_commitment: #"c60552b5" }),
  )
}

test lock_fails_when_datum_commitment_differs_from_token_name() fail {
  let datum = good_datum()
  let tx = lock_tx(datum)
  let other = LockDatum {
    ..datum,
    terms_commitment: #"0000000000000000000000000000000000000000000000000000000000000000",
  }
  run_mint(
    MintReceipt,
    Transaction {
      ..tx,
      outputs: [
        lock_output(
          other,
          receipt_value(datum.collateral, datum.terms_commitment),
        ),
        fee_output(datum.fee),
      ],
    },
  )
}

test lock_fails_when_refund_after_too_early() fail {
  run_mint(
    MintReceipt,
    lock_tx(
      LockDatum {
        ..good_datum(),
        refund_after: test_now + test_min_refund_delay - 1,
      },
    ),
  )
}

test lock_fails_when_refund_after_too_late() fail {
  run_mint(
    MintReceipt,
    lock_tx(
      LockDatum { ..good_datum(), refund_after: test_now + 7 * one_day + 1 },
    ),
  )
}

test lock_fails_without_validity_upper_bound() fail {
  let tx = lock_tx(good_datum())
  run_mint(
    MintReceipt,
    Transaction { ..tx, validity_range: interval.everything },
  )
}

test lock_fails_when_minting_two() fail {
  let datum = good_datum()
  let tx = lock_tx(datum)
  run_mint(
    MintReceipt,
    Transaction {
      ..tx,
      mint: from_asset(test_kiln_policy, datum.terms_commitment, 2),
    },
  )
}

test lock_fails_with_two_lock_outputs() fail {
  let datum = good_datum()
  let tx = lock_tx(datum)
  let out = lock_output(
    datum,
    receipt_value(datum.collateral, datum.terms_commitment),
  )
  run_mint(
    MintReceipt,
    Transaction { ..tx, outputs: [out, out, fee_output(datum.fee)] },
  )
}

test lock_fails_when_collateral_short() fail {
  let datum = good_datum()
  let tx = lock_tx(datum)
  run_mint(
    MintReceipt,
    Transaction {
      ..tx,
      outputs: [
        lock_output(
          datum,
          receipt_value(datum.collateral - 1, datum.terms_commitment),
        ),
        fee_output(datum.fee),
      ],
    },
  )
}

test lock_fails_when_lock_output_carries_other_tokens() fail {
  let datum = good_datum()
  let tx = lock_tx(datum)
  let junk = receipt_value(datum.collateral, datum.terms_commitment)
    |> add(test_settings_policy, "junk", 1)
  run_mint(
    MintReceipt,
    Transaction {
      ..tx,
      outputs: [lock_output(datum, junk), fee_output(datum.fee)],
    },
  )
}

test lock_fails_with_zero_borrow_amount() fail {
  run_mint(MintReceipt, lock_tx(LockDatum { ..good_datum(), borrow_amount: 0 }))
}

test lock_fails_under_burn_redeemer() fail {
  run_mint(BurnReceipt, lock_tx(good_datum()))
}

// --- Refund (spend Refund + mint BurnReceipt) ---

test refund_succeeds_after_refund_after() {
  let datum = good_datum()
  let tx = refund_tx(datum, datum.refund_after, test_owner, -1)
  run_spend(datum, Refund, tx) && run_mint(BurnReceipt, tx)
}

test refund_succeeds_while_paused() {
  let datum = good_datum()
  let tx = refund_tx(datum, datum.refund_after, test_owner, -1)
    |> with_settings(True)
  run_spend(datum, Refund, tx) && run_mint(BurnReceipt, tx)
}

test refund_fails_before_refund_after() fail {
  let datum = good_datum()
  run_spend(
    datum,
    Refund,
    refund_tx(datum, datum.refund_after - 1, test_owner, -1),
  )
}

test refund_fails_without_lower_bound() fail {
  let datum = good_datum()
  let tx = refund_tx(datum, datum.refund_after, test_owner, -1)
  run_spend(
    datum,
    Refund,
    Transaction { ..tx, validity_range: interval.everything },
  )
}

test refund_fails_when_not_signed_by_owner() fail {
  let datum = good_datum()
  run_spend(
    datum,
    Refund,
    refund_tx(datum, datum.refund_after, test_stranger, -1),
  )
}

test refund_fails_without_burning_receipt() fail {
  let datum = good_datum()
  let tx = refund_tx(datum, datum.refund_after, test_owner, -1)
  run_spend(datum, Refund, Transaction { ..tx, mint: assets.zero })
}

test refund_fails_when_burning_two() fail {
  let datum = good_datum()
  run_spend(datum, Refund, refund_tx(datum, datum.refund_after, test_owner, -2))
}

test burn_redeemer_rejects_minting() fail {
  let datum = good_datum()
  run_mint(BurnReceipt, refund_tx(datum, datum.refund_after, test_owner, 1))
}

test close_is_not_implemented_yet() fail {
  let datum = good_datum()
  run_spend(datum, Close, refund_tx(datum, datum.refund_after, test_owner, -1))
}

test liquidate_is_not_implemented_yet() fail {
  let datum = good_datum()
  run_spend(
    datum,
    Liquidate,
    refund_tx(datum, datum.refund_after, test_solver, -1),
  )
}
