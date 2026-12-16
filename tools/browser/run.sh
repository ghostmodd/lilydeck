#!/bin/bash
# Browser tests in a pinned Linux container. See README.md.
#   run.sh test     all browser tests, Linux references compared
#   run.sh update   regenerate the Linux render references (the only way they change)
set -euo pipefail

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
REPO=$(cd "$HERE/../.." && pwd)
PLATFORM=linux/amd64 # fixed on purpose: identical rendering on every host
SHOTS="$REPO/packages/core/test/browser/__screenshots__/render_visual.test.ts"

sha() { if command -v sha256sum >/dev/null; then sha256sum; else shasum -a 256; fi; }
TAG="lilydeck-browser:$(cat "$HERE/Dockerfile" "$HERE/container.sh" | sha | cut -c1-12)"

if ! docker image inspect "$TAG" >/dev/null 2>&1; then
  echo "building $TAG (first run takes several minutes)..." >&2
  docker build --platform "$PLATFORM" -t "$TAG" "$HERE" >&2
fi

mkdir -p "$REPO/packages/core/.vitest/pnpm-store" "$SHOTS"
args=(--rm --platform "$PLATFORM" --user "$(id -u):$(id -g)"
  -v "$REPO:/repo:ro" -v "$REPO/packages/core/.vitest/pnpm-store:/pnpm-store")

case "${1:-test}" in
  test) docker run "${args[@]}" "$TAG" test ;;
  update) docker run "${args[@]}" -v "$SHOTS:/out" "$TAG" update ;;
  *) echo "usage: run.sh test | update" >&2; exit 2 ;;
esac
