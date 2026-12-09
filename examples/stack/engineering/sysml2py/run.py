"""sysml2py: Claude totals the mass of a drone described as a SysML v2 text model.

The example builds a small SysML v2 package with sysml2py's builders (a Drone part made of seven parts, each with a
`mass` attribute, one given in kilograms and the rest in grams), writes it to a .sysml file, and reads the file back
with `read_model`. The tools work on what was read back: they list the parts and add up the masses in grams. sysml2py
parses structure but does not evaluate values, so the number and unit are taken from each attribute's text.
"""
import re
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))  # examples/stack
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # examples/stack/engineering
import shared  # noqa: E402

NAME = "engineering/sysml2py"
OUT = Path(tempfile.mkdtemp(prefix="stack-engineering-sysml2py-"))  # fresh each run, so runs never share files
FILE = OUT / "drone.sysml"

# part, mass, unit
PARTS = [("Frame", 450, "g"), ("Battery", 0.21, "kg"), ("MotorFrontLeft", 60, "g"), ("MotorFrontRight", 60, "g"),
         ("MotorRearLeft", 60, "g"), ("MotorRearRight", 60, "g"), ("Controller", 25, "g")]
TO_GRAMS = {"g": 1.0, "kg": 1000.0}
VALUE = re.compile(r"=\s*([-+]?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?)\s*\[\s*(\w+)\s*\]")


def write_model() -> str:
    """Build the SysML v2 package with sysml2py's builders and save it as text."""
    from sysml2py import Attribute, PackageBuilder, Part

    drone = Part("Drone")
    for name, mass, unit in PARTS:
        part = Part(name)
        part.add(Attribute("mass", value=mass, unit=unit))
        drone.add(part)
    pkg = PackageBuilder("DroneModel")
    pkg.add(drone)
    text = pkg.dump()
    OUT.mkdir(exist_ok=True)
    FILE.write_text(text, encoding="utf-8")
    return text


def read_parts() -> list[dict]:
    """Read the .sysml file and return each part that has a mass attribute, with its mass in grams."""
    from sysml2py import read_model

    model = read_model(FILE)
    found = []
    for top in model.children:
        for node in top.walk():
            if node.kind != "part":
                continue
            for child in node.children:
                if child.kind == "attribute" and child.name == "mass":
                    m = VALUE.search(child.raw_text)
                    if m:
                        found.append({"part": node.name, "mass": float(m[1]), "unit": m[2],
                                      "grams": float(m[1]) * TO_GRAMS[m[2]]})
    return found


def list_parts() -> dict:
    """List every part in the model that has a mass, with the mass and unit as written in the model."""
    parts = read_parts()
    return {"count": len(parts), "parts": [{k: p[k] for k in ("part", "mass", "unit")} for p in parts]}


def total_mass() -> dict:
    """Add up the masses of all parts in the model, converting kilograms to grams."""
    parts = read_parts()
    return {"parts_counted": len(parts), "total_grams": round(sum(p["grams"] for p in parts), 3)}


TOOLS = [
    shared.Tool("list_parts", "List the parts in the SysML v2 drone model that have a mass attribute, with each mass "
                "and the unit it was written in.", {"type": "object", "properties": {}}, list_parts),
    shared.Tool("total_mass", "Add up the mass of all parts in the SysML v2 drone model, converting units. Returns "
                "the total in grams.", {"type": "object", "properties": {}}, total_mass),
]

EXPECTED = 450 + 210 + 4 * 60 + 25  # 925 g: the battery's 0.21 kg is 210 g
TASK = "What is the total mass of the drone in the SysML model, in grams, and how many parts were counted?"


def check(r: shared.AgentResult) -> tuple[bool, str]:
    call = r.last("total_mass")
    if not call:
        return False, "total_mass was never called successfully"
    out = call.output
    ok = (shared.close(out["total_grams"], EXPECTED, rel=1e-6) and out["parts_counted"] == 7
          and shared.number_in(r.text, EXPECTED))
    return ok, f"{out['parts_counted']} parts, total {out['total_grams']} g"


def main() -> None:
    try:
        text = write_model()
    except ImportError:
        return shared.checks.skip(NAME, "pip install -r requirements.txt into this folder's .venv")
    parts = read_parts()
    total = sum(p["grams"] for p in parts)
    ok = len(parts) == 7 and shared.close(total, EXPECTED, rel=1e-6) and "package DroneModel" in text
    shared.finish(NAME, ok, f"{len(parts)} parts read back from the .sysml file, total {total:g} g "
                  f"(hand sum {EXPECTED} g)", TASK, TOOLS, check)


if __name__ == "__main__":
    main()
