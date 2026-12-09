# CadQuery

CadQuery is a Python library for building parametric 3D solids with a short, chained "fluent" API (Apache 2.0
licence). It sits on OpenCascade (OCCT) through the `cadquery-ocp` wheels, so it installs with pip. This example uses
CadQuery 2.8.0.

## How it does this task

- `make_flange` extrudes a disc, drills the central bore with `.hole()`, and puts a ring of bolt holes on a circle with
  `.polarArray()`. It exports the solid to STEP, imports the STEP file again with `cq.importers.importStep`, and reads
  the volume (`Volume()`) and validity from the re-imported solid. So the check is on the exchange file.
- Mass is volume times the density of steel (7850 kg/m³, 0.00785 g/mm³).
- Claude gets the tool and the task in words: 100 mm disc, 10 mm thick, 30 mm bore, six 8 mm holes on a 70 mm circle.
  The expected volume is π/4 · t · (D² − d² − 6·b²) = 68 455 mm³, so 537.4 g. The run passes when the file holds that
  volume and Claude's answer gives the mass.

## Limits and notes

- The first run is slow (about 30 s here) while OCP, a large library, loads for the first time; later runs took about 8 s.
- Volumes come out exact for planar and cylindrical faces, so the check allows only 0.01 % error.
- The STEP lands in the system temp folder (`stack-engineering-cadquery-<random>/flange.step`).

Ran on 2026-12-08: PASS, the agent built the flange, volume 68455.3 mm³, mass 537.37 g.
