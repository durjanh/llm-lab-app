# pyNastran

pyNastran reads, edits and writes Nastran input (BDF) and results (OP2, F06 and others) in Python. It is open source
(BSD licence) and pure Python on top of NumPy and SciPy. It does not solve anything: solving needs MSC Nastran, NX
Nastran, or the open MYSTRAN solver. This example uses pyNastran 1.4.1.

## How it does this task

- `build_bar` builds a cantilever in code: a `MAT1` material with density, a `PBAR` property, grids along x, `CBAR`
  elements between them and an `SPC1` clamping the first grid. It writes `bar.bdf` to a temp folder.
- It then reads the file back with `read_bdf` and asks `mass_properties` for the mass and centre of gravity. So the
  check is on the file, not on the objects the code made.
- Claude gets the tool and the task in words: a 2 m steel bar, 20 mm square, 8 elements. The run passes when the
  file holds 8 CBARs, the mass is density x area x length = 7850 x 0.0004 x 2 = 6.28 kg, and Claude's answer says so.

## Limits and notes

- No solve, so no displacements or stresses here. With a solver, pyNastran's `read_op2` would load the OP2 results.
- pyNastran 1.4.1 needs NumPy below 2 (it installs 1.26.4), so it must keep its own venv.
- Mass is computed with `pyNastran.bdf.mesh_utils.mass_properties.mass_properties(model)`, not a method on the
  model. The old `model.mass_properties()` is gone.
- Surprise: pyNastran is strict about card field types. Claude's first call passed the density as `7850` and the
  card writer refused an integer `rho`. Claude retried with a float. The tool now converts its inputs to float.

Ran on 2026-12-08: PASS, 8 CBARs read back from the BDF, mass 6.28 kg (about 4 s).
