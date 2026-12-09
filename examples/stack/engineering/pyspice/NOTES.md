# PySpice

PySpice drives the ngspice circuit simulator from Python: you build a netlist as objects, run it, and get NumPy
arrays back. It is GPL-3.0 licensed and wraps ngspice, either as a shared library or as a subprocess. This example
uses PySpice 1.5 with ngspice 47 (`brew install ngspice`, installed outside this folder).

## How it does this task

- `rc_cutoff` builds a source, a series resistor and a capacitor to ground, runs an AC sweep (1 Hz to 10 MHz, 200
  points a decade) and finds the first point below -3.01 dB, then interpolates against log frequency.
- The formula f = 1 / (2 pi R C) is the independent value: 1 kohm and 100 nF give 1591.5 Hz (the library check), and
  1.5 kohm and 47 nF give 2257.7 Hz (the task). The simulation agrees to better than 0.1 %.
- Claude gets the tool and the task in words and reports the simulated -3 dB frequency.

## Limits and notes

- The project looks unmaintained: 1.5 is the last release (2021) and it was written for ngspice 3x. With ngspice 47 it
  prints "Unsupported Ngspice version 47" and a few warnings, but the shared-library mode gives correct numbers.
- The `ngspice-subprocess` mode does not work on ngspice 47: it fails reading the raw file header ("Expected label
  Circuit instead of Note"). The code uses `ngspice-shared` and finds the library itself (Homebrew paths, Linux paths or
  `NGSPICE_LIBRARY_PATH`).
- Without the ngspice library the example SKIPs and says what to install.
- PySpice also warns that casting complex values to real drops the imaginary part when you wrap an AC result in a
  unit; the code takes the complex array and uses `abs` itself. Node names that are Python keywords (`in`) also warn,
  so the circuit uses `vin`.

Ran on 2026-12-08: PASS, simulated -3 dB at 2257.5 Hz against 2257.7 Hz from the formula (about 4 s).
