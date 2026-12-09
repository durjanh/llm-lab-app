#!/usr/bin/env bash
# Runs the tests with coverage, then checks that every line changed since BASE is covered by a test: 100% of the
# change, not of the whole repo (older code is brought up to that as it is touched). Uncommitted and new files count.
# It is tools/ci.py --coverage: an area whose files are unchanged since it last passed is skipped, and the coverage
# report kept from that pass is used for the gate (--all runs everything again).
#
#   ./tools/coverage.sh                  every area, changes against origin/main
#   ./tools/coverage.sh frontend         one area
#   BASE=HEAD ./tools/coverage.sh        only the changes not yet committed
#   ./tools/coverage.sh --report         also print each changed file's uncovered lines
#   ./tools/coverage.sh --all            run every test again, even where nothing changed
#
# Reports go to generated/coverage/ (ignored by git). It costs nothing: the tests use fake models.
set -euo pipefail
cd "$(dirname "$0")/.."
. tools/lib.sh
case "${1:-}" in -h|--help) usage; exit 0 ;; esac  # help works before anything is set up
need_venv
exec .venv/bin/python tools/ci.py --coverage --base "${BASE:-origin/main}" "$@"
