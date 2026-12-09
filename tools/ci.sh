#!/usr/bin/env bash
# The lab's CI from the command line: the same checks GitHub Actions runs, for you or a coding agent.
# Each area (backend, frontend, stack) runs only when its files changed since it last passed; the rest are skipped.
#
#   ./tools/ci.sh                         the areas that changed since they last passed
#   ./tools/ci.sh --since origin/main     only the areas this branch changes, as a pull request's CI does
#   ./tools/ci.sh --all                   every area, ignoring what passed before
#   ./tools/ci.sh --coverage              also gate on every changed line being covered (see tools/coverage.sh)
#   ./tools/ci.sh --list                  say what would run and why, and run nothing
#   ./tools/ci.sh frontend                just the areas named
#
# What passed is kept in generated/ci-cache/ (ignored by git). It costs nothing: the tests use fake models.
set -euo pipefail
cd "$(dirname "$0")/.."
. tools/lib.sh
case "${1:-}" in -h|--help) usage; exit 0 ;; esac  # help works before anything is set up
need_venv
exec .venv/bin/python tools/ci.py "$@"
