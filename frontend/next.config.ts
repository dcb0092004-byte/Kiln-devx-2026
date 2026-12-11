import path from "node:path";

import type { NextConfig } from "next";

// The frontend imports @kiln/shared (../shared) and kiln-off-chain
// (../off-chain) through file: links, so Turbopack's root is the repository
// root: files outside the root are not resolved.
const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    root: path.join(__dirname, ".."),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
