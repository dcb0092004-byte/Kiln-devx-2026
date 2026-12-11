# Wallet Agent demo

This standalone demo goes from a borrow request to locally evaluated Cardano Smart Wallet deposit and spend transactions. It uses a 300 tADA funded balance, a sample recipient, and fixed demo pricing. The preview displays the deposit, collateral, wallet continuation, and network fee evaluated by Mesh. It produces unsigned transactions in memory.

## Run

Use Node.js 22 or later.

```sh
npm ci
npm run dev -- --hostname 127.0.0.1 --port 3016
```

Open http://127.0.0.1:3016, generate the sample 25 USDC plan and preview the transaction. The expected split is 250 tADA of collateral and 50 tADA remaining in the Smart Wallet. The signing wallet covers the origination fee and the calculated network fee. An amount beyond the sample wallet's balance shows a validation error.

`npm test` checks input handling and evaluates the real Smart Wallet Plutus script against the sample inputs. When the model key is absent, the UI identifies the preview parser as its planning source.

The [Preprod experiment](experiments/preprod.md) separately verifies wallet creation, a test ADA deposit, and an authorized withdrawal on the public chain.

The [live payout and protection record](experiments/kiln-e2e.md) follows a real DeepSeek plan through Smart Wallet funding, a Kiln lock, and a Sepolia payout. The protection button simulates a price drop and evaluates the reserve spend for the resulting top-up.

### DeepSeek Harness

Put a Python environment with the pinned SDK on the server. The web process reads `DEEPSEEK_API_KEY` and passes it to this demo's isolated DSH process.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r src/agent/requirements.txt
cp -n .env.example .env.local
```

Set `DEEPSEEK_API_KEY` in `.env.local` and restart the demo. For a different environment, set `KILN_DSH_PYTHON` to that environment's Python. The planning runner always reads the checked-in [wallet-plan Skill](src/agent/skills/wallet-plan/SKILL.md) and uses a temporary workspace with shell and file tools disabled. The SDK and HTTP flow were checked with a local model fixture. A live model run requires an API credential.

## Moving or replacing the demo

The whole directory can move together. Its package manifest uses public package versions, and its Next.js routes and demo fixtures live inside the directory.

| Module | Interface for integration |
| --- | --- |
| [Agent](src/agent) | `generateIntent(message)` returns a validated borrow amount and receive chain. The app's `POST /api/agent/plan` adds deterministic wallet amounts and returns a versioned plan. |
| [Smart Wallet](src/smart-wallet) | `planWallet` computes the split. `walletFundingParts` produces Mesh transaction parts for the Smart Wallet spend, required signer, wallet Settings reference, and continuation. |

### Connect to a team's lock builder

1. Use the team's trusted deployment to resolve the lock address, and the team's pricing and balance readers to refresh the draft. The plan carries `borrowAmount` in USDC base units and `collateralLovelace` and `feeLovelace` in lovelace. The confirmation UI collects the actual receive address and owner from the user's wallet.
2. Build one Mesh transaction. Add `walletFundingParts(source, ownerKeyHash, lockAddress, BigInt(plan.collateralLovelace))` to the team's lock parts. The source contains the live Smart Wallet UTxO, script, datum, and wallet Settings reference. The lock builder supplies the sole receiving output with its own Datum and receipt. The user remains the required signer and provides fee and Plutus collateral inputs.
3. Verify that the transaction spends the Smart Wallet input, preserves its NFT in the continuation, and creates the team's expected lock output. Sign and submit through the team's wallet flow, then pass its `lockTxHash` and `terms` to the Solver. Verify this composition on the team's devnet or testnet with its deployed contracts.

The demo frontend calls its own routes. Its sample output is replaceable with the team's lock builder at the transaction interface above.
