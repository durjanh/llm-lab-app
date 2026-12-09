# PyAEDT

PyAEDT (`pyaedt`, now the `ansys.aedt.core` package) automates Ansys Electronics Desktop (AEDT) from Python: HFSS,
Maxwell, Icepak, Q3D and others. The package is MIT licensed, but AEDT is commercial, needs a licence, and runs on
Windows and Linux only. This example uses pyaedt 1.11.0.

## How it does this task

- `build_waveguide` opens a non-graphical HFSS design, builds a WR-90 rectangular waveguide as a vacuum box with
  `modeler.create_box`, and reads the box's size back from the model with `bounding_dimension` and `volume`.
- The TE10 cutoff frequency is worked out from the measured wide side: c / 2a. For a = 22.86 mm that is 6.557 GHz,
  the published WR-90 value. A full HFSS driven solve (ports, a sweep) is not done; the model is geometry only.
- Claude gets the tool and the task in words. The run passes when the cutoff matches and Claude states it.

## What happened here

This is a Mac, and AEDT does not run on macOS, so the example reports SKIP. It checks that the package imports and
that the cutoff formula reproduces 6.557 GHz. The AEDT part has never been run here, so it is untested code. To run
it, use Windows or Linux with Ansys Electronics Desktop installed and licensed and its `ANSYSEM_ROOT<version>`
variable set (for example `ANSYSEM_ROOT252`).

## Limits and notes

- Importing pyaedt prints a `FutureWarning` about Python versions; it is harmless.
- The old import name `pyaedt` still works, but new code uses `ansys.aedt.core`.

Ran on 2026-12-08: SKIP, package imports and the cutoff formula gives 6.5571 GHz; needs Windows or Linux with
Ansys Electronics Desktop.
