import path from "node:path";
import type { NextConfig } from "next";

const webRoot = typeof __dirname === "string" ? __dirname : path.resolve(process.cwd());

const nodeBuiltinFallbacks = {
  fs: false,
  path: false,
  os: false,
  readline: false,
  worker_threads: false,
  crypto: false,
  stream: false,
  assert: false,
  net: false,
  tls: false,
} as const;

const nextConfig: NextConfig = {
  agentRules: false,
  devIndicators: false,
  output: "export",
  outputFileTracingRoot: webRoot,
  images: {
    unoptimized: true,
  },
  trailingSlash: true,
  turbopack: {
    root: webRoot,
    resolveAlias: {
      fs: { browser: "./src/lib/empty-stub.ts" },
      path: { browser: "./src/lib/empty-stub.ts" },
      os: { browser: "./src/lib/empty-stub.ts" },
      readline: { browser: "./src/lib/empty-stub.ts" },
      worker_threads: { browser: "./src/lib/empty-stub.ts" },
      crypto: { browser: "./src/lib/empty-stub.ts" },
      stream: { browser: "./src/lib/empty-stub.ts" },
      assert: { browser: "./src/lib/empty-stub.ts" },
      net: { browser: "./src/lib/empty-stub.ts" },
      tls: { browser: "./src/lib/empty-stub.ts" },
    },
  },
  webpack: (config) => {
    config.resolve = config.resolve ?? {};
    config.resolve.fallback = {
      ...(config.resolve.fallback ?? {}),
      ...nodeBuiltinFallbacks,
    };
    config.ignoreWarnings = [
      ...(config.ignoreWarnings ?? []),
      {
        module: /node_modules[/\\](?:.+[/\\])?web-worker[/\\](?:cjs|src)[/\\]node/,
        message: /Critical dependency: the request of a dependency is an expression/,
      },
    ];
    return config;
  },
};

export default nextConfig;
