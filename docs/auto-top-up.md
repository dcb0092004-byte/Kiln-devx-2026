# One-shot liquidation protection experiment

[Contract and trust assumptions](../spec/kiln.md#one-shot-automatic-topup-testnet-experiment)

The owner signs one lock transaction. Its separate reserve can only be added to that original lock by the configured Solver, or reclaimed by the owner. The amount is fixed at signing. Only the example price and loan size below produce the illustrated recovery. A steeper drop can leave the position unhealthy.

## Reproduce locally

Use Aiken 1.1.24, Node 22, just and Yaci DevKit. The integration command recreates Yaci's default local cluster. Use a disposable environment.

```sh
just build-on-chain
just test-on-chain
just test-off-chain
just test-solver
CARDANO_INIT_REQUIRE_DEVNET=1 just test-integration
```

- Mesh runs the Smart Wallet, Kiln and reserve scripts offline. A 300 tADA wallet funds the 250 tADA lock and the 32.051283 tADA grant. Its NFT and 17.948717 tADA stay together. The signing wallet pays the origination fee and network fees.
- Yaci exercises the same grant with a key-funded lock, separate Solver signature, actual submission and owner refund. The price input is simulated.
- Solver tests use recorded shapes of indexer responses and a local database. After a confirmed spend, the position follows the new output. At $0.15 per ADA its health factor moves from 0.975 to approximately 1.10. A later burn marks it refunded.

## Local ledger evidence

The disposable Yaci run on 2026-12-12 produced these transactions. The hashes identify that local run only. Repeating the test generates fresh keys and hashes.

| Block | Transaction | Observed outputs |
| --- | --- | --- |
| 44 | `3961b72a4fbeb6b20bd64e4d3725c7984f519bf986181dd69b8b15d28b9d0b38` | Output 0 held 250,000,000 lovelace and one receipt. Output 2 held 32,051,283 lovelace. |
| 46 | `14d3cf6605b9ae451f90c42fe212f7307e1cf06c4970e3e498b8a9ef918cfd0b` | Consumed outputs 0 and 2 of the lock. Output 0 held 282,051,283 lovelace and the same receipt. The Solver supplied 100,000,000 lovelace and received 99,556,301 back, covering the 443,699 fee. |

The integration test checks the required signer list before signing and the entire decoded lock datum after inclusion. Only the collateral changed.

## Preprod procedure

Use a fresh deployment of the new blueprint and an isolated Solver database. Keep the previous deployment and matching build for old locks. Use separate Preprod signing wallets for owner and Solver, each with fees and collateral. The Solver executor must use the payment key configured as `solverPkh`. The example commands submit testnet transactions.

1. Run the real Solver at a simulated ADA price of $0.40. With the owner wallet, run `just -f off-chain/Justfile lock-protected 250 25 <sepolia-address> 32.051283`. This CLI uses the owner's key wallet. For Smart Wallet funding pass both `smartWallet` and `reserve` to `KilnContract.buildLock` as in [the offline test](../off-chain/src/kiln.build.test.ts). The CLI grant expires when refunds open.
2. Register the printed body at `POST /orders`. With the Solver wallet run `just -f off-chain/Justfile protect <lock-hash> http://127.0.0.1:8787`. This watches one registered order, checks every 15 seconds and exits after one indexed TopUp. Only point it at a trusted Solver. It rejects mock or simulated delivery.
3. After delivery restart the same Solver with `ADA_USD_PRICE=0.15` and the same database. The executor reads the simulated price from `/config`. No browser is needed. The Solver checks the position about once per minute. Verify `GET /positions?owner=<address>` reports 282051283 lovelace under the original order ID.
4. If the grant is unused, the owner can reclaim it with `just -f off-chain/Justfile cancel-reserve <lock-hash>`. If TopUp landed, use its transaction hash for the existing refund CLI after the deadline. On uncertain submission, check the printed transaction hash and both original inputs before restarting the watcher.

## Preprod browser evidence (2026-12-12)

Playwright drove the local frontend in Chromium. A CIP-30 test adapter used the owner's real Preprod Mesh wallet and signed once. This did not test a wallet extension's approval dialog. DeepSeek parsed “Borrow 1 USDC on Ethereum Sepolia”. Available test balances limited the run to 1 USDC.

| Step | Observed result |
| --- | --- |
| [Preprod lock](https://preprod.cardanoscan.io/transaction/7984fbce1bb5064846a9b9ff22428fd43752fbd46bb22eabf4279f86ed82056b) | 10 tADA collateral and a separate 1.282052 tADA grant. The Smart Wallet retained its NFT and 6.666665 tADA. |
| [Aave borrow](https://sepolia.etherscan.io/tx/0xf6221160858c5ad0aab1367d6f092a0d9e32a9450139ecaaec859305ad7134c5) and [delivery](https://sepolia.etherscan.io/tx/0xcd2daf78cff0f14f684eea816907f093b16072a867002014ddc3dbd59a7ef65e) | The Sepolia recipient's balance increased by 1,000,000 USDC base units. |
| [Preprod top-up](https://preprod.cardanoscan.io/transaction/632e055af17742cef242727ef8e3741c0ca0cf89c9ca1c538724fb7b7310f27d) | The watcher discovered the order and signed independently. Block 5519035 confirmed 11.282052 tADA with the same receipt, borrower, terms, origination fee and refund time. The Solver paid 444,696 lovelace in fees. |

After delivery, restarting the isolated Solver with `ADA_USD_PRICE` changed from 0.40 to 0.15 moved the displayed health factor from 2.60 to 0.975. The confirmed top-up restored it to 1.10 at the same simulated price. The run ended with an open position and a spent grant. It did not exercise repayment or refund.

## DeepSeek strategy run (2026-12-12)

A production build served on localhost called the real DeepSeek Harness through `POST /api/agent/plan`. Playwright connected the same Preprod Mesh wallet via a CIP-30 adapter. Only the selected strategy was signed. Every option was checked against the 32 tADA Smart Wallet balance. Separate requests for liquidity and maximum downside protection returned different recommendations, with buffers of 0/4/12% and 0/8/18% respectively.

> Borrow 2 USDC on Ethereum Sepolia. Balance downside protection and free ADA.

| Profile | Proposed buffer | Locked tADA | Reserve tADA | Free tADA | Stress price |
| --- | ---: | ---: | ---: | ---: | ---: |
| Liquidity | 0% | 20 | 2.564103 | 9.435897 | $0.15 |
| Balanced (recommended and selected) | 6% | 22 | 2.820629 | 7.179371 | $0.136363 |
| Conservative | 15% | 23 | 2.948874 | 6.051126 | $0.130434 |

The proposed buffer is applied to the minimum before rounding up to whole tADA. The selected 21.2 became 22. The model receives the request text only. Kiln validates the suggested buffers and calculates the amounts using the [strategy rules](../spec/kiln.md#optional-strategy-selection-before-signing). The test funded the Smart Wallet with [test ADA](https://preprod.cardanoscan.io/transaction/620d8aeb4383c1fe18106714292dfa64ca2f7bc4366160783cbb26699aa3d633) and wrapped [Sepolia ETH](https://sepolia.etherscan.io/tx/0x582ee42834b388ae8e1b599ad6c1278ff9a527e9f4fce5f812842d17b49ae591) before the loan.

1. One owner signature created the [lock and reserve](https://preprod.cardanoscan.io/transaction/0fb59a62be1d2ee90538e1762b21c66fa2cfe8aca9f3b059242b10220755af30).
2. The Solver [borrowed on Aave](https://sepolia.etherscan.io/tx/0x513eecc6f8c4797f1340b4f652f673ca834b17285180d9479b39fb5e5dabb767). The [delivery](https://sepolia.etherscan.io/tx/0xc809af317400d533ad8c927e464afd0cedfed34c369d13f43b700e667ffae558) increased the recipient's test USDC balance by 2,000,000 base units.
3. Changing the isolated Solver price from $0.40 to $0.136363 lowered HF from 2.86 to 0.97499545. The [Solver top-up](https://preprod.cardanoscan.io/transaction/fd36441dfbdedca51abbbb9af3a95ba90f5a913a9ae752ebdeb4fc3aa2cc7753) consumed both original outputs and locked 24.820629 tADA in block 5519344. Both validators passed. The Solver paid 443,875 lovelace. The grant is spent and the loan remains open.

## User-funded browser verification (2026-12-12)

A Chromium CIP-30 adapter used the borrower's Preprod Mesh wallet. The browser sent a structured request for 2 USDC on Sepolia to the real DeepSeek API. The model recommended Balanced. The test selected it, checked the outputs before signing, and verified the recipient balance after delivery. The adapter did not exercise an extension's popup.

| Verified step | Result |
|---|---|
| [Preprod lock](https://preprod.cardanoscan.io/transaction/a0f86d53dc1eb504dcd29c16765d010246cad792e949824ea3ddfb3ba2d3904f) | All spending inputs belonged to the signing wallet. One signature funded a 22 tADA lock, a separate 2.820629 tADA reserve and a 1.5 tADA origination fee. The network fee was 0.359278 tADA. The prior Smart Wallet output was untouched. |
| [Sepolia Aave borrow](https://sepolia.etherscan.io/tx/0x1bea285806515d77b0b5513d83d0ac5a7867fe96f3778bc6eeaa812d81db2adb) and [delivery](https://sepolia.etherscan.io/tx/0x940bc0db55b8cd7c9953f485b8dc536907027e7df1e85c8763588f927f66c0f6) | The recipient gained 2,000,000 test USDC base units. |
| [Preprod automatic top-up](https://preprod.cardanoscan.io/transaction/f2c2595efc58eac321aea25e4e5f93a2fe18d67bce37b8b7cfe2352eafa266de) | Changing the isolated Solver's simulated ADA price from $0.40 to the selected stress price of $0.136363 took HF from 2.86 to 0.97499545. The watcher consumed the full reserve. The position displayed 24.820629 tADA and HF 1.10. The original terms commitment was unchanged. |

The position remains open. This run did not test repayment or refund. The isolated Solver's price was restored after verification.

## Browser flow

The browser uses the connected user's CIP-30 wallet. The Smart Wallet experiments above are historical. The current flow needs no prior deposit. Unused grants are reclaimable separately by the owner with the cancel-reserve command.

1. Start a live Solver for the published deployment with a persistent database. In a separate process set up the Solver's **Cardano test wallet** in the off-chain environment. Start `just -f off-chain/Justfile watch-wallet http://127.0.0.1:8787`. Run one watcher per signing wallet. The watcher matches grants to confirmed deliveries across owners. The single-order `protect` command remains available.
2. Run `just build-off-chain` and `just frontend` with the real transaction path enabled. For DeepSeek set the server-only variables in [the frontend example](../frontend/.env.example) and install the Python dependencies in [requirements.txt](../frontend/agent/requirements.txt). Without a key, standard borrowing remains available, but AI strategy generation is unavailable. Never put wallet secrets in the frontend environment.
3. Connect your Preprod wallet, enter the USDC amount once, choose the receiving network, term preference and risk preference, then click **Generate strategies**. The term is a planning preference. **MAX** estimates the amount after the reserve and origination fee, before network fees. It may leave only the liquidity strategy available. Choose an affordable option and note its stress price. Select Aave, review risk, supply the receiving address and opt in on Review. Review the separate reserve and total required. Live preflight checks the route and Solver capacity without reserving funds. One signature funds the lock, fee and grant. Standard borrowing skips planning and creates no grant.
4. For a presentation on the same machine, start the real Preprod Solver with `--price-demo`, `HOST=127.0.0.1`, `CARDANO_NETWORK=preprod` and the exact local frontend origin in `CORS_ORIGINS`. Point watch-wallet at the loopback IPv4 URL. This setting trusts operators on that machine. Do not expose or tunnel the demo server. The browser checks the connected wallet for the live action. This is not a proof of wallet ownership for remote users.
5. After delivery the watcher reports the matching grant on its next scan. Open **Simulate ADA price drop** from Progress or Positions. Preview is repeatable. Confirming **Run on Preprod** makes the watcher use the strategy stress price for this order only. The price resets on confirmed top-up or after three minutes. Resetting cannot undo a submitted transaction. The original reserve can be spent only once. If the watcher has not reported for one minute the control is unavailable. Confirm the transaction link before claiming success.
6. For the legacy instance-wide CLI demo only, the watcher finds grants on Preprod and checks each matching lock against its Solver order. It requires confirmed delivery. Once the borrower has received the funds, restart **only the isolated demo Solver** with `ADA_USD_PRICE` set to the selected stress price (e.g. `0.136363` above), preserving its database and URL. This changes the simulation for every position on that instance. The browser does not set prices. No browser session is needed by the watcher.
7. Positions refreshes every five seconds. The Solver indexes confirmed spends about once per minute and exposes the latest `topUpTxHash`. Allow for block production and indexing. After testing stop the watcher and return the isolated demo price to $0.40 before taking new orders.

A dishonest executor can supply a low simulated price to trigger early. The contract restricts the grant's destination and amount, but does not verify market prices or the off-chain delivery.
