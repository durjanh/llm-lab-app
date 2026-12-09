# FMPy

FMPy simulates FMUs, the Functional Mock-up Units that Modelica, Simulink and other tools export (FMI 1.0, 2.0 and 3.0).
It is open source (BSD-2), written mainly by Torsten Sommer. This example uses FMPy 0.3.32
with numpy 2.5.5.

## How it does this task

- The model is the Modelica Association's Reference-FMUs `Dahlquist` test equation, x' = -k x with x(0) = 1.
  `Dahlquist.fmu` (350 KB, FMI 3.0, release v0.0.42, BSD-2; the licence text is beside it) is vendored in this folder.
- `simulate` calls `fmpy.simulate_fmu` as model exchange with FMPy's CVODE solver and returns x at the stop time.
- The library check runs k = 1 to t = 1 and compares with exp(-1) = 0.36788. The task asks Claude for k = 0.5 over 4 s,
  where the right answer is exp(-2) = 0.13534. Both agree to better than 0.01 percent.

## Limits and notes

- Surprise: the FMI 2.0 FMU in the same release does not run on this Mac. It ships `binaries/aarch64-darwin/`, but
  FMPy 0.3.32 looks for `binaries/darwin64/` for FMI 2.0 and fails with "Cannot find shared library". The FMI 3.0 file
  uses the platform tuple that FMPy does look for, so that is the one used.
- Co-simulation of the same FMU, with the FMU's own fixed-step Euler, is visibly less accurate (x(1) = 0.3487 at the
  default step against 0.3679), so model exchange with a real solver is the better check.
- An FMU carries compiled code for each platform. An FMU without an `aarch64-darwin` binary would not run here.

Ran on 2026-12-08: PASS, x(4) = 0.13533 for k = 0.5 against exp(-2) = 0.13534 (about 3 s).
