# SKiDL

SKiDL describes electronic circuits as Python code: you make parts and nets, connect pins with `+=`, and it writes a
netlist for KiCad (or other tools). It is MIT licensed and pure Python. This example uses SKiDL 3.0.0.

## How it does this task

- `build_divider` defines a two-pin resistor with SKiDL's own part syntax (`Part(name=..., tool=SKIDL, pins=[...])`),
  so no KiCad symbol libraries are needed. It makes two copies with the values Claude chose, joins them with the nets
  `VIN`, `VOUT` and `GND`, and writes a KiCad 8 netlist with `generate_netlist(tool=KICAD8)`.
- The output voltage is not taken from the Python objects. A small parser reads the netlist text, finds the part on
  both `VIN` and `VOUT` and the part on both `VOUT` and `GND`, reads their values and computes Vin x R2 / (R1 + R2).
- Claude picks E24 values for 12 V to about 3.3 V. The run passes when the netlist's divider gives 3.3 V within 4 %,
  agrees with a by-hand calculation from the returned values, and Claude's answer states it.

## Limits and notes

- Without KiCad installed SKiDL prints warnings about missing symbol directories and `fp-lib-table`. They are harmless
  here. Parts need a footprint or the netlist step logs errors, so the template gives one.
- The `SKIDL` tool has no netlist writer of its own, so the part is defined in SKiDL format and the netlist is written
  in KiCad format.
- SKiDL writes a log, an ERC report and a library file into the working directory; the tool changes into the system temp
  folder first (`stack-engineering-skidl-<random>/`).
- The circuit is global state in SKiDL, so the tool calls `reset()` first.

Ran on 2026-12-08: PASS, the agent chose 3.9k and 1.5k, giving 3.3333 V from the netlist (about 6 s).
