"""Builds, drops or measures the half-precision HNSW indexes of the vector database without the web server: the same
backend code the /vector-db page's index lab calls. Run it through ./tools/vector-index.sh.

A half-precision index (halfvec, 2 bytes a number instead of 4) sits beside each table's full index and is about half
its size. Building it is safe to run again (CREATE INDEX ... IF NOT EXISTS, CONCURRENTLY so searches and writes carry
on), one build at a time across the page and this script. It makes no model calls.
"""
from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from backend.app import cli  # noqa: E402
from backend.app.services.vectordb import VectorDbService  # noqa: E402
from backend.app.settings import Settings  # noqa: E402




def tables(status: dict) -> list[int]:
    """The vector lengths that have a table (chunks_768 is 768), from the database's status."""
    return [int(m.group(1)) for t in status.get("tables") or [] if (m := re.fullmatch(r"chunks_(\d+)", t["name"]))]


def size(n: int | None) -> str:
    return "none" if n is None else f"{n / 1024:,.0f} KB"


def main(argv: list[str] | None = None, svc: VectorDbService | None = None) -> int:
    """Runs one command. `svc` is for tests, which pass one built on fakes."""
    parser = argparse.ArgumentParser(prog="tools/vector-index.sh", description=__doc__.split("\n\n")[0])
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("build", help="build the half-precision index on every vector table (skips ones already built)")
    sub.add_parser("drop", help="drop the half-precision indexes")
    rec = sub.add_parser("recall", help="recall as ef_search rises, for one collection")
    rec.add_argument("collection")
    rec.add_argument("--k", type=int, default=5, choices=range(1, 21), metavar="K", help="top k (1 to 20; 5)")
    args = parser.parse_args(argv)

    def command() -> int:
        s = svc or cli.vector_service(Settings.from_env())
        if args.command == "recall":
            if not (s.embedder.model or "").strip():
                print("No embedding model is set: run ./tools/local-model.sh --embed and set LLM_LAB_LOCAL_EMBED_MODEL "
                      "in .env.", file=sys.stderr)
                return 1
            r = s.index_lab(args.collection, args.k)
            if r.get("busy"):
                print("Another recall measurement is running (the page or this script): try again when it ends.")
                return 1
            if not r["questions"]:
                print(f"No chunks in collection {args.collection} to measure: load it first (./tools/vector-samples.sh).")
                return 1
            print(f"{r['questions']} questions from {args.collection}, top {r['k']}. Exact answers at half and full "
                  f"precision agree {r['precision_overlap']:.0%}. Index sizes: full {size(r['sizes']['full'])}, "
                  f"half {size(r['sizes']['half'])}.")
            print(f"{'ef_search':>9}  {'full':>6}  {'half':>6}  rows returned (full / half)")
            for row in r["recall"]:
                half = f"{row['half']:.0%}" if "half" in row else "-"
                back = f"{row['full_returned']} / {row.get('half_returned', '-')}"
                print(f"{row['ef_search']:>9}  {row['full']:>6.0%}  {half:>6}  {back}")
            return 0
        status = s.store.status()
        if status.get("error"):  # the database is not running: say what to start, not a traceback
            print(status["error"], file=sys.stderr)
            return 1
        found = tables(status)
        if not found:
            print("No vector tables yet: load documents first (./tools/vector-samples.sh).")
            return 0
        for dims in found:
            if args.command == "drop":
                gone = s.store.drop_half_index(dims)
                print(f"chunks_{dims}: " + ("half-precision index dropped" if gone.get("dropped")
                                            else "a build is running; run this again when it ends"))
                continue
            r = s.store.build_half_index(dims)
            if r.get("busy"):
                print(f"chunks_{dims}: another build is running; run this again when it ends")
            elif r.get("error"):
                print(f"chunks_{dims}: {r['error']}")
            else:
                print(f"chunks_{dims}: half-precision index {size(r['bytes'])} (full {size(r['full_bytes'])})")
        return 0

    return cli.run(command)


if __name__ == "__main__":
    sys.exit(main())
