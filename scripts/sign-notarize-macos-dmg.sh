#!/usr/bin/env bash
set -euo pipefail

rust_target="${1:?Pass a supported Rust macOS target triple}"
case "$rust_target" in
  aarch64-apple-darwin | x86_64-apple-darwin) ;;
  *) echo "Unsupported macOS target: $rust_target" >&2; exit 2 ;;
esac

for name in APPLE_SIGNING_IDENTITY APPLE_ID APPLE_PASSWORD APPLE_TEAM_ID; do
  if [[ -z "${!name:-}" ]]; then
    echo "Required environment variable is missing: $name" >&2
    exit 2
  fi
done

app_dir="src-tauri/target/${rust_target}/release/bundle/macos"
dmg_dir="src-tauri/target/${rust_target}/release/bundle/dmg"
shopt -s nullglob
apps=("${app_dir}"/*.app)
images=("${dmg_dir}"/*.dmg)
(( ${#apps[@]} > 0 )) || { echo "No macOS app bundle was produced in ${app_dir}" >&2; exit 1; }
(( ${#images[@]} > 0 )) || { echo "No DMG was produced in ${dmg_dir}" >&2; exit 1; }

for app in "${apps[@]}"; do
  echo "Verifying signed and notarized app: ${app}"
  codesign --verify --deep --strict --verbose=2 "$app"
  spctl --assess --type execute --verbose=4 "$app"
  xcrun stapler validate "$app"
done

for image in "${images[@]}"; do
  echo "Signing disk image: ${image}"
  codesign --force --sign "$APPLE_SIGNING_IDENTITY" --timestamp "$image"
  codesign --verify --verbose=2 "$image"

  echo "Submitting disk image to Apple notarization: ${image}"
  xcrun notarytool submit "$image" \
    --apple-id "$APPLE_ID" \
    --password "$APPLE_PASSWORD" \
    --team-id "$APPLE_TEAM_ID" \
    --wait
  xcrun stapler staple "$image"
  xcrun stapler validate "$image"
  hdiutil verify "$image"
done
