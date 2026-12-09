"""pythonocc: Claude drills a through-hole in a block, and the solid's volume and centre of mass are read from OCCT.

The tool builds a box, subtracts a cylinder with a boolean cut, and measures the result with OpenCascade's GProp
(volume and centre of mass). The hole is off-centre on purpose, so the centre of mass moves away from the middle of
the block; the check works both numbers out by hand.

pythonocc-core is conda-only, so this folder's .venv is a micromamba environment (see requirements.txt).
"""
import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))  # examples/stack
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # examples/stack/engineering
import shared  # noqa: E402

NAME = "engineering/pythonocc"
INSTALL = ("brew install micromamba, then from this folder: micromamba create -y -p ./.venv -c conda-forge python=3.12 "
           "pythonocc-core=8.0.1.2 && ./.venv/bin/python -m pip install anthropic==2.8.0")


def drill_block(length: float, width: float, height: float, hole_diameter: float, hole_x: float, hole_y: float) -> dict:
    """Cut a vertical through-hole in a block (one corner at the origin) and measure the solid with GProp."""
    from OCC.Core.BRepAlgoAPI import BRepAlgoAPI_Cut
    from OCC.Core.BRepCheck import BRepCheck_Analyzer
    from OCC.Core.BRepGProp import brepgprop
    from OCC.Core.BRepPrimAPI import BRepPrimAPI_MakeBox, BRepPrimAPI_MakeCylinder
    from OCC.Core.GProp import GProp_GProps
    from OCC.Core.gp import gp_Ax2, gp_Dir, gp_Pnt

    r = hole_diameter / 2
    if not (length > 0 and width > 0 and height > 0 and r > 0 and r <= hole_x <= length - r and r <= hole_y <= width - r):
        raise ValueError("sizes must be positive and the hole must sit fully inside the block")
    block = BRepPrimAPI_MakeBox(length, width, height).Shape()
    drill = BRepPrimAPI_MakeCylinder(gp_Ax2(gp_Pnt(hole_x, hole_y, -1), gp_Dir(0, 0, 1)), r, height + 2).Shape()
    part = BRepAlgoAPI_Cut(block, drill).Shape()
    props = GProp_GProps()
    brepgprop.VolumeProperties(part, props)
    c = props.CentreOfMass()
    return {"valid": bool(BRepCheck_Analyzer(part).IsValid()), "volume_mm3": round(float(props.Mass()), 2),
            "centre_of_mass_mm": [round(float(c.X()), 3), round(float(c.Y()), 3), round(float(c.Z()), 3)]}


TOOL = shared.Tool(
    "drill_block",
    "Make a rectangular block with one corner at the origin (length along X, width along Y, height along Z), drill a "
    "vertical through-hole at (hole_x, hole_y), and measure the result with OpenCascade: its volume in mm³ and its "
    "centre of mass in mm. Sizes are in mm.",
    {"type": "object", "properties": {
        "length": {"type": "number"}, "width": {"type": "number"}, "height": {"type": "number"},
        "hole_diameter": {"type": "number"}, "hole_x": {"type": "number"}, "hole_y": {"type": "number"}},
     "required": ["length", "width", "height", "hole_diameter", "hole_x", "hole_y"]},
    drill_block)


def expected(l, w, h, d, hx, hy) -> tuple[float, float, float]:
    """Volume and centre of mass x, y: the block less the hole, taking moments about the origin."""
    block, hole = l * w * h, math.pi * (d / 2) ** 2 * h
    v = block - hole
    return v, (block * l / 2 - hole * hx) / v, (block * w / 2 - hole * hy) / v


EXPECTED_V, EXPECTED_X, EXPECTED_Y = expected(40, 30, 20, 10, 10, 15)  # 22429.20 mm³, x 20.7 mm
TASK = ("Take a 40 mm by 30 mm by 20 mm block with a corner at the origin and drill a 10 mm through-hole along its "
        "height, centred 10 mm along the length and 15 mm along the width. What is the volume left, and how far "
        "along the length is the centre of mass?")


def check(r: shared.AgentResult) -> tuple[bool, str]:
    call = r.last("drill_block")
    if not call:
        return False, "drill_block was never called successfully"
    out = call.output
    x, y, _ = out["centre_of_mass_mm"]
    ok = (out["valid"] and shared.close(out["volume_mm3"], EXPECTED_V, rel=1e-4)
          and shared.close(x, EXPECTED_X, rel=1e-3) and shared.close(y, EXPECTED_Y, rel=1e-3)
          and shared.number_in(r.text, EXPECTED_V, rel=1e-3) and shared.number_in(r.text, EXPECTED_X, rel=0.005))
    return ok, f"volume {out['volume_mm3']} mm³, centre of mass x {x} mm"


def main() -> None:
    try:
        lib = drill_block(20, 20, 10, 4, 5, 10)
    except ImportError:
        return shared.checks.skip(NAME, INSTALL)
    v, x, y = expected(20, 20, 10, 4, 5, 10)
    cx, cy, cz = lib["centre_of_mass_mm"]
    ok = (lib["valid"] and shared.close(lib["volume_mm3"], v, rel=1e-6) and shared.close(cx, x, rel=1e-4)
          and shared.close(cy, y, rel=1e-4) and shared.close(cz, 5, rel=1e-4))
    shared.finish(NAME, ok, f"20x20x10 block, 4 mm hole: volume {lib['volume_mm3']} mm³ (expected {v:.2f}), "
                  f"centre of mass x {cx} (expected {x:.3f})", TASK, [TOOL], check)


if __name__ == "__main__":
    main()
