"""ezdxf: Claude draws a mounting plate as a DXF drawing, and the drawing is read back to check it.

The tool writes a rectangle outline and four corner holes to a DXF file with ezdxf, then opens the file again with
ezdxf and measures what is actually in it: the outline's size from its vertices and each hole's diameter. The net area
is worked out from those measurements, so a wrong drawing gives a wrong number.
"""
import math
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))  # examples/stack
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # examples/stack/engineering
import shared  # noqa: E402

NAME = "engineering/ezdxf"
OUT = Path(tempfile.mkdtemp(prefix="stack-engineering-ezdxf-"))  # fresh each run, so runs never share files


def draw_plate(width: float, height: float, hole_diameter: float, inset: float) -> dict:
    """Draw the plate, save it, read the file back and report what it holds."""
    import ezdxf

    if not (width > 0 and height > 0 and hole_diameter > 0 and inset > hole_diameter / 2):
        raise ValueError("sizes must be positive and each hole must sit fully inside the plate")
    doc = ezdxf.new("R2018", setup=True)
    doc.layers.add("OUTLINE", color=7)
    doc.layers.add("HOLES", color=1)
    msp = doc.modelspace()
    msp.add_lwpolyline([(0, 0), (width, 0), (width, height), (0, height)], close=True,
                       dxfattribs={"layer": "OUTLINE"})
    for x in (inset, width - inset):
        for y in (inset, height - inset):
            msp.add_circle((x, y), hole_diameter / 2, dxfattribs={"layer": "HOLES"})
    OUT.mkdir(exist_ok=True)
    path = OUT / "plate.dxf"
    doc.saveas(path)

    back = ezdxf.readfile(path).modelspace()  # measure the saved file, not the objects in memory
    outline = back.query("LWPOLYLINE[layer=='OUTLINE']").first
    xs, ys = zip(*[(p[0], p[1]) for p in outline.get_points()])
    holes = back.query("CIRCLE[layer=='HOLES']")
    w, h = max(xs) - min(xs), max(ys) - min(ys)
    net = w * h - sum(math.pi * c.dxf.radius ** 2 for c in holes)
    return {"file": path.name, "outline_mm": [round(float(w), 3), round(float(h), 3)], "holes": len(holes),
            "hole_diameters_mm": sorted({round(2 * c.dxf.radius, 3) for c in holes}), "net_area_mm2": round(float(net), 2)}


TOOL = shared.Tool(
    "draw_plate",
    "Draw a rectangular mounting plate with a hole near each corner and save it as a DXF file. The file is then read "
    "back and measured. Sizes are in millimetres; inset is the distance from each edge to a hole's centre.",
    {"type": "object", "properties": {
        "width": {"type": "number"}, "height": {"type": "number"},
        "hole_diameter": {"type": "number"}, "inset": {"type": "number"}},
     "required": ["width", "height", "hole_diameter", "inset"]},
    draw_plate)

EXPECTED = 120 * 80 - 4 * math.pi * 4 ** 2  # 9398.94 mm²
TASK = ("Draw a 120 mm by 80 mm mounting plate with four 8 mm holes, each centred 10 mm in from both edges at its "
        "corner. What is the plate's net area once the holes are cut?")


def check(r: shared.AgentResult) -> tuple[bool, str]:
    call = r.last("draw_plate")
    if not call:
        return False, "draw_plate was never called successfully"
    out = call.output
    ok = (out["outline_mm"] == [120, 80] and out["holes"] == 4 and out["hole_diameters_mm"] == [8]
          and shared.close(out["net_area_mm2"], EXPECTED) and shared.number_in(r.text, EXPECTED))
    return ok, f"drew {out['outline_mm']} mm with {out['holes']} holes, net {out['net_area_mm2']} mm²"


def main() -> None:
    try:
        lib = draw_plate(100, 50, 6, 8)
    except ImportError:
        return shared.checks.skip(NAME, "pip install -r requirements.txt into this folder's .venv")
    want = 100 * 50 - 4 * math.pi * 9
    ok = lib["holes"] == 4 and shared.close(lib["net_area_mm2"], want, rel=1e-6)
    shared.finish(NAME, ok, f"100x50 plate read back, net {lib['net_area_mm2']} mm² (expected {want:.2f})", TASK,
                  [TOOL], check)


if __name__ == "__main__":
    main()
