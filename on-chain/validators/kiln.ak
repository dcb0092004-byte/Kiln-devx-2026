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
  TopUp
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
      TopUp -> {
        let settings = protocol_settings.read(
          tx,
          settings_policy,
          settings_token_name,
        )
        expect Finite(upper) = tx.validity_range.upper_bound.bound_type
        let policy = own_script_hash(tx, own_ref)
        let (before, after) = lock_pair(tx, policy)
        let increase = assets.lovelace_of(after.value) - assets.lovelace_of(
          before.output.value,
        )
        let next = LockDatum { ..lock, collateral: lock.collateral + increase }
        and {
          !settings.pause_protocol,
          list.has(tx.extra_signatories, solver_pkh),
          upper <= lock.refund_after,
          assets.is_zero(tx.mint),
          increase > 0,
          assets.flatten(assets.without_lovelace(before.output.value)) == [
            (policy, lock.terms_commitment, 1),
          ],
          after.address == before.output.address,
          after.reference_script == None,
          assets.without_lovelace(after.value) == assets.without_lovelace(
            before.output.value,
          ),
          after.datum == InlineDatum(next),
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

fn lock_pair(tx: Transaction, policy: PolicyId) -> (Input, Output) {
  expect [before] = list.filter(
    tx.inputs,
    fn(i) { i.output.address.payment_credential == Script(policy) },
  )
  expect [after] = list.filter(
    tx.outputs,
    fn(o) { o.address.payment_credential == Script(policy) },
  )
  (before, after)
}

pub type ReserveDatum {
  owner: VerificationKeyHash,
  terms_commitment: ByteArray,
  amount: Int,
  expires_at: Int,
}

pub type ReserveAction {
  Execute { price: Int }
  Cancel
}

// Separate script so the grant can depend on a specific Kiln deployment.
// A genuine receipt plus zero mint forces Kiln to run TopUp on this input.
validator reserve(kiln_policy: PolicyId, solver_pkh: VerificationKeyHash) {
  spend(
    datum: Option<ReserveDatum>,
    action: ReserveAction,
    own_ref: OutputReference,
    tx: Transaction,
  ) {
    expect Some(grant) = datum
    when action is {
      Cancel -> list.has(tx.extra_signatories, grant.owner)
      Execute { price } -> {
        expect Finite(upper) = tx.validity_range.upper_bound.bound_type
        expect Some(funds) = transaction.find_input(tx.inputs, own_ref)
        let (before, after) = lock_pair(tx, kiln_policy)
        expect InlineDatum(raw) = before.output.datum
        expect lock: LockDatum = raw
        and {
          list.has(tx.extra_signatories, solver_pkh),
          upper <= grant.expires_at,
          grant.amount > 0,
          funds.output.value == from_lovelace(grant.amount),
          before.output_reference.transaction_id == own_ref.transaction_id,
          before.output_reference != own_ref,
          // Avoid double satisfaction even across differently parameterised grants.
          list.all(
            tx.inputs,
            fn(i) {
              when i.output.address.payment_credential is {
                VerificationKey(_) -> True
                Script(_) ->
                  i.output_reference == own_ref || i.output_reference == before.output_reference
              }
            },
          ),
          assets.is_zero(tx.mint),
          assets.quantity_of(
            before.output.value,
            kiln_policy,
            grant.terms_commitment,
          ) == 1,
          lock.owner == grant.owner,
          lock.terms_commitment == grant.terms_commitment,
          price > 0,
          lock.collateral * price * 65 < lock.borrow_amount * 100_000_000,
          assets.lovelace_of(after.value) == assets.lovelace_of(
            before.output.value,
          ) + grant.amount,
        }
      }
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

const increment = 32_051_283

fn grant() -> ReserveDatum {
  ReserveDatum {
    owner: test_owner,
    terms_commitment: test_commitment,
    amount: increment,
    expires_at: test_now,
  }
}

fn top_up_tx() -> Transaction {
  let datum = good_datum()
  let next = LockDatum { ..datum, collateral: datum.collateral + increment }
  let reserve_output = Output {
    address: address.from_script(test_stranger),
    value: from_lovelace(increment),
    datum: InlineDatum(grant()),
    reference_script: None,
  }
  Transaction {
    ..placeholder,
    inputs: [
      Input {
        output_reference: mock_output_reference(0),
        output: lock_output(
          datum,
          receipt_value(datum.collateral, test_commitment),
        ),
      },
      Input {
        output_reference: mock_output_reference(1),
        output: reserve_output,
      },
    ],
    outputs: [
      lock_output(next, receipt_value(next.collateral, test_commitment)),
    ],
    extra_signatories: [test_solver],
    validity_range: interval.before(test_now),
  }
    |> with_settings(False)
}

fn execute(tx: Transaction) -> Bool {
  reserve.spend(
    test_kiln_policy,
    test_solver,
    Some(grant()),
    Execute { price: 150_000 },
    mock_output_reference(1),
    tx,
  )
}

test solver_alone_can_top_up() {
  let tx = top_up_tx()
  execute(tx) && run_spend(good_datum(), TopUp, tx)
}

test cannot_use_another_lock_or_replay_against_continuation() fail {
  let tx = top_up_tx()
  expect [lock, funds] = tx.inputs
  let other = OutputReference {
    ..lock.output_reference,
    transaction_id: test_commitment,
  }
  execute(
    Transaction {
      ..tx,
      inputs: [Input { ..lock, output_reference: other }, funds],
    },
  )
}

test cannot_count_two_reserves_against_one_increase() fail {
  let tx = top_up_tx()
  expect [lock, funds] = tx.inputs
  execute(
    Transaction {
      ..tx,
      inputs: [
        lock,
        funds,
        Input { ..funds, output_reference: mock_output_reference(2) },
      ],
    },
  )
}

test expired_grant_fails() fail {
  execute(
    Transaction { ..top_up_tx(), validity_range: interval.before(test_now + 1) },
  )
}

test healthy_position_fails() fail {
  reserve.spend(
    test_kiln_policy,
    test_solver,
    Some(grant()),
    Execute { price: 400_000 },
    mock_output_reference(1),
    top_up_tx(),
  )
}

test wrong_executor_fails() fail {
  execute(Transaction { ..top_up_tx(), extra_signatories: [test_stranger] })
}

test grant_amount_is_exact() fail {
  let tx = top_up_tx()
  expect [out] = tx.outputs
  execute(
    Transaction {
      ..tx,
      outputs: [
        Output { ..out, value: receipt_value(282_051_284, test_commitment) },
      ],
    },
  )
}

test reserve_cannot_pay_fees() fail {
  let tx = top_up_tx()
  expect [out] = tx.outputs
  execute(
    Transaction {
      ..tx,
      outputs: [
        Output { ..out, value: receipt_value(282_051_282, test_commitment) },
      ],
    },
  )
}

test cannot_rewrite_terms() fail {
  let tx = top_up_tx()
  expect [out] = tx.outputs
  let fake = LockDatum {
    ..good_datum(),
    collateral: 282_051_283,
    owner: test_stranger,
  }
  run_spend(
    good_datum(),
    TopUp,
    Transaction { ..tx, outputs: [Output { ..out, datum: InlineDatum(fake) }] },
  )
}

test cannot_remove_receipt() fail {
  let tx = top_up_tx()
  expect [out] = tx.outputs
  run_spend(
    good_datum(),
    TopUp,
    Transaction {
      ..tx,
      outputs: [Output { ..out, value: from_lovelace(282_051_283) }],
    },
  )
}

test cannot_reuse_continuation() fail {
  let tx = top_up_tx()
  expect [lock, funds] = tx.inputs
  run_spend(
    good_datum(),
    TopUp,
    Transaction {
      ..tx,
      inputs: [
        lock,
        funds,
        Input { ..lock, output_reference: mock_output_reference(2) },
      ],
    },
  )
}

test paused_top_up_fails() fail {
  run_spend(good_datum(), TopUp, with_settings(top_up_tx(), True))
}

test cannot_top_up_during_refund_window() fail {
  run_spend(
    good_datum(),
    TopUp,
    Transaction {
      ..top_up_tx(),
      validity_range: interval.before(good_datum().refund_after + 1),
    },
  )
}

test owner_can_cancel_while_paused() {
  let tx = Transaction { ..top_up_tx(), extra_signatories: [test_owner] }
  reserve.spend(
    test_kiln_policy,
    test_solver,
    Some(grant()),
    Cancel,
    mock_output_reference(1),
    with_settings(tx, True),
  )
}

test solver_cannot_cancel() fail {
  reserve.spend(
    test_kiln_policy,
    test_solver,
    Some(grant()),
    Cancel,
    mock_output_reference(1),
    top_up_tx(),
  )
}
