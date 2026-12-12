import { serve } from "@hono/node-server";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { appFor } from "./api.js";
import { Cardano, credentials, type Deployment } from "./cardano.js";
import { loadConfig, root, type Config } from "./config.js";
import { Evm } from "./evm.js";
import { Pipeline } from "./pipeline.js";
import { Store } from "./store.js";

function setupReal(config: Config, store: Store) {
  if (!config.SEPOLIA_RPC_URL || !/^0x[a-fA-F0-9]{64}$/.test(config.SOLVER_EVM_PRIVATE_KEY ?? "") ||
      (config.CARDANO_NETWORK && config.CARDANO_NETWORK !== "preprod")) return undefined;
  let deployment: Deployment;
  try {
    deployment = JSON.parse(readFileSync(resolve(root, "deployments/preprod.json"), "utf8"));
    const script = credentials(deployment.lockAddress);
    if (deployment.network !== "preprod" || !(script.type & 1) || deployment.policyId !== script.payment) return undefined;
  } catch { return undefined; }
  const localUrl = config.INDEXER_URL;
  const demeter = config.DEMETER_API_KEY && `https://${config.DEMETER_API_KEY}.cardano-preprod.blockfrost-m1.demeter.run/api/v0/`;
  const base = localUrl || demeter;
  const indexer = base && (base.endsWith("/") ? base : base + "/");
  const evm = new Evm(config.SEPOLIA_RPC_URL, config.SOLVER_EVM_PRIVATE_KEY as `0x${string}`);
  store.bindWallet("11155111:" + evm.address.toLowerCase());
  store.claimWriter();
  return new Pipeline(store, new Cardano(deployment, indexer || undefined), evm, config);
}

const conf = loadConfig();
if (!conf.mock) mkdirSync(dirname(conf.dbPath), { recursive: true, mode: 0o700 });
const store = new Store(conf.mock ? ":memory:" : conf.dbPath);
const pipeline = conf.mock ? undefined : setupReal(conf, store);
if (!conf.mock && !pipeline) console.warn("Solver read-only. Configure Sepolia credentials and deployments/preprod.json.");
const app = appFor({ conf, store, ready: Boolean(pipeline), capacity: pipeline?.capacity.bind(pipeline),
  localPriceDemo: process.argv.includes("--price-demo") && conf.HOST === "127.0.0.1" && conf.CARDANO_NETWORK === "preprod",
  bridgeLimit: pipeline?.bridgeLimit.bind(pipeline) });
const server = serve({ fetch: app.fetch, hostname: conf.HOST, port: conf.PORT }, ({ port }) =>
  console.log(`Kiln Solver listening on http://${conf.HOST}:${port} (${conf.mock ? "mock" : "real"})`));

let closing = false;
let timer: NodeJS.Timeout | undefined;
let run: Promise<void> | undefined;
const poll = () => {
  run = pipeline?.tick().catch(() => console.warn("Solver polling deferred")).finally(() => {
    if (!closing) timer = setTimeout(poll, conf.POLL_INTERVAL_MS);
  });
};
if (pipeline) poll();
function close() {
  if (closing) return;
  closing = true;
  clearTimeout(timer);
  server.close(() => { void (run ?? Promise.resolve()).finally(() => store.close()); });
}
process.once("SIGINT", close);
process.once("SIGTERM", close);
