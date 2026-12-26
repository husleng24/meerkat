#!/usr/bin/env bash
set -euo pipefail

# This is the release path. Local test builds can still call electron-builder directly.
for name in CSC_LINK CSC_KEY_PASSWORD APPLE_API_KEY_P8 APPLE_API_KEY_ID APPLE_API_ISSUER; do
  if [[ -z "${!name:-}" ]]; then
    echo "缺少 ${name}，停止构建 macOS 发布包。" >&2
    exit 1
  fi
done

work=$(mktemp -d "$RUNNER_TEMP/meerkat-signing.XXXXXX")
mount="$work/image"
export APPLE_API_KEY="$work/AuthKey_${APPLE_API_KEY_ID}.p8"
cleanup() {
  rm -f "$APPLE_API_KEY"
  if [[ -d "$mount" ]]; then
    hdiutil detach "$mount" || true
    rmdir "$mount" || true
  fi
  rmdir "$work" || true
}
trap cleanup EXIT
(umask 077; printf '%s' "$APPLE_API_KEY_P8" | openssl base64 -d -A -out "$APPLE_API_KEY")
test -s "$APPLE_API_KEY"
unset APPLE_API_KEY_P8
pnpm exec electron-builder --mac --publish never -c.mac.notarize=true
unset CSC_LINK CSC_KEY_PASSWORD

version=$(node -p "require('./package.json').version")
for arch in arm64 x64; do
  dmg="release/Meerkat-$version-$arch.dmg"
  xcrun notarytool submit "$dmg" --key "$APPLE_API_KEY" \
    --key-id "$APPLE_API_KEY_ID" --issuer "$APPLE_API_ISSUER" --wait
  xcrun stapler staple "$dmg"
  xcrun stapler validate "$dmg"

  # Check exactly the application in the mounted release image.
  hdiutil attach "$dmg" -nobrowse -readonly -mountpoint "$mount"
  app="$mount/Meerkat.app"
  codesign --verify --strict --deep "$app"
  codesign -dv --verbose=4 "$app" 2>&1 | grep '^Authority=Developer ID Application:'
  xcrun stapler validate "$app"
  spctl --assess --type execute --verbose "$app"
  pnpm verify:packaged "$app" "$arch"
  hdiutil detach "$mount"
done
