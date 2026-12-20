import type { NextConfig } from "next";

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
  devIndicators: false,
  output: "export",
  images: {
    unoptimized: true,
  },
  trailingSlash: true,
  turbopack: {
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
    return config;
  },
};

export default nextConfig;
