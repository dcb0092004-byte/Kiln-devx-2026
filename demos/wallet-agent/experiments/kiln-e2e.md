# Wallet Agent through live Kiln payout

Validated with Cardano Preprod and Ethereum Sepolia. The run used a separate Preprod Kiln deployment and the Solver from the Martin worktree. The demo package remains standalone. The chain verification connected its API result and its Smart Wallet funding parts to the existing Kiln release using the deployment, blueprint-based bindings, and Solver HTTP API.

| Step | Observed result | Evidence |
| --- | --- | --- |
| Agent | A real DeepSeek Harness request read the checked-in `wallet-plan` Skill and returned a request to borrow 25 USDC on Ethereum Sepolia. The demo route calculated a 250 tADA lock, 50 tADA remaining from the 300 tADA wallet balance, and a 1.5 tADA origination fee paid by the separate signing wallet. | `POST /api/agent/plan` returned `provider: "deepseek-harness"`. |
| Fund Smart Wallet | The existing demo wallet was funded up to 300 tADA. Its identity NFT stayed in the continuation. | [Wallet funding](https://preprod.cardanoscan.io/transaction/1b5ce38e36b7d686a85708f8fcdce5962c15383212dcd8737cb1e17ffd0c0a97) |
| Lock | A single Cardano transaction consumed the Smart Wallet output, locked 250 tADA with the Kiln receipt and inline datum, and continued the Smart Wallet with its NFT and 50 tADA. The user signed with the Preprod test key. | [Composed Preprod transaction](https://preprod.cardanoscan.io/transaction/6ea2c5bd381380dfd56a9f01f63748caabc6bcb30a58d7873a29eb86ae10a0cd) |
| Borrow and deliver | `POST /orders` returned 201. Solver confirmed all three stages. A separate Sepolia recipient's Aave test USDC balance was 25 USDC. The position endpoint reported a health factor of 2.6 at the demo valuation. | [Aave borrow](https://sepolia.etherscan.io/tx/0xf0c86d5cc2d8df15374b42ca09e905248b5c9fb95c7164e5d1f74f8486a14cce) · [USDC transfer](https://sepolia.etherscan.io/tx/0x6b509bdbd64790106fc797192bdb8ea3695ec01ca582c98037c7f2ff007461e7) |

## Liquidation protection

The demo simulated ADA falling from 0.40 to 0.15 USD. The position's calculated health factor fell from 2.6 to 0.975. The protection rule triggered below 1.0 and calculated a top-up of 32.051283 tADA to reach a target health factor of 1.10. The browser's protection action evaluates the required Smart Wallet spend locally.

The Preprod experiment then executed the same 32.051283 tADA reserve spend once, paying it to the controlled test recipient. The Smart Wallet continued with its identity NFT and 17.948717 tADA. Health recovery is a projection in the demo. A live top-up of the existing Kiln position requires a Kiln top-up action and a corresponding position update. [Preprod reserve spend](https://preprod.cardanoscan.io/transaction/8b87e305ff278350f20c48498692ec6784f57db7f24b10ebfd4bb9fbbfd10abf)

## Repeat with another deployment

1. Configure the demo's DeepSeek key and get a fresh plan from its public-facing route.
2. Resolve the live Smart Wallet state, fund it to cover the collateral and reserve, and use the [transaction interface](../README.md#connect-to-a-teams-lock-builder) to combine its spend with the team's Kiln output.
3. Sign with the test wallet. Confirm that the single Preprod transaction creates the correct receipt output and wallet continuation.
4. Register the terms and lock hash against a Solver configured for that same deployment. Verify the resulting Sepolia borrow, transfer, and recipient's token balance.
5. For the protection scenario, test the simulated price trigger before exercising any wallet action. Authorize a test reserve spend with the wallet owner, then verify both its amount and the remaining wallet state.
