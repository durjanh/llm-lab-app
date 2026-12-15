#!/usr/bin/env bash
# Builds, drops or measures the half-precision HNSW indexes of the vector database (halfvec: 2 bytes a number, about
# half the full index's size), without the page: the same code as the /vector-db page's index lab. Safe to run again:
# a built index is skipped, builds run one at a time and do not block searches. No paid calls.
#
#   ./tools/vector-index.sh                       start PostgreSQL, then build the half-precision indexes
#   ./tools/vector-index.sh build                 build them (skips any already built)
#   ./tools/vector-index.sh drop                  drop them
#   ./tools/vector-index.sh recall tickets        recall as ef_search rises, for one collection (needs the
#                                                 embedding model: ./tools/local-model.sh --embed)
set -euo pipefail
cd "$(dirname "$0")/.."
. tools/lib.sh

case "${1:-}" in
  -h|--help) usage; exit 0 ;;
esac
need_venv
PY=.venv/bin/python

case "${1:-}" in
  "")
    ./tools/vector-db.sh
    exec "$PY" tools/vector_index.py build ;;
  *) exec "$PY" tools/vector_index.py "$@" ;;
esac
