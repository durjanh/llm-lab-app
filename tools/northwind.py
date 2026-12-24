"""Loads Microsoft's Northwind Traders sample into the lab's PostgreSQL for Genie's second space (/genie), without the
web server, and scales it up for load tests. Run it through ./tools/northwind.sh, which starts PostgreSQL first.

`setup` downloads the file once into generated/northwind/ (it is not in the repository), checks its SHA-256 against the
reviewed one, loads it into the `northwind` schema if it is not there, and makes Genie's views and reader over it.
`scale N` adds invented orders until there are N order lines (0 removes them); a stopped run carries on. `load` runs
the space's benchmark queries many at once as Genie's reader and reports their times. `reload` loads the file afresh.
Every command is safe to run again, uses the backend's own code and the lab's .env, and makes no paid calls.
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from backend.app import cli  # noqa: E402
from backend.app.services import northwind as nw  # noqa: E402
from backend.app.services.genie_db import PERSON_AT_ONCE, GenieDb, GenieSqlError  # noqa: E402
from backend.app.services.genie_spaces import NORTHWIND  # noqa: E402
from backend.app.settings import Settings  # noqa: E402


def file_path(settings: Settings) -> Path:
    return settings.generated_dir / "northwind" / "northwind.sql"


def setup(settings: Settings, db: GenieDb, reload: bool = False) -> int:
    try:
        r = nw.load(settings.pgvector_url, file_path(settings), reload=reload)
        made = db.ensure()
    except (nw.NorthwindError, GenieSqlError) as exc:
        print(exc, file=sys.stderr)
        return 1
    print(f"Northwind {'loaded' if r['loaded'] else 'already loaded'}: {r['orders']:,} orders and {r['lines']:,} lines, "
          f"plus {r['extra_lines']:,} invented lines.")
    print(f"Genie's views: {len(made['views'])} in schema {made['schema']}, with a read-only login for each of {len(made['readers'])} people.")
    return 0


def status(settings: Settings) -> int:
    s = nw.status(settings.pgvector_url)
    if not s["loaded"]:
        print("Northwind is not loaded. Run ./tools/northwind.sh.")
        return 1
    print(f"Northwind: {s['orders']:,} orders and {s['lines']:,} lines, plus {s['extra_orders']:,} invented orders "
          f"with {s['extra_lines']:,} lines.")
    return 0


def scale(settings: Settings, lines: int) -> int:
    try:
        r = nw.scale(settings.pgvector_url, lines,
                     lambda done, total: print(f"\r{done:,} of {total:,} order lines", end="", flush=True))
    except nw.NorthwindError as exc:
        print(exc, file=sys.stderr)
        return 1
    print(f"\nNorthwind now has {r['lines'] + r['extra_lines']:,} order lines ({r['extra_lines']:,} invented).")
    return 0


def load(db: GenieDb, concurrency: int, rounds: int) -> int:
    queries = {b["question"]: b["sql"] for b in NORTHWIND.space["benchmarks"]}
    r = nw.load_test(lambda sql: db.run(sql, 500), queries, concurrency, rounds)
    print(f"{len(queries)} queries x {rounds} rounds, {concurrency} at once, in {r['seconds']} s:")
    if concurrency > PERSON_AT_ONCE:
        print(f"  (One person runs {PERSON_AT_ONCE} at a time, so these times include waiting for a turn.)")
    for name, q in r["queries"].items():
        line = (f"  {name}: median {q['median_ms']} ms, p95 {q['p95_ms']} ms, slowest {q['max_ms']} ms"
                if q["ok"] else f"  {name}: none finished")
        print(line + (f"; {q['failed']} failed: {'; '.join(q['errors'])}" if q["failed"] else ""))
    return 1 if any(q["failed"] for q in r["queries"].values()) else 0


def main(argv: list[str], db: GenieDb | None = None, settings: Settings | None = None) -> int:
    parser = argparse.ArgumentParser(prog="tools/northwind.sh", description=__doc__)
    sub = parser.add_subparsers(dest="command")
    sub.add_parser("setup")
    sub.add_parser("reload")
    sub.add_parser("status")
    p = sub.add_parser("scale")
    p.add_argument("lines", type=int)
    p = sub.add_parser("load")
    p.add_argument("--concurrency", type=int, default=10)
    p.add_argument("--rounds", type=int, default=3)
    args = parser.parse_args(argv)
    settings = settings or Settings.from_env()
    db = db or GenieDb(settings.pgvector_url, NORTHWIND)
    command = args.command or "setup"
    if command in ("setup", "reload"):
        return cli.run(lambda: setup(settings, db, reload=command == "reload"))
    if command == "status":
        return cli.run(lambda: status(settings))
    if command == "scale":
        return cli.run(lambda: scale(settings, args.lines))
    return cli.run(lambda: load(db, args.concurrency, args.rounds))


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
