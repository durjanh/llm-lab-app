#!/usr/bin/env bash
# Loads Microsoft's Northwind Traders sample for Genie's second space (/genie), on a new machine or after a change,
# without the page. The file is downloaded once into generated/northwind/ (it is not in the repository) and only run
# when its SHA-256 matches the reviewed one. Every command is safe to run again and makes no paid calls.
#
#   ./tools/northwind.sh                      start PostgreSQL, download and load Northwind once, make Genie's views
#   ./tools/northwind.sh status               orders and lines, and how many are invented
#   ./tools/northwind.sh scale 1000000        add invented orders until there are this many order lines (0 removes
#                                             them); Ctrl+C stops it, the same command carries on
#   ./tools/northwind.sh load --concurrency 20 --rounds 5
#                                             run the benchmark queries many at once as Genie's reader: times and limits
#   ./tools/northwind.sh reload               load the file afresh (removes the invented orders)
set -euo pipefail
cd "$(dirname "$0")/.."
. tools/lib.sh

need_venv
PY=.venv/bin/python

case "${1:-setup}" in
  -h|--help) usage; exit 0 ;;
  setup)
    ./tools/vector-db.sh
    exec "$PY" tools/northwind.py setup ;;
  *) exec "$PY" tools/northwind.py "$@" ;;
esac
