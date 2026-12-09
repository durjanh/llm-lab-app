"""kiutils: Claude generates a KiCad pin-header footprint, and the saved .kicad_mod file is read back to check it.

The tool builds a single-row through-hole header with kiutils, writes it to a .kicad_mod file, loads that file again
and measures what it holds: the pad count, the pitch between neighbouring pads and the span from first to last pad.
"""
import math
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))  # examples/stack
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # examples/stack/engineering
import shared  # noqa: E402

NAME = "engineering/kiutils"
OUT = Path(tempfile.mkdtemp(prefix="stack-engineering-kiutils-"))  # fresh each run, so runs never share files


def make_header(pins: int, pitch_mm: float) -> dict:
    """Build a one-row header footprint, save it, load the file again and measure the pads."""
    from kiutils.footprint import DrillDefinition, Footprint, Pad
    from kiutils.items.common import Position

    if not (1 <= pins <= 100 and pitch_mm > 0):
        raise ValueError("pins must be 1 to 100 and pitch must be positive")
    fp = Footprint.create_new(f"Header_1x{pins:02d}_P{pitch_mm}mm", f"Header_1x{pins:02d}", "through_hole")
    fp.layer = "F.Cu"
    for i in range(pins):
        fp.pads.append(Pad(number=str(i + 1), type="thru_hole", shape="circle", position=Position(0, i * pitch_mm),
                           size=Position(1.7, 1.7), drill=DrillDefinition(diameter=1.0), layers=["*.Cu", "*.Mask"]))
    OUT.mkdir(exist_ok=True)
    path = OUT / "header.kicad_mod"
    fp.to_file(str(path))

    back = Footprint.from_file(str(path))  # measure the saved file, not the objects in memory
    ys = [p.position.Y for p in back.pads]
    gaps = sorted({round(b - a, 4) for a, b in zip(ys, ys[1:])})
    return {"file": path.name, "name": back.libId, "pads": len(back.pads), "pitch_mm": float(gaps[0]) if gaps else 0.0,
            "pitch_is_even": len(gaps) <= 1, "span_mm": round(float(max(ys) - min(ys)), 4),
            "drill_mm": float(back.pads[0].drill.diameter)}


TOOL = shared.Tool(
    "make_header",
    "Generate a KiCad footprint for a single-row through-hole pin header and save it as a .kicad_mod file. The file is "
    "then loaded again and measured. Pitch is the centre-to-centre distance between pins in millimetres.",
    {"type": "object", "properties": {"pins": {"type": "integer"}, "pitch_mm": {"type": "number"}},
     "required": ["pins", "pitch_mm"]},
    make_header)

EXPECTED = 7 * 2.54  # 17.78 mm
TASK = ("Make a KiCad footprint for a single-row 8-pin header with the standard 2.54 mm pitch. How far is it from the "
        "centre of pin 1 to the centre of pin 8?")


def check(r: shared.AgentResult) -> tuple[bool, str]:
    call = r.last("make_header")
    if not call:
        return False, "make_header was never called successfully"
    out = call.output
    ok = (out["pads"] == 8 and out["pitch_is_even"] and shared.close(out["pitch_mm"], 2.54, rel=1e-6)
          and shared.close(out["span_mm"], EXPECTED, rel=1e-6) and shared.number_in(r.text, EXPECTED))
    return ok, f"{out['pads']} pads at {out['pitch_mm']} mm, span {out['span_mm']} mm"


def main() -> None:
    try:
        lib = make_header(4, 2.0)
    except ImportError:
        return shared.checks.skip(NAME, "pip install -r requirements.txt into this folder's .venv")
    ok = lib["pads"] == 4 and lib["pitch_is_even"] and math.isclose(lib["span_mm"], 3 * 2.0, rel_tol=1e-9)
    shared.finish(NAME, ok, f"4-pin 2.0 mm header read back, span {lib['span_mm']} mm (expected 6.0)", TASK, [TOOL], check)


if __name__ == "__main__":
    main()
