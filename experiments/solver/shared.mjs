import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { readFileSync } from "node:fs";

export const checkout = process.env.D4_CHECKOUT && resolve(process.env.D4_CHECKOUT);
if (!checkout) throw new Error("Set D4_CHECKOUT to a built checkout of daft/D4-off-chain");
export const shared = await import(pathToFileURL(join(checkout, "shared/dist/index.js")));
export const vectors = JSON.parse(readFileSync(join(checkout, "shared/test-vectors.json"), "utf8"));
