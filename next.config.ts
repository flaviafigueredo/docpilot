import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  reactCompiler: true,
  experimental: {
    agentUpgrade: false,
    serverActions: {
      // 4 MB do PDF mais uma folga para os bytes extras do formulário multipart.
      bodySizeLimit: "4.5mb",
    },
  },
};

export default nextConfig;
