#!/bin/bash
# Runs inside the image. Not meant to be called directly; see run.sh.
#   visual snapshot <in.pptx> <out_dir>   -> <out_dir>/slide-<N>.png
#   visual compare                        -> /cases vs /baseline, diffs into /out
#   visual update                         -> /cases into /baseline
# Settings arrive as environment variables: DPI, FUZZ, TOLERANCE.
set -euo pipefail

: "${DPI:?}" "${FUZZ:?}" "${TOLERANCE:?}"

do_snapshot() { # <pptx> <out_dir>
  local pptx=$1 out=$2 work
  work=$(mktemp -d)
  mkdir -p "$out"
  rm -f "$out"/slide-*.png
  # A fresh profile per conversion keeps runs independent of each other.
  soffice -env:UserInstallation="file://$work/profile" --headless --norestore \
    --convert-to pdf --outdir "$work" "$pptx" >"$work/soffice.log" 2>&1 \
    || { cat "$work/soffice.log" >&2; echo "error: LibreOffice failed on $pptx" >&2; return 1; }
  local pdf="$work/$(basename "${pptx%.*}").pdf"
  [ -f "$pdf" ] || { cat "$work/soffice.log" >&2; echo "error: no PDF produced for $pptx" >&2; return 1; }
  local pages n
  pages=$(pdfinfo "$pdf" | awk '/^Pages:/ {print $2}')
  for ((n = 1; n <= pages; n++)); do
    pdftoppm -r "$DPI" -f "$n" -l "$n" -png -singlefile "$pdf" "$out/slide-$n"
  done
  rm -rf "$work"
}

cases() { find /cases -maxdepth 1 -type f -name '*.pptx' | sort; }

pages_of() { find "$1" -maxdepth 1 -type f -name 'slide-*.png' 2>/dev/null | wc -l | tr -d ' '; }

do_compare() {
  local failed=0 total=0 file name actual base n
  mkdir -p /out
  while IFS= read -r file; do
    name=$(basename "${file%.pptx}")
    total=$((total + 1))
    actual=/out/$name/actual
    base=/baseline/$name
    rm -rf "/out/$name"
    mkdir -p "/out/$name"
    do_snapshot "$file" "$actual" || { failed=$((failed + 1)); continue; }
    if [ ! -d "$base" ] || [ "$(pages_of "$base")" = 0 ]; then
      echo "FAIL $name: no baseline. If the output is correct, run: run.sh update"
      failed=$((failed + 1)); continue
    fi
    local got want
    got=$(pages_of "$actual"); want=$(pages_of "$base")
    if [ "$got" != "$want" ]; then
      echo "FAIL $name: page count $got, baseline has $want"
      failed=$((failed + 1)); continue
    fi
    local case_failed=0
    for ((n = 1; n <= got; n++)); do
      local diff="/out/$name/diff-$n.png" ae px frac
      # compare exits 1 when images differ and 2 on error (e.g. size mismatch).
      ae=$(compare -metric AE -fuzz "$FUZZ" "$base/slide-$n.png" "$actual/slide-$n.png" "$diff" 2>&1) || true
      if ! [[ $ae =~ ^[0-9]+$ ]]; then
        echo "FAIL $name slide $n: cannot compare: $ae"
        case_failed=1; continue
      fi
      px=$(identify -format '%[fx:w*h]' "$base/slide-$n.png")
      frac=$(awk -v a="$ae" -v p="$px" 'BEGIN { printf "%.6f", a / p }')
      if awk -v f="$frac" -v t="$TOLERANCE" 'BEGIN { exit !(f > t) }'; then
        echo "FAIL $name slide $n: $ae px differ ($frac > $TOLERANCE); diff: out/$name/diff-$n.png"
        case_failed=1
      else
        rm -f "$diff"
        echo "ok   $name slide $n: $ae px differ ($frac)"
      fi
    done
    failed=$((failed + case_failed))
  done < <(cases)
  if [ "$total" = 0 ]; then echo "no .pptx cases found; nothing to compare"; exit 0; fi
  if [ "$failed" != 0 ]; then echo "$failed of $total cases failed"; exit 1; fi
  echo "all $total cases passed"
}

do_update() {
  local file name tmp n f
  while IFS= read -r file; do
    name=$(basename "${file%.pptx}")
    tmp=$(mktemp -d)
    do_snapshot "$file" "$tmp"
    mkdir -p "/baseline/$name"
    for f in "$tmp"/slide-*.png; do
      n=$(basename "$f")
      if [ ! -f "/baseline/$name/$n" ]; then echo "added     $name/$n"
      elif ! cmp -s "$f" "/baseline/$name/$n"; then echo "changed   $name/$n"
      else echo "unchanged $name/$n"; fi
      cp "$f" "/baseline/$name/$n"
    done
    for f in "/baseline/$name"/slide-*.png; do
      [ -f "$tmp/$(basename "$f")" ] || { echo "removed   $name/$(basename "$f")"; rm "$f"; }
    done
    rm -rf "$tmp"
  done < <(cases)
}

case "${1:-}" in
  snapshot) [ $# = 3 ] || { echo "usage: snapshot <in.pptx> <out_dir>" >&2; exit 2; }; do_snapshot "$2" "$3" ;;
  compare) do_compare ;;
  update) do_update ;;
  *) echo "usage: snapshot|compare|update" >&2; exit 2 ;;
esac
