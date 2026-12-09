"""strictdoc: Claude audits a requirements document written in StrictDoc's text format (.sdoc).

The example writes seven coffee machine requirements to an .sdoc file, with four Parent links, and reads the file with
StrictDoc's own parser. The library check also runs the `strictdoc export` command to JSON and counts the requirements
in that output, which is a second route to the same number. The tools answer from the parsed file.
"""
import json
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))  # examples/stack
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # examples/stack/engineering
import shared  # noqa: E402

NAME = "engineering/strictdoc"
OUT = Path(tempfile.mkdtemp(prefix="stack-engineering-strictdoc-"))  # fresh each run, so runs never share files
FILE = OUT / "coffee.sdoc"

# uid, text, parent uid or None
REQS = [
    ("SYS-001", "The machine shall brew a 200 ml cup in under 60 seconds.", None),
    ("SYS-002", "Water shall be heated to 92 C.", "SYS-001"),
    ("SYS-003", "The machine shall switch off after 10 minutes idle.", None),
    ("SW-001", "Software shall control the heater with a PID loop.", "SYS-002"),
    ("SW-002", "Software shall start an idle timer after each brew.", "SYS-003"),
    ("SW-003", "Software shall show errors on the display.", None),
    ("SW-004", "Software shall log every brew.", "SYS-001"),
]


def sdoc_text() -> str:
    """The .sdoc source. In StrictDoc the RELATIONS block comes after the STATEMENT."""
    parts = ["[DOCUMENT]\nTITLE: Coffee machine\n"]
    for uid, text, parent in REQS:
        rel = f"RELATIONS:\n- TYPE: Parent\n  VALUE: {parent}\n" if parent else ""
        parts.append(f"[REQUIREMENT]\nUID: {uid}\nSTATEMENT: >>>\n{text}\n<<<\n{rel}")
    return "\n".join(parts)


def read_doc():
    """Parse the .sdoc file with StrictDoc's reader."""
    from strictdoc.formats.sdoc.reader import SDReader
    return SDReader().read(FILE.read_text(encoding="utf-8"))


def parsed() -> dict:
    """uid -> {text, parents}, for every requirement in the file."""
    out = {}
    for n in read_doc().section_contents:
        if n.reserved_uid:
            out[n.reserved_uid] = {"text": (n.reserved_statement or "").strip(),
                                   "parents": [r.ref_uid for r in (n.relations or []) if r.ref_type == "Parent"]}
    return out


def export_json_count() -> int:
    """Run the `strictdoc export` command to JSON and count the REQUIREMENT nodes it wrote."""
    exe = Path(sys.executable).parent / "strictdoc"
    out = OUT / "export"
    subprocess.run([str(exe), "export", str(OUT), "--formats=json", "--output-dir", str(out)],
                   check=True, capture_output=True, timeout=120)
    data = json.loads((out / "json" / "index.json").read_text(encoding="utf-8"))
    return sum(1 for d in data["DOCUMENTS"] for n in d["NODES"] if n.get("_NODE_TYPE") == "REQUIREMENT")


def count_requirements(prefix: str = "") -> dict:
    """Count the requirements in the document whose UID starts with the prefix (empty for all), and list them."""
    ids = sorted(u for u in parsed() if u.startswith(prefix))
    return {"prefix": prefix, "count": len(ids), "uids": ids}


def without_parent(prefix: str) -> dict:
    """List the requirements whose UID starts with the prefix and that have no Parent relation."""
    ids = sorted(u for u, v in parsed().items() if u.startswith(prefix) and not v["parents"])
    return {"prefix": prefix, "without_parent": ids}


TOOLS = [
    shared.Tool("count_requirements", "Count the requirements in the StrictDoc document whose UID starts with a "
                "prefix such as SW or SYS (an empty prefix counts all) and list their UIDs.",
                {"type": "object", "properties": {"prefix": {"type": "string"}}}, count_requirements),
    shared.Tool("without_parent", "List the requirements with a UID prefix (for example SW) that have no Parent "
                "relation.",
                {"type": "object", "properties": {"prefix": {"type": "string"}}, "required": ["prefix"]},
                without_parent),
]

TASK = ("The coffee machine requirements are in a StrictDoc document. How many software requirements (UID starting "
        "SW) are there (write it as a digit), and which of them has no parent?")


def check(r: shared.AgentResult) -> tuple[bool, str]:
    a, b = r.last("count_requirements"), r.last("without_parent")
    if not a or not b:
        return False, "both tools must be called successfully"
    n = a.output["count"] if a.output["prefix"] == "SW" else -1
    ids = b.output["without_parent"]
    ok = n == 4 and ids == ["SW-003"] and shared.number_in(r.text, 4) and "SW-003" in r.text
    return ok, f"{n} SW requirements, with no parent: {ids}"


def main() -> None:
    try:
        import strictdoc  # noqa: F401
    except ImportError:
        return shared.checks.skip(NAME, "pip install -r requirements.txt into this folder's .venv")
    OUT.mkdir(exist_ok=True)
    FILE.write_text(sdoc_text(), encoding="utf-8")
    p = parsed()
    links = sum(len(v["parents"]) for v in p.values())
    exported = export_json_count()
    ok = len(p) == exported == len(REQS) == 7 and links == sum(1 for *_, par in REQS if par) == 4
    shared.finish(NAME, ok, f"{len(p)} requirements and {links} Parent links parsed; `strictdoc export` found "
                  f"{exported}", TASK, TOOLS, check)


if __name__ == "__main__":
    main()
