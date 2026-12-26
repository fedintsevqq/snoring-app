import type { NextConfig } from "next";
import { existsSync } from "node:fs";
import path from "node:path";

const nextConfig: NextConfig = {
  allowedDevOrigins: ["*.e2b.app"],
  output: "export",
  // Static export/dev snapshot: skip absent optional asset without a 404 probe.
  env: {
    NEXT_PUBLIC_SNORE_RHYTHM_V72_PRESENT: existsSync(
      path.join(process.cwd(), "public/models/snore-rhythm-v7.2.onnx"),
    )
      ? "1"
      : "0",
  },
  images: { unoptimized: true },
};

export default nextConfig;
