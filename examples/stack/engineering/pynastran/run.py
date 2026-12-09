"""pyNastran: Claude builds a Nastran bar model as a BDF file, and the file is read back to check its mass.

There is no Nastran solver here, so nothing is solved. The tool writes a cantilever of CBAR elements with a material
and a PBAR property, saves the BDF, reads it again with pyNastran and asks pyNastran for the mass. That is checked
against density x area x length worked out by hand.
"""
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))  # examples/stack
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # examples/stack/engineering
import shared  # noqa: E402

NAME = "engineering/pynastran"
OUT = Path(tempfile.mkdtemp(prefix="stack-engineering-pynastran-"))  # fresh each run, so runs never share files


def build_bar(length: float, area: float, density: float, elements: int = 10) -> dict:
    """Write a straight bar along x as a BDF, read the file back and report its size and mass (SI units)."""
    from pyNastran.bdf.bdf import BDF, read_bdf
    from pyNastran.bdf.mesh_utils.mass_properties import mass_properties

    length, area, density, elements = float(length), float(area), float(density), int(elements)  # BDF fields reject ints
    if not (length > 0 and area > 0 and density > 0 and 1 <= elements <= 1000):
        raise ValueError("length, area and density must be positive and elements must be 1 to 1000")
    inertia = area ** 2 / 12  # a square section's I1 = I2 = A²/12; the mass does not depend on it
    model = BDF(debug=False)
    model.add_mat1(1, 210e9, None, 0.3, rho=density)
    model.add_pbar(1, 1, A=area, i1=inertia, i2=inertia, j=2 * inertia)
    for i in range(elements + 1):
        model.add_grid(i + 1, [length * i / elements, 0.0, 0.0])
    for i in range(elements):
        model.add_cbar(i + 1, 1, [i + 1, i + 2], [0.0, 1.0, 0.0], None)
    model.add_spc1(1, "123456", [1])  # clamp the first grid, as a cantilever
    OUT.mkdir(exist_ok=True)
    path = OUT / "bar.bdf"
    model.write_bdf(str(path), enddata=True)

    back = read_bdf(str(path), debug=False)  # measure the saved file, not the objects in memory
    mass, cg, _ = mass_properties(back)
    return {"file": path.name, "grids": len(back.nodes), "cbar_elements": len(back.elements),
            "mass_kg": round(float(mass), 4), "cg_x_m": round(float(cg[0]), 4)}


TOOL = shared.Tool(
    "build_bar",
    "Build a straight bar along the x axis as a Nastran BDF model (CBAR elements, MAT1 material, PBAR property, "
    "first grid clamped), save it, read the file back with pyNastran and report its mass and centre of gravity. "
    "SI units: metres, square metres, kg/m³.",
    {"type": "object", "properties": {
        "length": {"type": "number", "description": "bar length in metres"},
        "area": {"type": "number", "description": "cross-section area in square metres"},
        "density": {"type": "number", "description": "material density in kg/m³"},
        "elements": {"type": "integer", "description": "number of CBAR elements"}},
     "required": ["length", "area", "density"]},
    build_bar)

EXPECTED = 7850 * 0.02 * 0.02 * 2.0  # 6.28 kg
TASK = ("A 2 m long steel bar (density 7850 kg/m³) has a 20 mm by 20 mm square section. Build it as a Nastran model "
        "with 8 elements and tell me its mass.")


def check(r: shared.AgentResult) -> tuple[bool, str]:
    call = r.last("build_bar")
    if not call:
        return False, "build_bar was never called successfully"
    out = call.output
    ok = (out["cbar_elements"] == 8 and shared.close(out["mass_kg"], EXPECTED, rel=1e-3)
          and shared.number_in(r.text, EXPECTED))
    return ok, f"{out['cbar_elements']} CBARs read back from the BDF, mass {out['mass_kg']} kg"


def main() -> None:
    try:
        lib = build_bar(1.0, 1e-4, 7850.0, 10)
    except ImportError:
        return shared.checks.skip(NAME, "pip install -r requirements.txt into this folder's .venv")
    want = 7850 * 1e-4 * 1.0
    ok = lib["cbar_elements"] == 10 and shared.close(lib["mass_kg"], want, rel=1e-4) and shared.close(lib["cg_x_m"], 0.5, 1e-3)
    shared.finish(NAME, ok, f"BDF written and read back, mass {lib['mass_kg']} kg (expected {want:.4f})", TASK, [TOOL], check)


if __name__ == "__main__":
    main()
