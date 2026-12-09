# Engineering

Open-source Python libraries for engineering, each operated by an agent. These are the 31 libraries on a widely shared
chart ("Engineering tools are no longer just clicked: they are imported"), in six domains: 3D CAD, simulation and
optimisation, circuits and RF, controls and lab instruments, vehicle buses and hardware tests, and systems models and
requirements. `ezdxf/` was written first, as the worked example the others copy.

**The shared shape.** The tools do different jobs, so they cannot share one task the way the text areas do. They share
the method instead (`shared.py`):

1. **Library check.** Run the library once with fixed inputs and check its result against a value worked out another
   way: a formula, a hand count or the raw file. This needs no key.
2. **Agent step.** Claude (`claude-haiku-5-5`) gets the same library call as a tool and a task in plain words. It must
   call the tool. The check reads the number from the **tool's own output**, never from Claude's text, and then also
   wants Claude's answer to state it.

Files are read back before they are measured: a STEP is re-imported, a DXF or BDF re-read, a netlist parsed. So a wrong
file gives a wrong number. Each tool makes one or two short Claude calls; the whole area costs a few US cents per run.

| Domain | Folder | Task | Needs |
|---|---|---|---|
| 3D CAD | `cadquery/` | Flange with a bore and a bolt circle; volume and mass after a STEP round trip | |
| | `build123d/` | Open tray shelled from a box; volume and area, STEP and STL | |
| | `pythonocc/` | Block minus an off-centre hole (`BRepAlgoAPI_Cut`); volume and centre of mass | micromamba (conda-forge only) |
| | `ezdxf/` | Mounting plate with four holes as DXF, read back; net area | |
| Simulation and optimisation | `pynastran/` | Cantilever of CBARs as a BDF, read back; mass | |
| | `pymapdl/` | BEAM188 cantilever; tip deflection against PL³/3EI | Ansys MAPDL (SKIP) |
| | `gmsh/` | Plate with a hole meshed; mesh area against the analytic area | |
| | `pyaedt/` | WR-90 waveguide in HFSS; TE10 cut-off | Ansys Electronics Desktop on Windows or Linux (SKIP) |
| | `openmdao/` | Paraboloid optimised with SLSQP; analytic optimum | |
| | `gemseo/` | Sellar MDO problem (MDF); published optimum | |
| Circuits, PCB and RF | `kiutils/` | KiCad pin-header footprint, reloaded; pad count and span | |
| | `scikit-rf/` | LC notch as a Touchstone file, read back; notch frequency | |
| | `pyspice/` | RC low-pass in ngspice; -3 dB frequency against 1/(2πRC) | `brew install ngspice` |
| | `skidl/` | Voltage divider for 12 V to 3.3 V; Vout recomputed from the netlist | |
| Controls and lab | `python-control/` | Gain for 10 % overshoot on 1/(s(s+2)); overshoot and phase margin | |
| | `fmpy/` | Dahlquist Reference-FMU (vendored, BSD-2); x(t) against e^(-kt) | |
| | `ompython/` | RC model in OpenModelica; v(t) against the step response | Docker (`openmodelica/openmodelica:v1.27.1-minimal`, 1.1 GB) |
| | `pyxcp/` | XCP over TCP: GET_ID and an upload from a small stand-in slave | a real ECU with `XCP_HOST`/`XCP_PORT`, optional |
| | `pyvisa/` | Simulated bench supply (PyVISA-sim): set and read back a voltage | |
| | `nidaqmx/` | Finite analogue input task | NI-DAQmx on Windows or Linux (SKIP) |
| | `pymeasure/` | PyMeasure's Keithley 2400 driver on a simulated 4.7 kΩ resistor | |
| Buses and hardware tests | `cantools/` | Decode an engine-data frame from a DBC | |
| | `python-can/` | Frames over the `virtual` bus, through a Notifier | |
| | `asammdf/` | Speed ramp as MDF4, reopened; max, mean, time above a limit | |
| | `cocotb/` | 8-bit adder in Verilog under Icarus | `brew install icarus-verilog` |
| | `openhtf/` | Test plan with limits; a good board and a failing one | |
| Systems models and requirements | `capellambse/` | Capella's In-Flight Entertainment sample (downloaded, SHA-256 pinned); components and functions | internet, first run |
| | `sysml2py/` | SysML v2 drone parts; total mass | |
| | `doorstop/` | SYS and SW requirement tree in a temp git repo; the unlinked item | |
| | `strictdoc/` | `.sdoc` document; requirements, parent links, the orphan | |
| | `reqif/` | ReqIF file built and parsed; Draft count, the orphan, round trip | |

`cantools`, `python-can` and `asammdf` share one engine-data signal (speed in 0.25 rpm steps, coolant temperature
offset by -40). `doorstop`, `strictdoc` and `reqif` share seven coffee-machine requirements with one orphan, SW-003.
Each folder is still self-contained.

## How to run

```sh
cd examples/stack/engineering/<tool>
python3.12 -m venv .venv && .venv/bin/pip install -r requirements.txt   # pythonocc: see its requirements.txt
cd ../../../.. && python3 examples/stack/run_all.py engineering       # all of them, writes examples/stack/RESULTS.md
examples/stack/engineering/<tool>/.venv/bin/python examples/stack/engineering/<tool>/run.py   # one
```

The last line of each run is `PASS`, `FAIL` or `SKIP` (see `../CONVENTIONS.md`). Without `ANTHROPIC_API_KEY` a tool
SKIPs after its library check, and says whether that passed. Each run writes its files to a new folder in the system temp folder
(`stack-engineering-<tool>-<random>/`), never into the repository, so two runs never share files. `ompython` starts `stack-engineering-ompython` on
127.0.0.1:18970 and removes it at the end; `pyxcp`'s stand-in slave listens on 127.0.0.1:18960 while it runs.
`pytest examples/stack` runs `test_shared.py`, which checks the agent loop with a fake client.
