#!/usr/bin/env bash
# Sets up the Genie lab (/genie) without the page, on a new machine or after changing its views: each space's read-only
# views, the row-level security under them, a login for each person that runs the model's SQL, the tables of dashboards
# and saved answers, a count of how much data there is, and the shop's policy documents. Safe to run again: the views,
# policies and logins are made afresh, dashboards are kept, and a document loaded twice replaces itself. It uses the
# lab's .env and the backend's own code, and makes no paid calls.
#
#   ./tools/genie.sh                   start PostgreSQL and the embedding model, then set up every space whose data is there
#   ./tools/genie.sh setup northwind   set up one space: shop or northwind
#   ./tools/genie.sh status            each space's views and how many rows each has
#
# The data comes first: ./tools/shop-data.sh (then generate 20000) for the shop, ./tools/northwind.sh for Northwind.
set -euo pipefail
cd "$(dirname "$0")/.."
. tools/lib.sh

need_venv
PY=.venv/bin/python

case "${1:-setup}" in
  -h|--help) usage; exit 0 ;;
  setup)
    shift || true
    ./tools/vector-db.sh
    ./tools/local-model.sh --embed || echo "No embedding model, so the policy documents are not loaded. Run ./tools/local-model.sh --embed, then ./tools/genie.sh again."
    exec "$PY" tools/genie.py setup "$@" ;;
  *) exec "$PY" tools/genie.py "$@" ;;
esac
