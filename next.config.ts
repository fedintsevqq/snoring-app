import type { NextConfig } from "next";
import { existsSync } from "node:fs";
import { officialBuildRevision } from "./src/lib/support-build-revision";
import manifest from "./package.json";
import path from "node:path";

const nextConfig: NextConfig = {
  allowedDevOrigins: ["*.e2b.app"],
  output: "export",
  // Static export/dev snapshot: skip absent optional asset without a 404 probe.
  env: {
    NEXT_PUBLIC_SUPPORT_APP_VERSION: manifest.version,
    NEXT_PUBLIC_SUPPORT_BUILD_REVISION: officialBuildRevision(),
    NEXT_PUBLIC_SNORE_AST_V62_PRESENT:
      existsSync(path.join(process.cwd(), "public/models/snore-ast-v6.onnx")) &&
      existsSync(
        path.join(process.cwd(), "public/models/snore-ast-v6-head.json"),
      )
        ? "1"
        : "0",
    NEXT_PUBLIC_SNORE_YAMNET_HEAD_PRESENT: existsSync(
      path.join(process.cwd(), "public/models/snore-head-v4.json"),
    )
      ? "1"
      : "0",
    NEXT_PUBLIC_SNORE_RHYTHM_V72_PRESENT: existsSync(
      path.join(process.cwd(), "public/models/snore-rhythm-v7.2.onnx"),
    )
      ? "1"
      : "0",
  },
  images: { unoptimized: true },
};

export default nextConfig;
