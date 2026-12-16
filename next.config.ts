import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  serverExternalPackages: ["@browserbasehq/stagehand"],
  // @browserbasehq/stagehand is externalized above, so it is required from
  // node_modules at runtime. On Vercel the serverless output is trimmed by
  // output file tracing, which can drop the package and crash the Inngest
  // worker with "Cannot find package '@browserbasehq/stagehand'". Force the
  // package (and its SDK dependency) into the trace for the Inngest route.
  outputFileTracingIncludes: {
    "/api/inngest": [
      "./node_modules/@browserbasehq/stagehand/**/*",
      "./node_modules/@browserbasehq/sdk/**/*",
    ],
  },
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
