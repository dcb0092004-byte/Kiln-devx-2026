# Smart Wallet deposit and spend on Preprod

This experiment stops at the Smart Wallet and a separate test recipient. Use a funded Preprod signing wallet with a separate ADA-only collateral UTxO. Use a second Preprod payment-key address for receipt verification. Set `PREPROD_WALLET_MNEMONIC` and `PREPROD_WALLET_RECIPIENT` in the environment of the test process.

```sh
npm ci
npm run experiment:preprod
```

The runner waits for the expected UTxO before moving to the next transaction. It records the stage hashes in `.runs/preprod.json`. Re-run with the same file to check the existing transactions. To start an independent run, set `PREPROD_WALLET_RESULT` to a fresh checkpoint path.

## 2026-12-11 result

| Experiment | On-chain assertion | Evidence |
| --- | --- | --- |
| Launch wallet Settings | The reference UTxO contains the configuration NFT and the owner is the sole required member. | [Settings](https://preprod.cardanoscan.io/transaction/ab799a4e0489b1e2b80a229b5217dc60b58a7322e78c63044e1bf4da09d73cc2) |
| Create Smart Wallet | The Smart Wallet script address holds its identity NFT and 1.5 tADA. | [Create wallet](https://preprod.cardanoscan.io/transaction/a0f5b41a709e22c4a4fe06062aeb3fff00b24918d46749f3ced55ce56849b28b) |
| Deposit | The Deposit spend creates a continuation with the same NFT and 21.5 tADA after adding 20 tADA. | [Deposit](https://preprod.cardanoscan.io/transaction/1dd97b976d21450e91d9570b485e2d4e58bbf8a686086d3aacb2bd72f808f50d) |
| Withdraw | The authorized spend pays 5 tADA to a separate test wallet. The Smart Wallet continuation retains its NFT and 16.5 tADA. | [Withdraw](https://preprod.cardanoscan.io/transaction/36314da9b1e6892e2deae5f57416ab01b04a0f9136b40cd1b8db22ba66114d6d) |

[Smart Wallet address on Preprod](https://preprod.cardanoscan.io/address/addr_test1wrjxku2vlghau05uechjv0zq2rl80v0c9vuq83r9znqqmmqw2zxfu)

The browser demo independently builds and evaluates the Deposit and Spend transactions using fixture UTxOs. The public run uses the same Smart Wallet funding helper as the browser preview. When moving to the team implementation, compose the funding helper with its lock output, receipt, and datum in one transaction.
