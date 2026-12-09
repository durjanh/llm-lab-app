"""doorstop: Claude audits a requirements tree kept as YAML files in a git folder, read with Doorstop's Python API.

The example builds a tree of two documents, SYS (system requirements) and SW (software requirements, children of SYS)
holding seven coffee machine requirements and four parent links. Doorstop needs a version-control working copy, so the
tree is created in a fresh temp folder that is set up with `git init`. The tools read the tree back from disk.
"""
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))  # examples/stack
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # examples/stack/engineering
import shared  # noqa: E402

NAME = "engineering/doorstop"
ROOT = Path(tempfile.mkdtemp(prefix="stack-engineering-doorstop-")).resolve()  # fresh each run; resolved: macOS /var is a symlink

# (document, text, parent number in the document above it, or None); numbers count within each document from 1
SYS = [("The machine shall brew a 200 ml cup in under 60 seconds.", None),
       ("Water shall be heated to 92 C.", 1),
       ("The machine shall switch off after 10 minutes idle.", None)]
SW = [("Software shall control the heater with a PID loop.", 2),
      ("Software shall start an idle timer after each brew.", 3),
      ("Software shall show errors on the display.", None),
      ("Software shall log every brew.", 1)]


def build_tree():
    """Create the tree on disk in a clean git folder, and return it read back from the files."""
    import doorstop

    if ROOT.exists():
        shutil.rmtree(ROOT)
    ROOT.mkdir(parents=True)
    subprocess.run(["git", "init", "-q", str(ROOT)], check=True)
    os.chdir(ROOT)  # Doorstop asks git about each file from the current folder
    top = subprocess.run(["git", "rev-parse", "--show-toplevel"], capture_output=True, text=True, check=True).stdout
    if Path(top.strip()).resolve() != ROOT:  # never let Doorstop write or `git add` in any other repository
        raise RuntimeError(f"expected the git root to be {ROOT}, got {top.strip()}")
    tree = doorstop.build(cwd=str(ROOT), root=str(ROOT))
    sys_doc = tree.create_document(str(ROOT / "reqs" / "sys"), "SYS")
    sw_doc = tree.create_document(str(ROOT / "reqs" / "sw"), "SW", parent="SYS")
    for doc, rows in ((sys_doc, SYS), (sw_doc, SW)):
        for text, parent in rows:
            item = doc.add_item()
            item.text = text
            if parent:
                item.link(f"SYS{parent:03d}")
            item.save()
    return doorstop.build(cwd=str(ROOT), root=str(ROOT))


def tree_summary() -> dict:
    """Re-read the tree from disk: item count per document, whether Doorstop's own validation passes, links."""
    import doorstop

    os.chdir(ROOT)
    tree = doorstop.build(cwd=str(ROOT), root=str(ROOT))
    docs = {str(d.prefix): [i for i in d if i.active] for d in tree}
    return {"valid": bool(tree.validate()), "items_per_document": {p: len(v) for p, v in docs.items()},
            "total": sum(len(v) for v in docs.values()),
            "links": {str(i.uid): [str(u) for u in i.links] for v in docs.values() for i in v}}


def unlinked_items(prefix: str) -> dict:
    """List the items of one document (for example SW) that have no link to a parent item."""
    s = tree_summary()
    ids = sorted(u for u, links in s["links"].items() if u.startswith(prefix) and not links)
    return {"document": prefix, "items_without_parent": ids}


TOOLS = [
    shared.Tool("tree_summary", "Read the Doorstop requirements tree: whether validation passes, how many items each "
                "document holds, the total, and each item's parent links.",
                {"type": "object", "properties": {}}, tree_summary),
    shared.Tool("unlinked_items", "List the items of a Doorstop document, named by prefix such as SW, that have no "
                "link to a parent item.",
                {"type": "object", "properties": {"prefix": {"type": "string"}}, "required": ["prefix"]},
                unlinked_items),
]

TASK = ("The coffee machine requirements are in a Doorstop tree. How many requirements are there in total (write it "
        "as a digit), and which software requirement (document SW) has no parent link?")


def check(r: shared.AgentResult) -> tuple[bool, str]:
    a, b = r.last("tree_summary"), r.last("unlinked_items")
    if not a or not b:
        return False, "both tools must be called successfully"
    ids = b.output["items_without_parent"]
    ok = a.output["total"] == 7 and ids == ["SW003"] and shared.number_in(r.text, 7) and "SW003" in r.text.replace("-", "")
    return ok, f"{a.output['total']} items, software items with no parent: {ids}"


def main() -> None:
    try:
        import doorstop  # noqa: F401
    except ImportError:
        return shared.checks.skip(NAME, "pip install -r requirements.txt into this folder's .venv")
    if not shared.have("git"):
        return shared.checks.skip(NAME, "install git: Doorstop needs a version-control working copy")
    build_tree()
    s = tree_summary()
    linked = sum(1 for _, p in SYS + SW if p)  # counted from the source lists
    ok = (s["valid"] and s["total"] == len(SYS) + len(SW) == 7 and s["items_per_document"] == {"SYS": 3, "SW": 4}
          and sum(len(v) for v in s["links"].values()) == linked == 4)
    shared.finish(NAME, ok, f"tree of {s['total']} items and {linked} links re-read from disk, validation "
                  f"{'passes' if s['valid'] else 'fails'}", TASK, TOOLS, check)


if __name__ == "__main__":
    main()
