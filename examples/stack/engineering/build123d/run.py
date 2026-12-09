"""build123d: Claude makes an open-topped hollow box (a tray) by shelling a solid, and the STEP file is read back.

The tool builds a box, hollows it with an offset that removes the top face, exports STEP and STL, imports the STEP file
again and reads the volume and the surface area from the re-imported solid. Both are worked out by hand in the check.
"""
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))  # examples/stack
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # examples/stack/engineering
import shared  # noqa: E402

NAME = "engineering/build123d"
OUT = Path(tempfile.mkdtemp(prefix="stack-engineering-build123d-"))  # fresh each run, so runs never share files


def make_tray(length: float, width: float, height: float, wall: float) -> dict:
    """Build a box, shell it open at the top, save STEP and STL, re-import the STEP and measure it."""
    from build123d import Axis, Box, Compound, Face, Solid, export_step, export_stl, import_step, offset

    if not (length > 0 and width > 0 and height > 0 and 0 < wall < min(length, width, height) / 2):
        raise ValueError("sizes must be positive and the wall must be thinner than half of each side")
    box = Box(length, width, height)
    top = box.faces().sort_by(Axis.Z)[-1]
    tray = offset(box, amount=-wall, openings=top)
    OUT.mkdir(exist_ok=True)
    step, stl = OUT / "tray.step", OUT / "tray.stl"
    export_step(tray, str(step))
    export_stl(tray, str(stl))
    back = import_step(str(step))  # measure the saved file, not the object in memory
    solid = back.solids()[0] if isinstance(back, Compound) else back
    return {"files": [step.name, stl.name], "valid": bool(solid.is_valid), "faces": len(solid.faces()),
            "volume_mm3": round(float(solid.volume), 2), "surface_area_mm2": round(float(solid.area), 2)}


TOOL = shared.Tool(
    "make_tray",
    "Build an open-topped hollow box (a tray): a solid box of the given outside size, hollowed so every wall, and the "
    "floor, has the given thickness and the top is open. Saves STEP and STL, reads the STEP back and reports the "
    "material volume in mm³ and the total surface area in mm². Sizes are in mm.",
    {"type": "object", "properties": {
        "length": {"type": "number"}, "width": {"type": "number"}, "height": {"type": "number"},
        "wall": {"type": "number"}},
     "required": ["length", "width", "height", "wall"]},
    make_tray)


def expected(l, w, h, t) -> tuple[float, float]:
    """Material volume and surface area of the tray, from the outer box minus the cavity."""
    il, iw, ih = l - 2 * t, w - 2 * t, h - t  # the cavity has no top and a floor of thickness t
    volume = l * w * h - il * iw * ih
    # outside: sides, floor; top rim (annulus); inside: walls and floor
    area = (2 * (l + w) * h + l * w) + (l * w - il * iw) + (2 * (il + iw) * ih + il * iw)
    return volume, area


EXPECTED_VOLUME, EXPECTED_AREA = expected(60, 40, 30, 3)  # 22428 mm³
TASK = ("Make a 60 mm by 40 mm by 30 mm tray, open at the top, with 3 mm walls and floor. How much material does it "
        "hold, as a volume in cubic millimetres?")


def check(r: shared.AgentResult) -> tuple[bool, str]:
    call = r.last("make_tray")
    if not call:
        return False, "make_tray was never called successfully"
    out = call.output
    ok = (out["valid"] and shared.close(out["volume_mm3"], EXPECTED_VOLUME, rel=1e-4)
          and shared.close(out["surface_area_mm2"], EXPECTED_AREA, rel=1e-4) and shared.number_in(r.text, EXPECTED_VOLUME))
    return ok, f"tray volume {out['volume_mm3']} mm³, area {out['surface_area_mm2']} mm², {out['faces']} faces"


def main() -> None:
    try:
        lib = make_tray(50, 30, 20, 2)
    except ImportError:
        return shared.checks.skip(NAME, "pip install -r requirements.txt into this folder's .venv")
    vol, area = expected(50, 30, 20, 2)
    ok = lib["valid"] and shared.close(lib["volume_mm3"], vol, rel=1e-6) and shared.close(lib["surface_area_mm2"], area, rel=1e-6)
    shared.finish(NAME, ok, f"50x30x20 tray re-imported from STEP, volume {lib['volume_mm3']} mm³ (expected {vol:.2f}), "
                  f"area {lib['surface_area_mm2']} mm² (expected {area:.2f})", TASK, [TOOL], check)


if __name__ == "__main__":
    main()
