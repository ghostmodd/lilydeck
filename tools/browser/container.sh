#!/bin/bash
# Runs inside the image. The repository is mounted read-only at /repo; work happens in a copy.
#   browser-tests test     all browser tests; missing references fail (CI=true)
#   browser-tests update   regenerate render references, copy the new *-linux.png to /out
set -euo pipefail

mode=${1:-test}
work=/tmp/work
mkdir -p "$work"
tar -C /repo \
  --exclude=./node_modules --exclude='*/node_modules' --exclude=./.git --exclude='*/dist' \
  --exclude='*/.vitest' --exclude=./.omc --exclude=./.claude --exclude=./.svelte-kit \
  -cf - . | tar -C "$work" -xf -
cd "$work"

pnpm config set store-dir /pnpm-store >/dev/null
pnpm install --frozen-lockfile --filter 'lilydeck...' >&2
cd packages/core

case "$mode" in
  test)
    pnpm exec vitest run --project browser
    ;;
  update)
    pnpm exec vitest run --project browser test/browser/render_visual.test.ts -u
    mkdir -p /out
    cp test/browser/__screenshots__/render_visual.test.ts/*-chromium-linux.png /out/
    ;;
  *)
    echo "usage: browser-tests test | update" >&2
    exit 2
    ;;
esac
