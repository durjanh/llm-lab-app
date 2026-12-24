"""Sets up the Genie lab (/genie) without the web server. Run it through ./tools/genie.sh, which starts PostgreSQL and
the embedding model first.

`setup` creates (or replaces) each space's read-only views, the row-level security under them and a login for each person,
which runs the model's SQL for them, under the same database lock the backend takes, with the tables that keep the
dashboards and an hour's answers, then loads the shop's policy documents into the vector database. A space whose
data is not loaded yet (the shop by ./tools/shop-data.sh, Northwind by ./tools/northwind.sh) is skipped with what to
run. Name one space to set up only that one. `status` says what is there. Both use the backend's own code and .env.
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from backend.app import cli  # noqa: E402
from backend.app.core.errors import ApiError  # noqa: E402
from backend.app.gateways.pg_pool import Pool  # noqa: E402
from backend.app.services.genie_boards import Boards  # noqa: E402
from backend.app.services.genie_cache import GenieCache  # noqa: E402
from backend.app.services.genie_db import GenieDb, GenieSqlError  # noqa: E402
from backend.app.services.genie_sizes import Sizes  # noqa: E402
from backend.app.services.genie_spaces import SPACES  # noqa: E402
from backend.app.settings import Settings  # noqa: E402


def size_line(size: dict[str, Any]) -> str:
    """How much data there is, on one line."""
    megabytes = (size["data_bytes"] + size["index_bytes"]) / 1024 ** 2
    ms = sum(t["count_ms"] for t in size["tables"])
    return f"{size['rows']:,} records in {len(size['tables'])} tables, {megabytes:,.0f} MB, counted in {ms:,.0f} ms"


def setup(dbs: dict[str, Any], docs: Any, cache: Any, boards: Any, sizes: Any) -> int:
    failed = 0
    boards.ensure()
    print(f"Dashboards: tables in schema {boards.schema}, each person's own kept apart by row-level security.")
    if cache.on:
        cache.ensure()
        print(f"Saved answers: table {cache.schema}.entries (kept for {cache.keep_s / 60:.0f} minutes).")
    for key, db in dbs.items():
        try:
            made = db.ensure()
        except GenieSqlError as exc:
            print(f"{key}: skipped. {exc}")
            failed += 1
            continue
        print(f"{key}: {len(made['views'])} views in schema {made['schema']}; {len(made['readers'])} read-only logins, "
              "one for each person, limited to their own rows.")
        try:
            print(f"{key}: {size_line(sizes.get(db.source, db.data_version(), fresh=True))}.")
        except ApiError as exc:  # everything else still works, and the page measures again
            print(f"{key}: size not measured: {exc}")
        if SPACES[key].documents:
            try:
                loaded = docs.add_samples(SPACES[key].document_set)
                print(f"{key}: policy documents, {loaded['documents']} loaded ({loaded['chunks']} chunks).")
            except Exception as exc:  # noqa: BLE001 - the data works without them; say what to run
                print(f"{key}: policy documents not loaded: {getattr(exc, 'message', exc)}. {cli.NO_EMBED_MODEL}")
    return 1 if failed == len(dbs) else 0


def status(dbs: dict[str, Any]) -> int:
    ready = 0
    for key, db in dbs.items():
        if not db.ready():
            print(f"{key}: views not set up. Run ./tools/genie.sh setup {key}.")
            continue
        try:
            tables = db.describe()["tables"]
        except GenieSqlError as exc:
            print(f"{key}: {exc}", file=sys.stderr)
            continue
        ready += 1
        print(f"{key}: " + ", ".join(f"{t['table']} ({t['rows']:,} rows)" for t in tables))
    return 0 if ready else 1


def main(argv: list[str], dbs: dict[str, Any] | None = None, docs: Any = None, cache: Any = None,
         boards: Any = None, sizes: Any = None) -> int:
    parser = argparse.ArgumentParser(prog="tools/genie.sh", description=__doc__)
    parser.add_argument("command", choices=("setup", "status"), nargs="?", default="setup")
    parser.add_argument("space", choices=(*SPACES, "all"), nargs="?", default="all")
    args = parser.parse_args(argv)
    settings = Settings.from_env()
    owner = Pool(settings.pgvector_url, 2)  # shared by everything below
    dbs = dbs or {k: GenieDb(settings.pgvector_url, d, owner=owner) for k, d in SPACES.items()}
    if args.space != "all":
        dbs = {args.space: dbs[args.space]}
    try:
        if args.command == "status":
            return cli.run(lambda: status(dbs))
        return cli.run(lambda: setup(
            dbs, docs or cli.vector_service(settings),
            cache or GenieCache(settings.pgvector_url, settings.genie_cache_s, pool=owner), boards or Boards(owner),
            sizes or Sizes(owner)))
    finally:
        for db in dbs.values():
            db.close()  # each closes its readers' connections, and the shared ones


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
