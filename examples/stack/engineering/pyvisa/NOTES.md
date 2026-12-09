# PyVISA

PyVISA controls lab instruments (GPIB, USB, serial, Ethernet) through a VISA library, or its own pure-Python backends.
It is open source (MIT), maintained by the PyVISA community. This example uses PyVISA 1.16.2 with PyVISA-sim 0.7.1,
which simulates instruments from a YAML file.

## How it does this task

- `supply.yaml` defines a simulated bench supply: `*IDN?`, a `voltage` property (`VOLT <v>` sets it, `MEAS:VOLT?` reads
  it, limited to 0 to 30 V) and an `output` property (`OUTP <0|1>`, `OUTP?`).
- `pyvisa.ResourceManager("supply.yaml@sim")` opens it, and `query()` sends SCPI exactly as for real hardware.
- Claude gets one tool, `scpi`, and must identify the instrument, set 12.5 V, switch the output on and read it back.
  The check reads the reply of the last `MEAS:VOLT?` call (12.500) and that `OUTP 1` was sent.
- The library check sets 3.3 V without Claude and reads it back.

## Limits and notes

- The simulator stores and returns values; it does not model physics, so a load or current limit would need Python
  code around it (see the pymeasure example, which does that).
- Setters need a reply line in the YAML (`OK` here), so every command is sent with `query`. A real instrument that
  stays silent after a set command needs `write`.
- Real use needs a VISA library (NI-VISA, Keysight) or `pyvisa-py` and the right resource string; none is needed here.

Ran on 2026-12-08: PASS, the agent set the supply to 12.5 V, switched it on and the instrument read back 12.500 V (about 6 s).
