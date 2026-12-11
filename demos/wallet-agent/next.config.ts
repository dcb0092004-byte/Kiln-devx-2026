import type { NextConfig } from "next";
const config: NextConfig = {
  agentRules: false,
  experimental: { agentUpgrade: false, agentFeedback: false },
  devIndicators: false,
  serverExternalPackages: ["@meshsdk/core", "@contracts-library/meshjs"],
};
export default config;
