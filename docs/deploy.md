# Deploying the demo on free plans

The demo runs as two free services, each deployed from GitHub.

| Part | Host | Plan | Config in the repo | Address |
|---|---|---|---|---|
| Solver, mock mode | Render web service | Free | `render.yaml` | `https://kiln-solver.onrender.com`, or the name Render assigns |
| Frontend | Vercel | Hobby | `frontend/vercel.json` | `https://<project>.vercel.app` |

## The live demo

The simulated demo is deployed:

| Part | Address | Where |
|---|---|---|
| Frontend | https://kiln-devx-2026.vercel.app | Vercel project `kiln-devx-2026` (team "Astrvo's projects") |
| Solver, mock mode | https://kiln-solver.onrender.com | Render Blueprint `kiln`, service `kiln-solver` (Free, Singapore) |

The Solver deploys from this repository. Render's GitHub app is installed here, so every push to main redeploys `kiln-solver` in about five minutes. If Render does not start a deploy, open **kiln-solver** in its dashboard and choose **Manual Deploy > Deploy latest commit**.

The frontend deploys from the fork [`Astrvo/Kiln-devx-2026`](https://github.com/Astrvo/Kiln-devx-2026). Vercel connects a repository in a personal GitHub account only for that account's owner, not for its collaborators, so the Vercel project cannot follow this repository. After a change lands on main here, sync the fork: run `gh repo sync Astrvo/Kiln-devx-2026`, or click **Sync fork** on the fork's GitHub page. Vercel then redeploys in a minute or two. Only the fork's owner and the collaborators they add can sync it.

To deploy the frontend from this repository as well, move the repository to a GitHub organization whose members include whoever runs the Vercel project, or have this repository's owner run the Vercel project.

## Limits to know first

- **Render Free sleeps.** After 15 minutes without traffic the Solver stops, and the next request wakes it in about a minute. The frontend calls `/config` as soon as a page loads and waits up to 90 seconds for an answer, so the first visitor sees a slow start, not an error. Open the site a minute before a demo.
- **Render Free has no disk.** The mock keeps orders in memory, which is fine for the demo. The real Solver stores orders in SQLite (`SOLVER_DB_PATH`), and on the free plan that file is lost at every restart or deploy. See "Real chain" below.
- **Render Free hours.** 750 instance hours a month per workspace, enough for one service running all month.
- **Vercel Hobby is for personal, non-commercial use.** A hackathon demo fits. A commercial launch needs the Pro plan.
- **GitHub access.** Render and Vercel each install a GitHub app on the repository they deploy, and only the account that owns the repository can install one. Vercel also connects a repository in a personal account only for that account's owner; in an organization, any member with write access to the repository can. That is why the live frontend deploys from a fork.

## 1. Solver on Render

1. Sign in at [render.com](https://render.com) with GitHub.
2. Choose **New > Blueprint** and select the repository. Pick the branch that has `render.yaml` (main, once the PRs are merged).
3. Render reads `render.yaml` and proposes one service, `kiln-solver`, on the Free plan. It asks for `DEMETER_API_KEY`, `SEPOLIA_RPC_URL` and `SOLVER_EVM_PRIVATE_KEY`: leave all three blank for the mock.
4. Click **Apply**. The first build takes about five minutes: it builds `shared/` and `solver/`.
5. Open `https://<service>.onrender.com/health`. It should answer `{"ok":true,"mock":true}`. Note the address: if `kiln-solver` was taken, Render adds a suffix.

## 2. Frontend on Vercel

1. Sign up at [vercel.com](https://vercel.com) with GitHub, on the Hobby plan.
2. Choose **Add New > Project** and import the repository.
3. Set **Root Directory** to `frontend`. Vercel detects Next.js, and `frontend/vercel.json` supplies the install and build commands: they build `../shared` and `../off-chain` first. Leave "Include files outside the root directory in the Build Step" on (the default).
4. Environment variables. With none set, the build uses the simulated lock (`NEXT_PUBLIC_USE_TX_STUB=1`) and the Solver at `https://kiln-solver.onrender.com`. If Render gave the Solver another address, add `NEXT_PUBLIC_SOLVER_URL` with that address.
5. Click **Deploy**. The site is at `https://<project>.vercel.app`.

## 3. Connect the two

- The Solver accepts browser calls from origins in `CORS_ORIGINS`. `render.yaml` sets `https://kiln-*.vercel.app,http://localhost:3000`, which covers a Vercel project whose name starts with `kiln-` (the default, `kiln-devx-2026`, does) and its preview deployments. For another name, add the site's origin in Render under **kiln-solver > Environment > CORS_ORIGINS**, comma-separated, and save; Render redeploys.
- `NEXT_PUBLIC_*` values are fixed at build time. After changing one in Vercel, redeploy the frontend.
- Check: open the site. The footer shows `solver: <the Render host>`. Click **Connect wallet > Try with a demo wallet**, then run the flow in `docs/demo.md`.

When the GitHub apps are installed on the repository you deploy, every push to the deployed branch redeploys both services, and Vercel also builds a preview for every other branch and pull request.

## Real chain (after D5)

The free setup above is the simulated demo. Signing real preprod locks needs:

1. `deployments/preprod.json` committed (D5).
2. In Vercel: `NEXT_PUBLIC_USE_TX_STUB=0` and `NEXT_PUBLIC_CARDANO_PROVIDER_URL=https://<key>.cardano-preprod.blockfrost-m1.demeter.run/api/v0`. Use a Demeter key made only for the frontend: it is visible in the browser. Redeploy.
3. A real Solver: `MOCK=0` with `SEPOLIA_RPC_URL` and `SOLVER_EVM_PRIVATE_KEY`, plus `XRESERVE_FEE_USDC` for delivery to Cardano (see `solver/README.md`). It keeps orders in SQLite at `SOLVER_DB_PATH`. On Render that file needs a persistent disk, which the free plan does not have: add a disk on a paid instance and point `SOLVER_DB_PATH` at a file on it. For a one-off demo, run both on the demo laptop instead: `just solver` and `just frontend`, with `solver/.env.local` and `frontend/.env.local` filled in.
