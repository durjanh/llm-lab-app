# PyMAPDL

PyMAPDL (`ansys-mapdl-core`) launches and drives Ansys MAPDL, the classic Ansys finite element solver, from Python.
The package is MIT licensed, but it only wraps the solver: MAPDL itself is commercial and needs an Ansys install and
a licence. This example uses ansys-mapdl-core 0.74.1.

## How it does this task

- `beam_commands` builds the MAPDL input as plain strings: `BEAM188` elements, a rectangular section, ten elements
  along x, one end fixed with `D,1,ALL`, a point load with `F,...,FY`, then `SOLVE`.
- `solve_cantilever` launches MAPDL with `launch_mapdl`, sends the input with `input_strings`, reads the tip
  displacement with `mapdl.get(...)` in POST1 and exits MAPDL.
- The expected answer is P·L³ / 3EI. For a 1 m steel beam (E = 210 GPa), 20 x 40 mm, 1000 N, that is 14.881 mm. The
  check allows 3 percent, because BEAM188 also includes shear deformation.

## What happened here

This machine has no Ansys, so the example does not solve. It checks that the package imports and that the MAPDL
input builds (27 commands, 10 elements, a `SOLVE`), then reports SKIP. The solve and the agent step have never been
run here, so they are untested code. To run them, install Ansys and set `PYMAPDL_MAPDL_EXEC` to the MAPDL
executable (or let PyMAPDL find a standard install), or set `PYMAPDL_IP` and `PYMAPDL_PORT` for a running remote
MAPDL.

## Limits and notes

- Needs a licence for each solve. Student and trial editions limit the node count; this model is tiny.
- A remote MAPDL (for example in a container) is the usual route on macOS, where there is no local Ansys.

Ran on 2026-12-08: SKIP, package imports and 27 MAPDL commands build; needs a licensed Ansys MAPDL.
