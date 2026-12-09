# Gmsh

Gmsh is a finite-element mesh generator with a built-in CAD kernel and an OpenCascade one (GPL 2 or later, with an
exception for linking). The `gmsh` pip wheel bundles the C++ library and its Python API, so there is nothing else to
install. This example uses Gmsh 4.15.2.

## How it does this task

- `mesh_plate` builds a rectangle with the OpenCascade kernel (`occ.addRectangle`), cuts a disc out of it
  (`occ.addDisk`, `occ.cut`), sets the largest element size, and generates a 2D triangle mesh.
- It reads the nodes and triangles back with `getNodes` and `getElements`, then sums the triangle areas itself,
  counts unique edges, and rates each triangle's shape.
- The library check meshes a unit square: the area must be exactly 1 and the Euler number (nodes − edges + triangles)
  must be 1, which holds for any triangulated disc.
- Claude chooses the mesh size for a 100 × 60 mm plate with a 20 mm hole and at least 300 triangles. The analytic area
  is 6000 − π·10² = 5685.84 mm². The mesh area comes out slightly higher (5697.93 mm² at 5 mm), because the hole's edge
  is a polygon inside the true circle. The check allows 1 %. Claude must also state the area and triangle count.

## Limits and notes

- Mesh areas for curved shapes never equal the analytic one; they converge as the size shrinks. A flat square is exact.
- Gmsh keeps global state, so the tool calls `gmsh.initialize()` and `finalize()` every time.
- The tool refuses a mesh size that would give more than about 200 000 triangles, so Claude cannot ask for a huge mesh.
- Gmsh can also write the mesh (`.msh`, `.vtk`, `.stl`) for solvers; this example does not.

Ran on 2026-12-08: PASS, Claude chose 5 mm: 326 nodes, 575 triangles, area 5697.93 mm².
