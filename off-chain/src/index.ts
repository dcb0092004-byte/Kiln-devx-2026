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

// The MeshJS classes a consumer needs next to KilnContract, from this
// package's own copy of @meshsdk/core. A package that links kiln-off-chain
// (file:) and installs its own copy would otherwise hold two: a provider or
// wallet from the other copy does not see this one's UTxO cache cleared after
// a submit, and the next build selects inputs that were just spent.
export * from "./smart-wallet.js";
export { KoiosProvider, BlockfrostProvider, MeshWallet, YaciProvider } from "@meshsdk/core";
