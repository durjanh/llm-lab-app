"""reqif: Claude asks questions of a ReqIF requirements file, read with the reqif package.

The example writes a small ReqIF file (seven coffee machine requirements, each with a Status attribute, and four
parent links), reads it back with `reqif`, and also writes it out again and re-reads it to check the round trip. The
tools answer from the parsed file: how many requirements have a given Status, and which have no parent.
"""
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))  # examples/stack
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # examples/stack/engineering
import shared  # noqa: E402

NAME = "engineering/reqif"
OUT = Path(tempfile.mkdtemp(prefix="stack-engineering-reqif-"))  # fresh each run, so runs never share files

# id, text, status
REQS = [
    ("SYS-001", "The machine shall brew a 200 ml cup in under 60 seconds.", "Approved"),
    ("SYS-002", "Water shall be heated to 92 C.", "Approved"),
    ("SYS-003", "The machine shall switch off after 10 minutes idle.", "Draft"),
    ("SW-001", "Software shall control the heater with a PID loop.", "Draft"),
    ("SW-002", "Software shall start an idle timer after each brew.", "Draft"),
    ("SW-003", "Software shall show errors on the display.", "Approved"),
    ("SW-004", "Software shall log every brew.", "Draft"),
]
LINKS = [("SYS-002", "SYS-001"), ("SW-001", "SYS-002"), ("SW-002", "SYS-003"), ("SW-004", "SYS-001")]  # child, parent


def reqif_xml() -> str:
    """The ReqIF 1.2 document for the data above, written by hand so the file is plain and readable."""
    objs = "".join(
        f'<SPEC-OBJECT IDENTIFIER="{i}" LAST-CHANGE="2026-12-08T09:00:00Z"><TYPE><SPEC-OBJECT-TYPE-REF>T-REQ'
        f'</SPEC-OBJECT-TYPE-REF></TYPE><VALUES>'
        f'<ATTRIBUTE-VALUE-STRING THE-VALUE="{t}"><DEFINITION><ATTRIBUTE-DEFINITION-STRING-REF>AD-TEXT'
        f'</ATTRIBUTE-DEFINITION-STRING-REF></DEFINITION></ATTRIBUTE-VALUE-STRING>'
        f'<ATTRIBUTE-VALUE-STRING THE-VALUE="{s}"><DEFINITION><ATTRIBUTE-DEFINITION-STRING-REF>AD-STATUS'
        f'</ATTRIBUTE-DEFINITION-STRING-REF></DEFINITION></ATTRIBUTE-VALUE-STRING></VALUES></SPEC-OBJECT>'
        for i, t, s in REQS)
    rels = "".join(
        f'<SPEC-RELATION IDENTIFIER="REL-{n}" LAST-CHANGE="2026-12-08T09:00:00Z"><TYPE><SPEC-RELATION-TYPE-REF>T-REL'
        f'</SPEC-RELATION-TYPE-REF></TYPE><SOURCE><SPEC-OBJECT-REF>{c}</SPEC-OBJECT-REF></SOURCE>'
        f'<TARGET><SPEC-OBJECT-REF>{p}</SPEC-OBJECT-REF></TARGET></SPEC-RELATION>'
        for n, (c, p) in enumerate(LINKS, 1))
    return f'''<?xml version="1.0" encoding="UTF-8"?>
<REQ-IF xmlns="http://www.omg.org/spec/ReqIF/20110401/reqif.xsd">
  <THE-HEADER><REQ-IF-HEADER IDENTIFIER="H-1"><CREATION-TIME>2026-12-08T09:00:00Z</CREATION-TIME>
    <REQ-IF-TOOL-ID>stack-example</REQ-IF-TOOL-ID><REQ-IF-VERSION>1.0</REQ-IF-VERSION>
    <SOURCE-TOOL-ID>stack-example</SOURCE-TOOL-ID><TITLE>Coffee machine</TITLE></REQ-IF-HEADER></THE-HEADER>
  <CORE-CONTENT><REQ-IF-CONTENT>
    <DATATYPES><DATATYPE-DEFINITION-STRING IDENTIFIER="DT-STR" LAST-CHANGE="2026-12-08T09:00:00Z" MAX-LENGTH="500"/>
    </DATATYPES>
    <SPEC-TYPES>
      <SPEC-OBJECT-TYPE IDENTIFIER="T-REQ" LAST-CHANGE="2026-12-08T09:00:00Z" LONG-NAME="Requirement"><SPEC-ATTRIBUTES>
        <ATTRIBUTE-DEFINITION-STRING IDENTIFIER="AD-TEXT" LAST-CHANGE="2026-12-08T09:00:00Z" LONG-NAME="Text">
          <TYPE><DATATYPE-DEFINITION-STRING-REF>DT-STR</DATATYPE-DEFINITION-STRING-REF></TYPE>
        </ATTRIBUTE-DEFINITION-STRING>
        <ATTRIBUTE-DEFINITION-STRING IDENTIFIER="AD-STATUS" LAST-CHANGE="2026-12-08T09:00:00Z" LONG-NAME="Status">
          <TYPE><DATATYPE-DEFINITION-STRING-REF>DT-STR</DATATYPE-DEFINITION-STRING-REF></TYPE>
        </ATTRIBUTE-DEFINITION-STRING></SPEC-ATTRIBUTES></SPEC-OBJECT-TYPE>
      <SPEC-RELATION-TYPE IDENTIFIER="T-REL" LAST-CHANGE="2026-12-08T09:00:00Z" LONG-NAME="Parent"/>
    </SPEC-TYPES>
    <SPEC-OBJECTS>{objs}</SPEC-OBJECTS>
    <SPEC-RELATIONS>{rels}</SPEC-RELATIONS>
  </REQ-IF-CONTENT></CORE-CONTENT>
</REQ-IF>
'''


