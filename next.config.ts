import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  allowedDevOrigins: ["*.e2b.app"],
  output: "export",
  images: { unoptimized: true },
};

export default nextConfig;
