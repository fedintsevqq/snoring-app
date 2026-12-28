// A build-only support document. Never accept a settings/recording/diagnostics
// object as input: positional primitive slots cannot enumerate private fields.
export const SUPPORT_CAPSULE_FILE_NAME = "snorvox-support.json";
export const SUPPORT_CAPSULE_MAX_BYTES = 2 * 1024;

type ModelPresence = "bundled" | "not-bundled" | "unknown";

type SupportCapsule = {
  schemaVersion: 1;
  appVersion: string;
  buildRevision: string;
  platform: string;
  models: {
    astV62: ModelPresence;
    yamnetHead: ModelPresence;
    rhythmV72: ModelPresence;
  };
};

const versionPattern =
  /^(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})$/;

function appVersion(value: unknown): string {
  return typeof value === "string" &&
    value.length <= 29 &&
    versionPattern.exec(value)?.[0] === value
    ? value
    : "unknown";
}

function buildRevision(value: unknown): string {
  return typeof value === "string" &&
    value.length === 40 &&
    /^[0-9a-f]{40}$/.test(value)
    ? value
    : "unknown";
}

function platformName(value: unknown): string {
  switch (value) {
    case "macos":
    case "windows":
    case "linux":
    case "ios":
    case "android":
    case "web":
      return value;
    default:
      return "unknown";
  }
}

function presence(flag: unknown): ModelPresence {
  return flag === "1" ? "bundled" : flag === "0" ? "not-bundled" : "unknown";
}

function presenceFlag(value: unknown): string | undefined {
  return value === "bundled" ? "1" : value === "not-bundled" ? "0" : undefined;
}

export function buildSupportCapsule(
  version: unknown,
  revision: unknown,
  platform: unknown,
  astV62: unknown,
  yamnetHead: unknown,
  rhythmV72: unknown,
): string {
  const capsule: SupportCapsule = {
    schemaVersion: 1,
    appVersion: appVersion(version),
    buildRevision: buildRevision(revision),
    platform: platformName(platform),
    models: {
      astV62: presence(astV62),
      yamnetHead: presence(yamnetHead),
      rhythmV72: presence(rhythmV72),
    },
  };
  return JSON.stringify(capsule, null, 2);
}

export function currentSupportCapsule(platform: unknown): string {
  return buildSupportCapsule(
    process.env.NEXT_PUBLIC_SUPPORT_APP_VERSION,
    process.env.NEXT_PUBLIC_SUPPORT_BUILD_REVISION,
    platform,
    process.env.NEXT_PUBLIC_SNORE_AST_V62_PRESENT,
    process.env.NEXT_PUBLIC_SNORE_YAMNET_HEAD_PRESENT,
    process.env.NEXT_PUBLIC_SNORE_RHYTHM_V72_PRESENT,
  );
}

// Export the same immutable text shown in the preview, not a new snapshot.
// A runtime caller cannot bypass the strict schema by passing arbitrary JSON.
export function supportCapsuleBlob(preview: string): Blob {
  const invalid = () => new Error("Недопустимый паспорт версии.");
  if (
    typeof preview !== "string" ||
    preview.length > SUPPORT_CAPSULE_MAX_BYTES ||
    new TextEncoder().encode(preview).length > SUPPORT_CAPSULE_MAX_BYTES
  )
    throw invalid();
  try {
    // JSON.parse creates data properties only; exact canonical-byte comparison
    // rejects every extra key, duplicate key, differently ordered field, etc.
    const parsed: unknown = JSON.parse(preview);
    if (
      !parsed ||
      typeof parsed !== "object" ||
      !Object.hasOwn(parsed, "models")
    )
      throw invalid();
    const capsule = parsed as SupportCapsule;
    if (
      Object.keys(capsule).length !== 5 ||
      ![
        "schemaVersion",
        "appVersion",
        "buildRevision",
        "platform",
        "models",
      ].every((key) => Object.hasOwn(capsule, key)) ||
      !capsule.models ||
      typeof capsule.models !== "object" ||
      Object.keys(capsule.models).length !== 3 ||
      !["astV62", "yamnetHead", "rhythmV72"].every((key) =>
        Object.hasOwn(capsule.models, key),
      )
    )
      throw invalid();
    const canonical = buildSupportCapsule(
      capsule.appVersion,
      capsule.buildRevision,
      capsule.platform,
      presenceFlag(capsule.models.astV62),
      presenceFlag(capsule.models.yamnetHead),
      presenceFlag(capsule.models.rhythmV72),
    );
    if (canonical !== preview) throw invalid();
  } catch {
    throw invalid();
  }
  return new Blob([preview], { type: "application/json;charset=utf-8" });
}
