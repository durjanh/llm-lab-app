# PyMeasure

PyMeasure is a Python package of drivers for lab instruments, plus tools to run and plot experiments. It is open source
(MIT) and community maintained. It sits on top of PyVISA. This example uses PyMeasure 0.16.0 (PyVISA 1.16.2).

## How it does this task

- The driver is PyMeasure's real `Keithley2400` class (a source-measure unit). Instead of a GPIB address it is given
  `SimulatedSMU`, a small subclass of PyMeasure's `Adapter` written here. It stores each `COMMAND value` it is sent and
  answers queries; for `:MEASURE:...?` it works out the voltage and current of a 4.7 kohm resistor, with the voltage
  clipped at the compliance setting.
- `smu_measure` sets `source_mode = "current"`, `compliance_voltage`, `source_current` and `source_enabled`, then reads
  `smu.voltage` and `smu.current`.
- The library check is Ohm's law: 1 mA through 4.7 kohm is 4.7 V. The task sources 2 mA and asks for the resistance,
  worked out from the instrument's V and I (9.4 V / 2 mA = 4700 ohm). The check does that division itself.

## Limits and notes

- Surprise: pyvisa-sim could not be used for the physics. Its properties only store and return values, so V = I * R
  cannot be written in its YAML. A Python Adapter is the way to model a device; it is also how PyMeasure's own tests work.
- The simulator handles only the commands this driver sends for this task, not the whole Keithley 2400 command set.
- Some older helper methods (`apply_current`, `measure_voltage`) are deprecated in 0.16 and warn; the example uses the
  property API.

Ran on 2026-12-08: PASS, 9.400 V at 2.000 mA gives 4700 ohm, matching the simulated resistor (about 3 s).
