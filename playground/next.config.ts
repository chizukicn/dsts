import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const nextConfig: NextConfig = {
  transpilePackages: ["@dsts/core", "@dsts/observability"],
  agentRules: false
};

export default createNextIntlPlugin()(nextConfig);
