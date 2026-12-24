#!/usr/bin/env bash
# Builds dist/Guru-<version>.zip (macOS, Apple Silicon) on Linux, so a release never
# waits for one of GitHub's scarce macOS runners.
#
# Needs rcodesign (github.com/indygreg/apple-platform-rs) on the PATH, zip and unzip.
# Replaces node_modules with the macOS one: run it in CI or a throwaway checkout.
set -euo pipefail
cd "$(dirname "$0")/.."

[ "$(uname -s)" = Linux ] || { echo 'On a Mac, use: npm run dist' >&2; exit 1; }

version=$(node -p "require('./package.json').version")
name=$(node -p "require('./package.json').build.productName")

npm ci
npx electron-vite build

# The app ships node_modules, so take the packages npm would pick on an Apple Silicon Mac.
# Install scripts cannot run for another system; node-pty comes with a prebuilt binary.
npm ci --os=darwin --cpu=arm64 --ignore-scripts
modules=node_modules
test -f "$modules/@anthropic-ai/claude-agent-sdk-darwin-arm64/claude"
test -f "$modules/node-pty/prebuilds/darwin-arm64/pty.node"
chmod 755 "$modules/node-pty/prebuilds/darwin-arm64/spawn-helper"

npx electron-builder --mac dir --arm64 --publish never -c.npmRebuild=false

app="dist/mac-arm64/$name.app"
test -d "$app"

# electron-builder cannot sign on Linux, and Apple Silicon refuses to run unsigned code.
# Without a certificate rcodesign makes the same ad-hoc signature as `codesign -s -`.
entitlements=scripts/entitlements.mac.plist
args=(--entitlements-xml-file "$entitlements")
for helper in "$app"/Contents/Frameworks/*.app; do
  args+=(--entitlements-xml-file "Contents/Frameworks/$(basename "$helper"):$entitlements")
done
rcodesign sign "${args[@]}" "$app"

# -y keeps the symlinks inside the frameworks; following them would break the signature.
zip="$PWD/dist/$name-$version.zip"
rm -f "$zip"
(cd "$(dirname "$app")" && zip -qry "$zip" "$name.app")
echo "Built $zip"
