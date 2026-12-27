import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const tauriCli = join(root, "node_modules", "@tauri-apps", "cli", "tauri.js");
const supported = {
  "darwin-arm64": { target: "aarch64-apple-darwin", bundles: ["app"] },
  "darwin-x64": { target: "x86_64-apple-darwin", bundles: ["app"] },
  "win32-x64": { target: "x86_64-pc-windows-msvc", bundles: ["nsis"] },
  "linux-x64": {
    target: "x86_64-unknown-linux-gnu",
    bundles: ["deb", "appimage"],
  },
};

export function qaDesktopPlan(platform, arch, generated) {
  const host = supported[`${platform}-${arch}`];
  if (!host)
    throw new Error(`Unsupported local QA desktop host: ${platform}/${arch}`);
  const csp = generated?.app?.security?.csp;
  if (
    generated?.build?.beforeBuildCommand !== "" ||
    typeof csp !== "string" ||
    !csp.includes("default-src 'self'") ||
    !csp.includes("'wasm-unsafe-eval'") ||
    !/script-src [^;]*'sha256-[A-Za-z0-9+/]{43}='/.test(csp) ||
    /script-src [^;]*'unsafe-inline'/.test(csp)
  )
    throw new Error(
      "Missing or invalid generated CSP; first build the frontend.",
    );
  // Reconstruct from the generated CSP only; never execute arbitrary hooks from
  // the generated file. The model selection stays intact; QA has its own identity.
  const config = {
    // Debian package metadata requires ASCII; preserve the Russian display name elsewhere.
    productName: platform === "linux" ? "XrapaNet QA" : "ХрапаНет QA",
    identifier: "net.xrapa.hrapanet.qa",
    mainBinaryName: "xrapa-net-qa",
    build: { beforeBuildCommand: "", beforeBundleCommand: "" },
    app: { security: { csp } },
    bundle: {
      active: true,
      createUpdaterArtifacts: false,
      ...(platform === "darwin" ? { macOS: { signingIdentity: "-" } } : {}),
      ...(platform === "win32"
        ? { windows: { nsis: { installMode: "currentUser" } } }
        : {}),
    },
  };
  const args = [
    "build",
    "--ci",
    "--target",
    host.target,
    "--config",
    JSON.stringify(config),
    "--bundles",
    ...host.bundles,
  ];
  // Only macOS receives an ad-hoc signature. No Windows certificate/signing command
  // is used, no Windows or Linux public updater/signing artifacts are created.
  if (platform !== "darwin") args.push("--no-sign");
  return { target: host.target, bundles: [...host.bundles], config, args };
}

export function qaEnvironment(source) {
  // Don't inherit signing/notarization or updater credentials/config overrides.
  // No environment values are printed or persisted.
  return Object.fromEntries(
    Object.entries(source).filter(
      ([key]) =>
        !/^(?:APPLE_|TAURI_|CSC_|WINDOWS_SIGN|AZURE_|GITHUB_TOKEN$|GH_TOKEN$)/i.test(
          key,
        ) && !/^CARGO_BUILD_TARGET$/i.test(key),
    ),
  );
}

function run(command, args, env, { capture = false } = {}) {
  const result = spawnSync(command, args, {
    cwd: root,
    env,
    encoding: "utf8",
    stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
    shell: false,
  });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(
      `${command} failed (${result.status ?? result.signal ?? "unknown"})${capture ? `: ${result.stderr}` : ""}`,
    );
  return capture === "stdout"
    ? result.stdout
    : capture
      ? `${result.stdout}${result.stderr}`
      : "";
}

export function verifyAdhocSignature(report) {
  if (!/^Signature=adhoc\s*$/m.test(report) || /^Authority=/m.test(report))
    throw new Error(
      "Expected a local ad-hoc application signature, not a distribution identity.",
    );
}

function main() {
  if (process.argv.length !== 2)
    throw new Error("Usage: node scripts/qa-desktop-build.mjs (no arguments)");
  if (!supported[`${process.platform}-${process.arch}`])
    throw new Error(
      `Unsupported local QA desktop host: ${process.platform}/${process.arch}`,
    );
  const env = qaEnvironment(process.env);
  // Keep the project-local npm install; no npx, no downloads or publish command here.
  if (process.platform === "win32")
    run("cmd.exe", ["/d", "/s", "/c", "npm run build"], env);
  else run("npm", ["run", "build"], env);
  const generated = JSON.parse(
    readFileSync(
      join(root, "src-tauri", "security.generated.conf.json"),
      "utf8",
    ),
  );
  const plan = qaDesktopPlan(process.platform, process.arch, generated);
  // Use Cargo's actual configured target location, including paths with spaces.
  const metadata = JSON.parse(
    run(
      "cargo",
      [
        "metadata",
        "--no-deps",
        "--format-version",
        "1",
        "--manifest-path",
        join(root, "src-tauri", "Cargo.toml"),
      ],
      env,
      { capture: "stdout" },
    ),
  );
  const bundleDir = join(
    metadata.target_directory,
    plan.target,
    "release",
    "bundle",
  );
  run(process.execPath, [tauriCli, ...plan.args], env);
  if (process.platform === "darwin") {
    const app = join(bundleDir, "macos", `${plan.config.productName}.app`);
    if (!statSync(app).isDirectory())
      throw new Error("Expected local macOS app bundle was not produced.");
    run(
      "/usr/bin/codesign",
      ["--verify", "--deep", "--strict", "--verbose=2", app],
      env,
    );
    verifyAdhocSignature(
      run("/usr/bin/codesign", ["--display", "--verbose=4", app], env, {
        capture: true,
      }),
    );
    console.log(`Verified local ad-hoc app (not notarized): ${app}`);
  } else console.log(`Local QA installers: ${bundleDir}`);
  console.log(
    "No release was published. This is a local QA build, not a distribution-signed release.",
  );
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
