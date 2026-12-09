"""CadQuery: Claude builds a flanged, bored disc as a solid, and its volume is read from a re-imported STEP file.

The tool builds a round flange (a disc with a central bore and a ring of bolt holes), exports it to STEP, imports the
STEP file again and reads the volume and mass from the re-imported solid. So the number comes from the exchange file
a CAD program would open, not from the objects in memory.
"""
import math
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))  # examples/stack
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # examples/stack/engineering
import shared  # noqa: E402

NAME = "engineering/cadquery"
OUT = Path(tempfile.mkdtemp(prefix="stack-engineering-cadquery-"))  # fresh each run, so runs never share files
STEEL_G_PER_MM3 = 0.00785  # 7850 kg/m³


def make_flange(outer_diameter: float, thickness: float, bore_diameter: float, bolt_circle_diameter: float,
                bolt_holes: int, bolt_hole_diameter: float) -> dict:
    """Build the flange, save it as STEP, re-import the file and report its volume and steel mass."""
    import cadquery as cq

    if not (0 < bore_diameter < bolt_circle_diameter - bolt_hole_diameter and bolt_circle_diameter + bolt_hole_diameter < outer_diameter
            and thickness > 0 and bolt_holes >= 1):
        raise ValueError("the bore, the bolt circle and the outer edge must nest without overlapping")
    flange = (cq.Workplane("XY").circle(outer_diameter / 2).extrude(thickness)
              .faces(">Z").workplane().hole(bore_diameter)
              .faces(">Z").workplane().polarArray(bolt_circle_diameter / 2, 0, 360, bolt_holes)
              .hole(bolt_hole_diameter))
    OUT.mkdir(exist_ok=True)
    path = OUT / "flange.step"
    cq.exporters.export(flange, str(path))
    back = cq.importers.importStep(str(path))  # measure the saved file, not the object in memory
    solid = back.val()
    volume = float(solid.Volume())
    return {"file": path.name, "valid": bool(solid.isValid()), "faces": len(back.faces().vals()),
            "volume_mm3": round(volume, 2), "mass_g": round(volume * STEEL_G_PER_MM3, 2)}


TOOL = shared.Tool(
    "make_flange",
    "Build a round flange (a disc with a central bore and a ring of evenly spaced bolt holes), save it as STEP, read "
    "the file back and report the solid's volume in mm³ and its mass in grams if made of steel. Sizes are in mm.",
    {"type": "object", "properties": {
        "outer_diameter": {"type": "number"}, "thickness": {"type": "number"}, "bore_diameter": {"type": "number"},
        "bolt_circle_diameter": {"type": "number"}, "bolt_holes": {"type": "integer"},
        "bolt_hole_diameter": {"type": "number"}},
     "required": ["outer_diameter", "thickness", "bore_diameter", "bolt_circle_diameter", "bolt_holes",
                  "bolt_hole_diameter"]},
    make_flange)


def expected_volume(od, t, bore, bcd, n, bolt) -> float:
    """Disc volume minus the bore and each bolt hole: pi/4 * t * (D² - d² - n*b²)."""
    return math.pi / 4 * t * (od ** 2 - bore ** 2 - n * bolt ** 2)


EXPECTED_MASS = expected_volume(100, 10, 30, 70, 6, 8) * STEEL_G_PER_MM3
TASK = ("Make a steel flange 100 mm across and 10 mm thick, with a 30 mm central bore and six 8 mm bolt holes evenly "
        "spaced on a 70 mm circle. What is its mass in grams?")


def check(r: shared.AgentResult) -> tuple[bool, str]:
    call = r.last("make_flange")
    if not call:
        return False, "make_flange was never called successfully"
    out = call.output
    want_v = expected_volume(100, 10, 30, 70, 6, 8)
    ok = (out["valid"] and shared.close(out["volume_mm3"], want_v, rel=1e-4)
          and shared.close(out["mass_g"], EXPECTED_MASS, rel=1e-3) and shared.number_in(r.text, EXPECTED_MASS))
    return ok, f"flange volume {out['volume_mm3']} mm³, mass {out['mass_g']} g, {out['faces']} faces"


def main() -> None:
    try:
        lib = make_flange(80, 5, 20, 50, 4, 6)
    except ImportError:
        return shared.checks.skip(NAME, "pip install -r requirements.txt into this folder's .venv")
    want = expected_volume(80, 5, 20, 50, 4, 6)
    ok = lib["valid"] and shared.close(lib["volume_mm3"], want, rel=1e-6)
    shared.finish(NAME, ok, f"80 mm flange re-imported from STEP, volume {lib['volume_mm3']} mm³ (expected {want:.2f})",
                  TASK, [TOOL], check)


if __name__ == "__main__":
    main()
