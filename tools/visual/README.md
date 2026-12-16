# Visual regression harness

Turns a pptx into slide PNGs with LibreOffice inside Docker and compares them with committed baselines. It catches regressions in exported files; it does not prove they look right in PowerPoint.

> LibreOffice is not ground truth. It substitutes fonts and draws some effects differently from PowerPoint. A passing run means "looks the same as last time in LibreOffice". PowerPoint is checked by hand before each release (see `docs/spec/11-testing.md`).

## How it works

1. `soffice --headless --convert-to pdf` converts the pptx.
2. `pdftoppm` rasterizes each page to `slide-<N>.png` at the DPI from `visual.config`.
3. ImageMagick `compare` counts pixels that differ from `baseline/<name>/slide-<N>.png` by more than `FUZZ`. A slide fails when that fraction exceeds `TOLERANCE`. A page-count mismatch or a missing baseline also fails.

Everything, including the comparison, runs in the container, so results do not depend on the host.

## Commands

Needs only Docker and bash. The image is built on first use (several minutes) and cached under `lilydeck-visual:<hash of Dockerfile and container.sh>`.

```sh
pnpm test:visual                              # = bash tools/visual/run.sh compare
bash tools/visual/run.sh snapshot in.pptx out_dir   # out_dir/slide-<N>.png
bash tools/visual/run.sh compare [cases_dir]  # default: tools/visual/cases
bash tools/visual/run.sh update  [cases_dir]  # the only way baselines change
```

- `cases/<name>.pptx` is a deck to check; `baseline/<name>/slide-<N>.png` is its expected look.
- Failed slides leave `out/<name>/diff-<N>.png` (differing pixels in red) next to `out/<name>/actual/`. `out/` is gitignored.
- An empty cases directory passes with a notice.

## Updating baselines

1. Run `compare`, open the diff images, and decide whether the change is intended.
2. Run `update`. It prints `added`, `changed`, `unchanged` or `removed` per file.
3. Review `git diff --stat tools/visual/baseline` and commit the PNGs with the change that caused them.

Never edit baselines by hand or accept a diff without looking at it.

## Settings and pinning

- `visual.config` holds the single project-wide tolerance (`TOLERANCE`), per-pixel `FUZZ` and `DPI`. Changing `DPI` invalidates all baselines.
- The `Dockerfile` pins the base image by digest and installs packages from a dated snapshot of the Debian archive (`snapshot.debian.org`) with exact versions: LibreOffice 7.4.7, poppler 22.12.0, ImageMagick 6.9.11, Liberation 1.07.4, DejaVu 2.37, Carlito, Caladea. Bumping any of it changes pixels: rebuild, then `update`.
- The image is always built and run as `linux/amd64`. On Apple Silicon this runs under emulation and is slower, but renders the same as CI.
- Test fixtures must be self-made (see `docs/spec/11-testing.md`); never put third-party presentations in `cases/`.
