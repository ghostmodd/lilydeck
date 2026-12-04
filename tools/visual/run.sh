#!/bin/bash
# Visual regression harness entry point. See README.md.
#   run.sh snapshot <in.pptx> <out_dir>
#   run.sh compare [cases_dir]      (default: tools/visual/cases)
#   run.sh update  [cases_dir]
set -euo pipefail

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
PLATFORM=linux/amd64 # fixed on purpose: identical rendering on every host

# shellcheck source=visual.config
source "$HERE/visual.config"

abs_dir() { (cd "$1" && pwd); }

sha() { if command -v sha256sum >/dev/null; then sha256sum; else shasum -a 256; fi; }

# The tag changes whenever the Dockerfile or the in-container script changes.
TAG="lilideck-visual:$(cat "$HERE/Dockerfile" "$HERE/container.sh" | sha | cut -c1-12)"

build() {
  if ! docker image inspect "$TAG" >/dev/null 2>&1; then
    echo "building $TAG (first run takes several minutes)..." >&2
    docker build --platform "$PLATFORM" -t "$TAG" "$HERE" >&2
  fi
}

# in_container <extra docker args...> -- <container args...>
in_container() {
  local args=()
  while [ "$1" != -- ]; do args+=("$1"); shift; done
  shift
  docker run --rm --platform "$PLATFORM" --user "$(id -u):$(id -g)" \
    -e DPI="$DPI" -e FUZZ="$FUZZ" -e TOLERANCE="$TOLERANCE" \
    ${args[@]+"${args[@]}"} "$TAG" "$@"
}

cmd=${1:-compare}
[ $# -gt 0 ] && shift

case "$cmd" in
  snapshot)
    [ $# = 2 ] || { echo "usage: run.sh snapshot <in.pptx> <out_dir>" >&2; exit 2; }
    [ -f "$1" ] || { echo "error: $1 not found" >&2; exit 2; }
    mkdir -p "$2"
    build
    in_container -v "$(abs_dir "$(dirname "$1")"):/in:ro" -v "$(abs_dir "$2"):/snap" -- \
      snapshot "/in/$(basename "$1")" /snap
    ;;
  compare | update)
    cases=${1:-$HERE/cases}
    [ -d "$cases" ] || { echo "error: $cases is not a directory" >&2; exit 2; }
    mkdir -p "$HERE/baseline" "$HERE/out"
    build
    mode=ro; [ "$cmd" = update ] && mode=rw
    in_container -v "$(abs_dir "$cases"):/cases:ro" -v "$HERE/baseline:/baseline:$mode" \
      -v "$HERE/out:/out" -- "$cmd"
    ;;
  *)
    echo "usage: run.sh snapshot <in.pptx> <out_dir> | compare [cases_dir] | update [cases_dir]" >&2
    exit 2
    ;;
esac
