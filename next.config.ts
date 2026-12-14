import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  serverExternalPackages: ["@browserbasehq/stagehand"],
  experimental: {
    agentUpgrade: "security",
    // Résumé uploads go through a Server Action. The default body limit is 1MB,
    // which rejects most real résumé PDFs/DOCX files. Keep this aligned with the
    // 4MB ceiling enforced by `uploadAndParseResume` (Vercel caps request bodies
    // at ~4.5MB, so going higher here would only produce an opaque 413).
    serverActions: {
      bodySizeLimit: "4mb",
    },
  },
  cacheComponents: true,
  partialPrefetching: true,
  webpack: (config, { isServer }) => {
    if (!isServer) {
      config.resolve.fallback = {
        ...config.resolve.fallback,
        fs: false,
        net: false,
        tls: false,
      };
    }
    return config;
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
