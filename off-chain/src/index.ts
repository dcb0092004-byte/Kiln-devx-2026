// Library entry point. Re-exports the framework-agnostic core so the package
// can be imported from the Solver or a browser frontend:
//
//   import { KilnContract, decodeLockDatum } from "kiln-off-chain";
//
// Node-only helpers (environment, MeshWallet from a mnemonic, deployment
// files on disk) live behind the "kiln-off-chain/node" subpath so they never
// reach a browser bundle.
export * from "./kiln.js";
export * from "./contract.js";
export * from "./settings.js";
