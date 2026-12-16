# Browser tests in a pinned container

The render screenshots (`packages/core/test/browser/__screenshots__/render_visual.test.ts/*-chromium-<platform>.png`) are committed. macOS references are made by hand; Linux references are made, and compared in CI, inside the image built here, so fonts and rasterization are the same everywhere.

```sh
pnpm test:browser:linux          # = bash tools/browser/run.sh test: all browser tests
pnpm test:browser:update-linux   # regenerates the *-linux.png references; review them, then commit
```

- Needs only Docker and bash. The image is built on first use and cached as `lilydeck-browser:<hash of Dockerfile and container.sh>`.
- The base image is pinned by digest and system packages come from a dated Debian snapshot (as in `tools/visual`). Playwright and pnpm versions are build arguments; keep `PLAYWRIGHT_VERSION` equal to `packages/core` `playwright`.
- The image is always `linux/amd64`, like CI runners (emulated on Apple Silicon).
- The repository is mounted read-only; the run works in a copy and only `update` writes back the new PNGs.
- `CI=true` is set in the image: a missing reference fails the run instead of skipping.
- Changing the Dockerfile (fonts, snapshot, versions) changes pixels: rebuild, run `update`, review the diff.
