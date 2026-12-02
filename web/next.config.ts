import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // A self-contained server for installing on a Proxmox node (npm run deploy). "next start" still works as before.
  output: "standalone",
  // The data folder is found at run time, so the tracer copies the whole project. Keep local data, secrets and sources out.
  // Route handlers load their runtime by name, which the tracer misses.
  outputFileTracingIncludes: {
    "**": ["./node_modules/next/dist/compiled/next-server/app-route-turbo.runtime.prod.js"],
  },
  outputFileTracingExcludes: {
    "**": [".data/**", ".data-demo/**", ".env*", "dist/**", "out/**", "scripts/**", "deploy/**", "src/**", "*.md", "tsconfig*", "vitest.config.*", "eslint.config.*"],
  },
  images: { unoptimized: true },
};

export default nextConfig;
