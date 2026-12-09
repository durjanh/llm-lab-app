"""PySpice: Claude sizes an RC low-pass filter, and ngspice measures its -3 dB frequency.

The tool builds the circuit in PySpice (a 1 V source, a resistor in series, a capacitor to ground), runs an ngspice AC
sweep and finds where the output has fallen to 1/sqrt(2) of the input by interpolating the simulated curve. The
textbook answer is f = 1 / (2 pi R C).

PySpice 1.5 needs the ngspice shared library (brew install ngspice, or apt install libngspice0). It prints a warning
that ngspice 47 is unsupported but works. The 'ngspice-subprocess' mode fails with a raw-file header error on ngspice
47, so this example uses the shared library.
"""
import math
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))  # examples/stack
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # examples/stack/engineering
import shared  # noqa: E402

NAME = "engineering/pyspice"
LIBRARIES = ["/opt/homebrew/lib/libngspice.dylib", "/usr/local/lib/libngspice.dylib",
             "/usr/lib/x86_64-linux-gnu/libngspice.so.0", "/usr/lib/aarch64-linux-gnu/libngspice.so.0"]


def find_library() -> str | None:
    """The ngspice shared library: NGSPICE_LIBRARY_PATH if set, else the usual Homebrew and Linux places."""
    for path in [os.environ.get("NGSPICE_LIBRARY_PATH", ""), *LIBRARIES]:
        if path and Path(path).exists():
            return path
    return None


def rc_cutoff(r_ohm: float, c_nf: float) -> dict:
    """Simulate the RC low-pass with an AC sweep and report the frequency where gain is -3 dB."""
    lib = find_library()
    if lib is None:
        raise ImportError("ngspice shared library not found")
    os.environ["NGSPICE_LIBRARY_PATH"] = lib  # PySpice reads this when it first loads ngspice
    import numpy as np
    from PySpice.Spice.Netlist import Circuit
    from PySpice.Unit import u_Hz, u_V

    if r_ohm <= 0 or c_nf <= 0:
        raise ValueError("resistance and capacitance must be positive")
    circuit = Circuit("rc low-pass")
    circuit.SinusoidalVoltageSource("src", "vin", circuit.gnd, amplitude=1 @ u_V)
    circuit.R(1, "vin", "vout", r_ohm)
    circuit.C(1, "vout", circuit.gnd, c_nf * 1e-9)
    sim = circuit.simulator(simulator="ngspice-shared")
    ac = sim.ac(start_frequency=1 @ u_Hz, stop_frequency=1e7 @ u_Hz, number_of_points=200, variation="dec")
    f = np.array([float(x) for x in ac.frequency])
    gain_db = 20 * np.log10(np.abs(np.array(ac.vout)))
    i = int(np.argmax(gain_db < -3.0103))  # first point below -3 dB; interpolate against log frequency
    f3 = 10 ** np.interp(-3.0103, [gain_db[i], gain_db[i - 1]], [np.log10(f[i]), np.log10(f[i - 1])])
    return {"f_3db_hz": round(float(f3), 1), "gain_at_100hz_db": round(float(np.interp(100, f, gain_db)), 2),
            "sweep_points": int(len(f))}


TOOL = shared.Tool(
    "rc_cutoff",
    "Simulate a first-order RC low-pass filter (resistor in series, capacitor to ground) in ngspice with an AC sweep "
    "from 1 Hz to 10 MHz and return its -3 dB frequency in hertz. Resistance is in ohms, capacitance in nanofarads.",
    {"type": "object", "properties": {"r_ohm": {"type": "number"}, "c_nf": {"type": "number"}},
     "required": ["r_ohm", "c_nf"]},
    rc_cutoff)

EXPECTED = 1 / (2 * math.pi * 1500 * 47e-9)  # 2257.7 Hz
TASK = "A low-pass filter uses a 1.5 kilohm resistor and a 47 nanofarad capacitor. Simulate it and tell me its -3 dB frequency in hertz."


def check(r: shared.AgentResult) -> tuple[bool, str]:
    call = r.last("rc_cutoff")
    if not call:
        return False, "rc_cutoff was never called successfully"
    out = call.output
    ok = (call.input.get("r_ohm") == 1500 and call.input.get("c_nf") == 47 and shared.close(out["f_3db_hz"], EXPECTED, rel=0.01)
          and shared.number_in(r.text, EXPECTED))
    return ok, f"simulated -3 dB at {out['f_3db_hz']} Hz (formula {EXPECTED:.1f})"


def main() -> None:
    if find_library() is None:
        return shared.checks.skip(NAME, "brew install ngspice (macOS) or apt install libngspice0 (Linux), "
                                  "or set NGSPICE_LIBRARY_PATH to libngspice")
    try:
        lib = rc_cutoff(1000, 100)
    except ImportError:
        return shared.checks.skip(NAME, "pip install -r requirements.txt into this folder's .venv")
    want = 1 / (2 * math.pi * 1000 * 100e-9)  # 1591.5 Hz
    ok = shared.close(lib["f_3db_hz"], want, rel=0.005)
    shared.finish(NAME, ok, f"1 kohm + 100 nF simulated, -3 dB at {lib['f_3db_hz']} Hz (formula {want:.1f})", TASK,
                  [TOOL], check)


if __name__ == "__main__":
    main()
