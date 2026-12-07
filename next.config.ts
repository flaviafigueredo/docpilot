import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  reactCompiler: true,
  logging: {
    // Impede que o terminal de desenvolvimento mostre os argumentos das Server Actions, como a pergunta.
    serverFunctions: false,
  },
  experimental: {
    agentUpgrade: false,
    serverActions: {
      // 4 MB do PDF mais uma folga para os bytes extras do formulário multipart.
      bodySizeLimit: "4.5mb",
    },
  },
};

export default nextConfig;
