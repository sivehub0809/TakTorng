import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Pin the workspace root so Turbopack doesn't walk up to a parent folder.
  turbopack: {
    root: process.cwd(),
  },
};

export default nextConfig;
