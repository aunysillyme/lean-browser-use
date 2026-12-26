#!/usr/bin/env bash
# Records docs/proof.gif from the saved benchmark, so every number is the program's own output.
# Needs asciinema and agg: brew install asciinema agg
set -euo pipefail
cd "$(dirname "$0")/.."
if [ "${1:-}" = take ]; then
  printf '\033[1;32m$\033[0m '
  sleep 0.5
  for word in node ' scripts' '/show-' 'bench.mjs'; do printf '%s' "$word"; sleep 0.15; done
  sleep 0.4
  printf '\n\n'
  BENCH_PAUSE=260 node scripts/show-bench.mjs
  printf '\n\033[1;32m$\033[0m '
  sleep 0.3
  exit 0
fi
asciinema rec --cols 72 --rows 20 --overwrite --command 'bash scripts/record-proof.sh take' proof/proof.cast
agg --theme 070b09,d9e8de,1b2420,ff6b6b,3df07a,e6c07b,6cb6ff,c792ea,56d4c0,d9e8de --font-size 20 --last-frame-duration 5 proof/proof.cast docs/proof.gif
