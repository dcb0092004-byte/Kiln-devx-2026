# Kiln Solver

The Solver verifies a Kiln lock on Cardano Preprod, borrows against its own Aave V3 collateral on Ethereum Sepolia, and delivers the amount committed in the user's terms. See the [service contract](../spec/solver.md).

## Local development

Use Node.js 22 and `just`. From the repository root, run:

```sh
just solver-mock
just -f solver/Justfile test
```

Mock listens on `127.0.0.1:8787`. It uses the same five routes as real mode and accepts cross-origin requests from `http://localhost:3000`. For a test failure, use a valid terms object with nonce `fafa…fa` (16 bytes). For an explicit USDCx simulation use `fdfd…fd` (16 bytes) in Mock. Chain configuration, deployment files, and signing keys are optional in Mock. To serve it from a host, set `HOST=0.0.0.0` and add the site's origin to `CORS_ORIGINS` (comma-separated; `*` stands for one DNS label, as in `https://kiln-*.vercel.app`).

## Run on the testnets

Prepare the Cardano deployment and the Sepolia credentials before starting real mode.

- **Cardano deployment**. daft publishes `deployments/preprod.json` with `network` set to `preprod` and the deployed `policyId` and `lockAddress`. Solver checks that the address payment credential matches the policy ID. Both fields are read directly from the deployment file.
- **Sepolia signing**. Set `MOCK=0`, `SEPOLIA_RPC_URL` and `SOLVER_EVM_PRIVATE_KEY` in `solver/.env.local`. The RPC connects Solver to Sepolia. The private key signs the Aave and delivery transactions for the funded Solver test wallet.
- **Cardano reads**. Solver reads `CARDANO_NETWORK` and `INDEXER_URL` from the root `.env`. When `INDEXER_URL` is blank, it uses Demeter if `DEMETER_API_KEY` is set, or Koios Preprod by default. Koios also supplies current UTxO and bridge evidence.

```sh
cp -n solver/.env.example solver/.env.local
# Fill in the Sepolia RPC URL and wallet key, then set MOCK=0.
just solver
```

- `GET /health` reports process liveness. Real mode starts read-only if the Preprod deployment or Sepolia credentials are missing, and order registration returns HTTP 503. A missing `XRESERVE_FEE_USDC` also returns 503 for P1. Verify the deployment, signer, gas and WETH funding before locking collateral, and check the separate Circle USDC inventory for P1.
- P0 pays the amount from the Aave Sepolia USDC contract. P1 requires Circle Sepolia USDC inventory and an explicit, verified `XRESERVE_FEE_USDC`. This amount is added to the quoted principal and sent as the deposit's maximum fee. Review the current Preprod bridge fee before enabling the route.
- The SQLite database binds to the EVM account. Use one local database and one writer per Solver wallet. A pending transaction is replayed with the same signed bytes. If the source outcome remains unknown and the collateral has been spent, Solver stops replaying that borrow and continues checking its receipt. Preserve the database across restarts and upgrades. `just clean` leaves it intact.

The one-shot commands use the same store and require the service writer to be stopped. Use a dedicated test wallet and a separate `SOLVER_DB_PATH` for the probes. Retry an interrupted probe with the same run ID and arguments.

```sh
npm --prefix solver run borrow-once -- run-1
npm --prefix solver run bridge-once -- run-2 addr_test1... 5
```

The bridge probe prints the source transaction after confirmation. The destination mint is asynchronous.

## Verification

The [public-testnet end-to-end case and run record](test/e2e/preprod.md) covers a Preprod lock through Sepolia payout or a Preprod USDCx mint.

`npm --prefix solver test` covers the Koios inline datum request, interest accrual during Aave top-up and restart while waiting for a delayed USDCx mint. Run `npm --prefix solver run test:bridge` separately to replay three public xReserve/Preprod transaction pairs with read-only RPC calls and verify the recipient's credit.

`npm --prefix solver run test:fork` uses a local Anvil fork with chain ID 11155111 and validates an actual Aave borrow and ERC-20 payout. The integration test writes only to the local Anvil fork. Start Anvil in a separate terminal.

```sh
anvil --fork-url https://ethereum-sepolia-rpc.publicnode.com --chain-id 11155111 --accounts 0 --port 18545 --host 127.0.0.1
npm --prefix solver run test:fork
```

See the [experiments](../experiments/solver/README.md) for the chain-only probes and Cardano devnet setup.
