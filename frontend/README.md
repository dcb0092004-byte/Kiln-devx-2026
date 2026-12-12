# Kiln frontend (leo)

Next.js 16 (App Router, Cache Components), Tailwind CSS 4 and vitest. The borrow flow goes from Amount (`/`) through Strategy, Market, Risk, Review and Progress (`/progress/[orderId]`). Positions is a separate view.

See [Porcelain UI guidelines](UI.md) for spacing, type, component roles and responsive checks.

## Run it

From the repository root, in two terminals:

```bash
just solver-mock
```

```bash
just frontend
```

Open http://localhost:3000, click **Connect wallet > Try with a demo wallet**, and follow `docs/demo.md`.

Settings live in `frontend/.env.local` (copy `.env.example`). The defaults run against the mock Solver with a simulated lock.

## Commands

| Command | Does |
|---|---|
| `just -f frontend/Justfile dev` | Dev server (also `just frontend` from the root) |
| `just -f frontend/Justfile build` | Production build |
| `just -f frontend/Justfile test` | Type check, lint, unit tests |
| `just -f frontend/Justfile clean` | Remove `node_modules`, `.next` and generated files |

Each one builds `../shared` and `../off-chain` first: the app imports `@kiln/shared` and `kiln-off-chain` through `file:` links.

## Where things are

| Path | What |
|---|---|
| `lib/flow.tsx` | Flow state across pages, kept in sessionStorage |
| `lib/wallet.tsx` | CIP-30 wallets; the demo wallet when the lock is simulated |
| `lib/solver-client.ts` | Typed client for the Solver API in `@kiln/shared` |
| `lib/risk.ts`, `lib/fees.ts` | Liquidation price, health factor, fees (unit tested) |
| `lib/kiln-tx.ts` | The lock: simulated, or `kiln-tx-live.ts` (KilnContract, signed in the wallet) |
| `lib/markets/` | Aave Sepolia (live), Liqwid (mainnet reference), fallback samples |
| `app/api/markets/route.ts` | Server route for Compare, cached 60 s |
| `lib/i18n.tsx` | English and Chinese copy, including one explanation per error code |

Real signing needs `deployments/preprod.json` (bundled at build time by `scripts/bundle-deployment.mjs`), `NEXT_PUBLIC_USE_TX_STUB=0` and `NEXT_PUBLIC_CARDANO_PROVIDER_URL`.

Deploying: `docs/deploy.md`.
