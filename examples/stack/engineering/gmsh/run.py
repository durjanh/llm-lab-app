"""Gmsh: Claude meshes a rectangular plate with a round hole, and the mesh's own elements are summed to check it.

The tool builds the plate with Gmsh's built-in geometry kernel, makes a 2D triangle mesh at the size Claude picks, and
reads the nodes and triangles back out. The plate's area is the sum of the triangle areas, which must match the
analytic area (width x height minus the hole) to within what a polygonal hole allows.
"""
import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))  # examples/stack
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # examples/stack/engineering
import shared  # noqa: E402

NAME = "engineering/gmsh"


def mesh_plate(width: float, height: float, hole_diameter: float, mesh_size: float) -> dict:
    """Mesh the plate (a hole of 0 means none) and report node and triangle counts and the summed triangle area."""
    import gmsh

    if not (width > 0 and height > 0 and mesh_size > 0 and 0 <= hole_diameter < min(width, height)):
        raise ValueError("sizes must be positive and the hole must fit inside the plate")
    if width * height / mesh_size ** 2 > 200000:
        raise ValueError("mesh_size is too small for this plate; use a larger one")
    gmsh.initialize()
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        gmsh.model.add("plate")
        occ = gmsh.model.occ
        plate = occ.addRectangle(0, 0, 0, width, height)
        if hole_diameter > 0:
            hole = occ.addDisk(width / 2, height / 2, 0, hole_diameter / 2, hole_diameter / 2)
            occ.cut([(2, plate)], [(2, hole)])
        occ.synchronize()
        gmsh.option.setNumber("Mesh.MeshSizeMax", mesh_size)
        gmsh.option.setNumber("Mesh.MeshSizeMin", mesh_size / 4)
        gmsh.model.mesh.generate(2)
        tags, coords, _ = gmsh.model.mesh.getNodes()
        xy = {int(t): (float(coords[3 * i]), float(coords[3 * i + 1])) for i, t in enumerate(tags)}
        _, _, node_lists = gmsh.model.mesh.getElements(2, -1)
        tri = [int(n) for nodes in node_lists for n in nodes]
        triangles = [tri[i:i + 3] for i in range(0, len(tri), 3)]
        area, worst = 0.0, math.inf
        for a, b, c in triangles:
            (x1, y1), (x2, y2), (x3, y3) = xy[a], xy[b], xy[c]
            twice = abs((x2 - x1) * (y3 - y1) - (x3 - x1) * (y2 - y1))
            area += twice / 2
            sides = [math.dist(xy[a], xy[b]), math.dist(xy[b], xy[c]), math.dist(xy[c], xy[a])]
            worst = min(worst, twice / (math.sqrt(3) / 2 * max(sides) ** 2))  # 1 for equilateral, 0 for flat
        edges = {frozenset(e) for a, b, c in triangles for e in ((a, b), (b, c), (c, a))}
        used = {n for t in triangles for n in t}
        return {"nodes": len(used), "triangles": len(triangles), "edges": len(edges),
                "mesh_area_mm2": round(area, 3), "worst_triangle_quality": round(float(worst), 3)}
    finally:
        gmsh.finalize()


TOOL = shared.Tool(
    "mesh_plate",
    "Mesh a rectangular plate, with an optional round hole at its centre, using Gmsh's triangle mesher. mesh_size is "
    "the largest triangle edge length in mm; smaller gives more triangles. Reports the node, edge and triangle "
    "counts, the plate's area as the sum of the triangle areas (mm²) and the worst triangle's quality (1 is "
    "equilateral).",
    {"type": "object", "properties": {
        "width": {"type": "number"}, "height": {"type": "number"},
        "hole_diameter": {"type": "number", "description": "0 for no hole"},
        "mesh_size": {"type": "number", "description": "largest triangle edge in mm"}},
     "required": ["width", "height", "hole_diameter", "mesh_size"]},
    mesh_plate)

EXPECTED = 100 * 60 - math.pi * 10 ** 2  # 5685.84 mm²
TASK = ("Mesh a 100 mm by 60 mm plate with a 20 mm hole in its middle. Choose a mesh size that gives at least 300 "
        "triangles. What is the plate's area according to the mesh, and how many triangles did you get?")


def check(r: shared.AgentResult) -> tuple[bool, str]:
    call = r.last("mesh_plate")
    if not call:
        return False, "mesh_plate was never called successfully"
    out, given = call.output, call.input
    # a polygonal hole is slightly smaller than the true circle, so the mesh area is a little above the analytic one
    ok = (given.get("hole_diameter") == 20 and out["triangles"] >= 300 and shared.close(out["mesh_area_mm2"], EXPECTED, rel=0.01)
          and out["worst_triangle_quality"] > 0.2 and shared.number_in(r.text, out["mesh_area_mm2"], rel=0.001)
          and shared.number_in(r.text, out["triangles"], rel=0.0))
    return ok, (f"size {given.get('mesh_size')} mm gave {out['nodes']} nodes, {out['triangles']} triangles, "
                f"area {out['mesh_area_mm2']} mm² (analytic {EXPECTED:.2f})")


def main() -> None:
    try:
        lib = mesh_plate(1, 1, 0, 0.25)
    except ImportError:
        return shared.checks.skip(NAME, "pip install -r requirements.txt into this folder's .venv")
    # a flat triangulated disc has Euler number nodes - edges + triangles = 1, and a plain square has area exactly 1
    euler = lib["nodes"] - lib["edges"] + lib["triangles"]
    ok = shared.close(lib["mesh_area_mm2"], 1.0, rel=1e-9) and euler == 1 and lib["triangles"] >= 32
    shared.finish(NAME, ok, f"unit square: {lib['nodes']} nodes, {lib['triangles']} triangles, area "
                  f"{lib['mesh_area_mm2']} (expected 1), Euler number {euler} (expected 1)", TASK, [TOOL], check)


if __name__ == "__main__":
    main()
