#!/usr/bin/env sh

set -eu

cd "$(dirname "$0")"

# Hide Cargo so `nsh package` copies the prebuilt runner instead of
# rebuilding a trimmed one with fat LTO (minutes, only a few MB smaller).
# Same app behavior for this TSX app; the prebuilt binary just ships every
# native feature.
PATH=$(printf '%s' "$PATH" | tr ':' '\n' | grep -v '/\.cargo/bin$' | paste -sd:)
export PATH

nsh package --target linux -o dist && \
    exec ./dist/Lax/Lax "$@"
