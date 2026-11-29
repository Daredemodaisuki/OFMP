#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")/../.."

case "$(uname -m)" in
  arm64|aarch64) host_arch=arm64 ;;
  x86_64) host_arch=x64 ;;
  *) echo "Unsupported host architecture" >&2; exit 1 ;;
esac
arch=${1:-$host_arch}
case "$arch" in
  arm64|x64) ;;
  *) echo "Expected arm64 or x64" >&2; exit 1 ;;
esac

system=$(uname -s)
if [ "$system" != Darwin ] && [ -z "${RCODESIGN:-}" ]; then
  echo "Set RCODESIGN to the path of rcodesign when building from Linux" >&2
  exit 1
fi
OFMP_USE_PREBUILT_GEOMETRY=${OFMP_USE_PREBUILT_GEOMETRY:-1} \
  node scripts/build/build-native-package.mjs darwin macos "$arch"
bundle="release/macos/OFMP-darwin-$arch/OFMP.app"
version=$(node -p 'require("./package.json").version')
archive="release/macos/OFMP-$version-macOS-$arch.zip"

if [ "$system" = Darwin ]; then
  codesign --force --deep --sign - "$bundle"
  codesign --verify --deep --strict "$bundle"
else
  "$RCODESIGN" sign "$bundle"
  # rcodesign's verify command rejects the empty CMS slot of an ad hoc
  # signature. Check that the signed bundle and a readable signature exist.
  test -s "$bundle/Contents/_CodeSignature/CodeResources"
  "$RCODESIGN" print-signature-info "$bundle/Contents/MacOS/OFMP" >/dev/null
fi
python3 scripts/build/zip-macos-bundle.py "$bundle" "$archive"
echo "macOS test archive: $archive"
