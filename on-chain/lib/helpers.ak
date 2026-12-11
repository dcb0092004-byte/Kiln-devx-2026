use cardano/address
use cardano/assets.{add, from_lovelace, zero}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction,
}
use contracts_library/settings/types.{SettingsDatum}
use protocol_settings.{ProtocolSettings}

pub const test_token_name = "hello world"

pub const test_policy_id =
  #"00000000000000000000000000000000000000000000000000000000"

pub const test_settings_policy =
  #"11111111111111111111111111111111111111111111111111111111"

pub const test_settings_token_name = "settings"

pub fn mock_output_reference(index: Int) -> OutputReference {
  OutputReference {
    transaction_id: #"0000000000000000000000000000000000000000000000000000000000000000",
    output_index: index,
  }
}

pub fn mock_input(output_reference: OutputReference) -> Input {
  Input {
    output_reference,
    output: Output {
      // A minimal payment address backed by a dummy verification-key hash.
      address: address.from_verification_key(
        #"00000000000000000000000000000000000000000000000000000000",
      ),
      value: zero,
      datum: NoDatum,
      reference_script: None,
    },
  }
}

/// The Settings UTxO as a reference input: the settings NFT plus ADA, with
/// `pause_protocol` as the current value.
pub fn mock_settings_input(pause_protocol: Bool) -> Input {
  let current: Data = ProtocolSettings { pause_protocol }
  Input {
    output_reference: mock_output_reference(9),
    output: Output {
      address: address.from_script(test_settings_policy),
      value: from_lovelace(2_000_000)
        |> add(test_settings_policy, test_settings_token_name, 1),
      datum: InlineDatum(
        SettingsDatum { current, next: None, next_apply: None },
      ),
      reference_script: None,
    },
  }
}

/// A transaction carrying the Settings UTxO as a reference input.
pub fn with_settings(tx: Transaction, pause_protocol: Bool) -> Transaction {
  Transaction { ..tx, reference_inputs: [mock_settings_input(pause_protocol)] }
}

// ------------------------------ KILN MOCKS ------------------------------------

/// Stands in for the kiln script hash (= the receipt policy id) in tests.
pub const test_kiln_policy =
  #"22222222222222222222222222222222222222222222222222222222"

pub const test_owner =
  #"0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c"

pub const test_solver =
  #"abababababababababababababababababababababababababababab"

pub const test_stranger =
  #"cdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd"

/// A 32-byte terms commitment (the first shared/test-vectors.json vector).
pub const test_commitment =
  #"c60552b50d993df77093b0c8c3137c9fad73267d7daa8d4f54cad42d3fc5e241"

/// 1.5 ADA, roughly the $0.60 minimum fee at $0.40 per ADA.
pub const test_min_fee = 1_500_000

/// The min_refund_delay parameter in tests: 1 hour, as on preprod.
pub const test_min_refund_delay = 3_600_000

/// The lock transaction's validity upper bound (POSIX ms).
pub const test_now = 1_765_400_000_000

pub const one_hour = 3_600_000

pub const one_day = 86_400_000
