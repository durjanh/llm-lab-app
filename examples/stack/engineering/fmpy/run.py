"""FMPy: Claude simulates a Dahlquist test FMU and the result is checked against exp(-k t).

The FMU is the Modelica Association's Reference-FMUs Dahlquist model (FMI 3.0, BSD-2), x' = -k x with x(0) = 1, and
a copy sits beside this script. FMPy runs it as model exchange with its CVODE solver. The tool sets k, simulates to a
stop time and returns x at that time; the analytic answer is x = exp(-k t).
"""
import math
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))  # examples/stack
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # examples/stack/engineering
import shared  # noqa: E402

NAME = "engineering/fmpy"
FMU = Path(__file__).resolve().parent / "Dahlquist.fmu"


def simulate(k: float, stop_time: float) -> dict:
    """Run the FMU with decay rate k to stop_time and return x at the end (and the number of output points)."""
    from fmpy import simulate_fmu

    if not (k > 0 and stop_time > 0):
        raise ValueError("k and stop_time must be positive")
    result = simulate_fmu(str(FMU), stop_time=float(stop_time), start_values={"k": float(k)},
                          output_interval=stop_time / 20, fmi_type="ModelExchange", output=["x"])
    return {"k": float(k), "stop_time": float(stop_time), "x_end": float(result["x"][-1]),
            "t_end": float(result["time"][-1]), "points": int(len(result))}


TOOL = shared.Tool(
    "simulate_fmu",
    "Simulate the Dahlquist test FMU (x' = -k*x, x(0) = 1) from time 0 to stop_time, in seconds, with decay rate k "
    "per second. Returns the value of x at the end.",
    {"type": "object", "properties": {"k": {"type": "number"}, "stop_time": {"type": "number"}},
     "required": ["k", "stop_time"]},
    simulate)

EXPECTED = math.exp(-0.5 * 4)  # 0.1353
TASK = "Simulate the Dahlquist FMU with decay rate k = 0.5 per second for 4 seconds. What is x at the end?"


def check(r: shared.AgentResult) -> tuple[bool, str]:
    call = r.last("simulate_fmu")
    if not call:
        return False, "simulate_fmu was never called successfully"
    out = call.output
    ok = (out["k"] == 0.5 and out["stop_time"] == 4 and shared.close(out["x_end"], EXPECTED, rel=1e-3)
          and shared.number_in(r.text, EXPECTED))
    return ok, f"x(4) = {out['x_end']:.5f} (exp(-2) = {EXPECTED:.5f})"


def main() -> None:
    try:
        lib = simulate(1.0, 1.0)
    except ImportError:
        return shared.checks.skip(NAME, "pip install -r requirements.txt into this folder's .venv")
    want = math.exp(-1)
    ok = shared.close(lib["x_end"], want, rel=1e-3)
    shared.finish(NAME, ok, f"Dahlquist k=1, t=1: x = {lib['x_end']:.5f} (exp(-1) = {want:.5f})", TASK, [TOOL], check)


if __name__ == "__main__":
    main()
