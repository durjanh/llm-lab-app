# build123d

build123d is a Python CAD library for parametric solids, written by people who used CadQuery and wanted a more
Pythonic design (Apache 2.0 licence). It also uses OpenCascade through `cadquery-ocp`. Its "builder" and "algebra"
modes both exist; this example uses the algebra style (`Box(...)`, `offset(...)`). It uses build123d 0.14.0.

## How it does this task

- `make_tray` makes a box and hollows it with `offset(box, amount=-wall, openings=top_face)`, which removes the top
  face and leaves walls and a floor of equal thickness. It exports STEP and STL, imports the STEP file again, and reads
  `volume` and `area` from the re-imported solid.
- The check works both numbers out by hand: volume is outer box less cavity (60·40·30 − 54·34·27 = 22 428 mm³) and the
  area is the sum of the outer faces, the rim and the inner faces (15 552 mm²).
- Claude is asked for the material volume of a 60 × 40 × 30 mm tray with 3 mm walls.

## Limits and notes

- Differs from CadQuery's example on purpose: a shelled part rather than a drilled one, and it measures area as well.
- `import_step` may return a `Compound` rather than a `Solid`; the tool takes the first solid.
- The files land in the system temp folder (`stack-engineering-build123d-<random>/tray.step`, `tray.stl`).

Ran on 2026-12-08: PASS, the agent made the tray, volume 22428 mm³, area 15552 mm².
