#!/usr/bin/env sh

set -eu

cd "$(dirname "$0")"

#exec nsh run "$@"

nsh package --target linux -o dist && \
    ./dist/Lax/Lax
