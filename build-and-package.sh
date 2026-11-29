#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")"
if [ "$(uname -s)" = Darwin ]; then
  exec sh scripts/build/package-macos.sh "$@"
fi
exec node scripts/build/build-native-package.mjs