def load(path: Path):
    """Parse a ReqIF file and return its bundle."""
    from reqif.parser import ReqIFParser
    return ReqIFParser.parse(str(path))


def _content(bundle):
    return bundle.core_content.req_if_content


def write_file() -> Path:
    OUT.mkdir(exist_ok=True)
    path = OUT / "coffee.reqif"
    path.write_text(reqif_xml(), encoding="utf-8")
    return path


def summary(bundle) -> dict:
    """Each requirement's Status, resolved through the attribute definition's long name, and its parents."""
    c = _content(bundle)
    names = {a.identifier: a.long_name for t in c.spec_types if hasattr(t, "attribute_definitions")
             for a in (t.attribute_definitions or [])}
    parents: dict[str, list[str]] = {}
    for r in c.spec_relations:
        parents.setdefault(r.source, []).append(r.target)
    out = {}
    for o in c.spec_objects:
        vals = {names.get(k, k): a.value for k, a in o.attribute_map.items()}
        out[o.identifier] = {"status": vals.get("Status"), "parents": parents.get(o.identifier, [])}
    return out


def count_by_status(status: str) -> dict:
    """Count the requirements whose Status attribute equals the given value, and list them."""
    s = summary(load(FILE))
    ids = sorted(i for i, v in s.items() if v["status"] == status)
    return {"status": status, "count": len(ids), "ids": ids, "total": len(s)}


def without_parent(prefix: str) -> dict:
    """List requirements whose id starts with the prefix and that have no parent link."""
    s = summary(load(FILE))
    ids = sorted(i for i, v in s.items() if i.startswith(prefix) and not v["parents"])
    return {"prefix": prefix, "without_parent": ids}


FILE = OUT / "coffee.reqif"

TOOLS = [
    shared.Tool("count_by_status", "Count the requirements in the ReqIF file whose Status attribute has a value "
                "(Draft or Approved) and list their ids.",
                {"type": "object", "properties": {"status": {"type": "string"}}, "required": ["status"]},
                count_by_status),
    shared.Tool("without_parent", "List the requirements with an id prefix (for example SW) that have no parent link.",
                {"type": "object", "properties": {"prefix": {"type": "string"}}, "required": ["prefix"]},
                without_parent),
]

TASK = ("The coffee machine requirements are in a ReqIF file. How many requirements are still in Draft status, and "
        "which software requirement (id starting SW) has no parent? Write the count as a digit.")


def check(r: shared.AgentResult) -> tuple[bool, str]:
    a, b = r.last("count_by_status"), r.last("without_parent")
    if not a or not b:
        return False, "both tools must be called successfully"
    n = a.output["count"] if a.output["status"].lower() == "draft" else -1
    ids = b.output["without_parent"]
    ok = n == 4 and ids == ["SW-003"] and (shared.number_in(r.text, 4) or "four" in r.text.lower()) and "SW-003" in r.text
    return ok, f"{n} Draft, software requirements with no parent: {ids}"


def main() -> None:
    try:
        import reqif  # noqa: F401
        from reqif.unparser import ReqIFUnparser
    except ImportError:
        return shared.checks.skip(NAME, "pip install -r requirements.txt into this folder's .venv")
    path = write_file()
    bundle = load(path)
    s = summary(bundle)
    again = OUT / "roundtrip.reqif"
    again.write_text(ReqIFUnparser.unparse(bundle), encoding="utf-8")
    s2 = summary(load(again))
    drafts = sum(1 for _, _, st in REQS if st == "Draft")  # counted from the source list, not the parsed file
    ok = (len(s) == 7 and sum(v["status"] == "Draft" for v in s.values()) == drafts == 4
          and sum(len(v["parents"]) for v in s.values()) == len(LINKS) and s2 == s)
    shared.finish(NAME, ok, f"{len(s)} requirements and {len(LINKS)} links parsed, {drafts} Draft, round trip equal",
                  TASK, TOOLS, check)


if __name__ == "__main__":
    main()
