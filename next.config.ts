import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  serverExternalPackages: ["@browserbasehq/stagehand"],
  // @browserbasehq/stagehand is externalized above, so it is required from
  // node_modules at runtime. On Vercel the serverless output is trimmed by
  // output file tracing, which drops the package AND its entire transitive
  // dependency closure, crashing the Inngest worker with
  // "Cannot find package '<dep>'" (formdata-node, node-fetch, etc.). Force the
  // complete closure into the trace for the Inngest route once and for all.
  outputFileTracingIncludes: {
    "/api/inngest": [
      "./node_modules/@browserbasehq/stagehand/**/*",
      "./node_modules/@browserbasehq/sdk/**/*",
      "./node_modules/@opentelemetry/api/**/*",
      "./node_modules/@opentelemetry/core/**/*",
      "./node_modules/@opentelemetry/semantic-conventions/**/*",
      "./node_modules/formdata-node/**/*",
      "./node_modules/form-data-encoder/**/*",
      "./node_modules/node-fetch/**/*",
      "./node_modules/fetch-blob/**/*",
      "./node_modules/formdata-polyfill/**/*",
      "./node_modules/data-uri-to-buffer/**/*",
      "./node_modules/node-domexception/**/*",
      "./node_modules/web-streams-polyfill/**/*",
      "./node_modules/agentkeepalive/**/*",
      "./node_modules/humanize-ms/**/*",
      "./node_modules/ms/**/*",
      "./node_modules/abort-controller/**/*",
      "./node_modules/event-target-shim/**/*",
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
