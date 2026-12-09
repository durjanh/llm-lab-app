"""PyAEDT: Claude builds a rectangular waveguide in Ansys HFSS and its TE10 cutoff frequency is checked by formula.

PyAEDT drives Ansys Electronics Desktop (AEDT, Windows or Linux) from Python, so it needs a licensed install. Without
one this example cannot build the model. It still checks that the package imports and that the cutoff formula holds,
and then reports SKIP with what to install or set.
"""
import math
import os
import platform
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))  # examples/stack
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # examples/stack/engineering
import shared  # noqa: E402

NAME = "engineering/pyaedt"
C = 299_792_458.0  # m/s


def te10_cutoff_ghz(a_mm: float) -> float:
    """TE10 cutoff of an air-filled rectangular waveguide: c / 2a, where a is the wide inside dimension."""
    return C / (2 * a_mm * 1e-3) / 1e9


def build_waveguide(a_mm: float, b_mm: float, length_mm: float) -> dict:
    """Build the waveguide's air volume in an HFSS design, read its size back from the model and report the cutoff."""
    from ansys.aedt.core import Hfss

    if not (a_mm > 0 and b_mm > 0 and length_mm > 0):
        raise ValueError("sizes must be positive")
    hfss = Hfss(project=str(Path(tempfile.gettempdir()) / "stack-engineering-pyaedt.aedt"), design="waveguide",
                solution_type="Modal", non_graphical=True, new_desktop=True)
    try:
        hfss.modeler.model_units = "mm"
        box = hfss.modeler.create_box([0, 0, 0], [a_mm, b_mm, length_mm], name="air", material="vacuum")
        size = [round(float(v), 4) for v in box.bounding_dimension]  # measured from the model, not the inputs
        return {"size_mm": size, "volume_mm3": round(float(box.volume), 3),
                "te10_cutoff_ghz": round(te10_cutoff_ghz(size[0]), 4)}
    finally:
        hfss.release_desktop(close_projects=True, close_on_exit=True)


def missing() -> str:
    """What the machine lacks to run AEDT, or an empty string if it can."""
    if platform.system() not in ("Windows", "Linux"):
        return f"Windows or Linux (Ansys Electronics Desktop does not run on {platform.system()})"
    if not any(k.startswith("ANSYSEM_ROOT") for k in os.environ):
        return ("Ansys Electronics Desktop installed and licensed, with its ANSYSEM_ROOT<version> variable set "
                "(for example ANSYSEM_ROOT252)")
    return ""


TOOL = shared.Tool(
    "build_waveguide",
    "Build a rectangular air-filled waveguide section in Ansys HFSS and report its size as read from the model, its "
    "volume and its TE10 cutoff frequency. Sizes in millimetres: a is the wide inside dimension, b the narrow one.",
    {"type": "object", "properties": {
        "a_mm": {"type": "number"}, "b_mm": {"type": "number"}, "length_mm": {"type": "number"}},
     "required": ["a_mm", "b_mm", "length_mm"]},
    build_waveguide)

EXPECTED = te10_cutoff_ghz(22.86)  # WR-90: 6.557 GHz
TASK = ("Build a WR-90 waveguide section in HFSS: 22.86 mm wide, 10.16 mm high, 50 mm long. What is its TE10 cutoff "
        "frequency in GHz?")


def check(r: shared.AgentResult) -> tuple[bool, str]:
    call = r.last("build_waveguide")
    if not call:
        return False, "build_waveguide was never called successfully"
    out = call.output
    ok = shared.close(out["te10_cutoff_ghz"], EXPECTED, rel=0.005) and shared.number_in(r.text, EXPECTED, rel=0.005)
    return ok, f"model {out['size_mm']} mm, cutoff {out['te10_cutoff_ghz']} GHz"


def main() -> None:
    try:
        import ansys.aedt.core  # noqa: F401
    except ImportError:
        return shared.checks.skip(NAME, "pip install -r requirements.txt into this folder's .venv")
    lib = te10_cutoff_ghz(22.86)
    ok = abs(lib - 6.5570) < 0.001 and abs(te10_cutoff_ghz(2 * 22.86) - lib / 2) < 1e-9
    detail = f"package imports; WR-90 TE10 cutoff by formula {lib:.4f} GHz (published 6.557 GHz)"
    need = missing()
    if ok and need:
        print(f"Library check: ok, {detail}")
        return shared.checks.skip(NAME, f"{detail}; needs {need}")
    shared.finish(NAME, ok, detail, TASK, [TOOL], check)


if __name__ == "__main__":
    main()
