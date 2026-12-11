# Kiln Solver

The Solver verifies a Kiln lock on Cardano Preprod, borrows against its own Aave V3 collateral on Ethereum Sepolia, and delivers the amount committed in the user's terms. See the [service contract](../spec/solver.md).

## Local development

Use Node.js 22 and `just`. From the repository root, run:

```sh
just solver-mock
just -f solver/Justfile test
```

Mock listens on `127.0.0.1:8787`. It uses the same five routes as real mode and accepts cross-origin requests from `http://localhost:3000`. For a test failure, use a valid terms object with nonce `fafa…fa` (16 bytes). For an explicit USDCx simulation use `fdfd…fd` (16 bytes) in Mock. Chain configuration, deployment files, and signing keys are optional in Mock.

## Run on the testnets

Copy `.env.example` to `.env.local` inside `solver/`. Set `MOCK=0`, a Sepolia RPC, and the private key for a dedicated funded Sepolia Solver wallet. The Cardano lock and receipt policy come from `deployments/preprod.json` published by D5. The root `.env` provides the indexer connection. With blank local endpoints, Solver uses Demeter if configured, then uses Koios if no provider is configured. Koios Preprod supplies current UTxO and bridge evidence. The Solver process uses no Cardano signing key.

```sh
just solver
```

- Real mode starts read-only if the Preprod deployment or Sepolia credentials are missing. Registration returns an API error with HTTP 503 until that route is available.
- P0 pays the amount from the Aave Sepolia USDC contract. P1 requires Circle Sepolia USDC inventory and an explicit, verified `XRESERVE_FEE_USDC`. This amount is added to the quoted principal and sent as the deposit's maximum fee. Review the current Preprod bridge fee before enabling the route.
- The SQLite database binds to the EVM account. Use one local database and one writer per Solver wallet. A pending transaction is replayed with the same signed bytes. If the source outcome remains unknown and the collateral has been spent, Solver stops replaying that borrow and continues checking its receipt. Preserve the database across restarts and upgrades. `just clean` leaves it intact.

The one-shot commands use the same store and require the service writer to be stopped. Use a dedicated test wallet and a separate `SOLVER_DB_PATH` for the probes. Retry an interrupted probe with the same run ID and arguments.

```sh
npm --prefix solver run borrow-once -- run-1
npm --prefix solver run bridge-once -- run-2 addr_test1... 5
```

The bridge probe prints the source transaction after confirmation. The destination mint is asynchronous.

## Verification

`npm --prefix solver run test:bridge` checks two public xReserve/Preprod transaction pairs with read-only RPC calls. `npm --prefix solver run test:fork` uses a local Anvil fork with chain ID 11155111 and validates an actual Aave borrow and ERC-20 payout. The integration test writes only to the local Anvil fork. Start it in a separate terminal.

```sh
anvil --fork-url https://ethereum-sepolia-rpc.publicnode.com --chain-id 11155111 --accounts 0 --port 18545 --host 127.0.0.1
npm --prefix solver run test:fork
```

See the [experiments](../experiments/solver/README.md) for the chain-only probes and Cardano devnet setup.
