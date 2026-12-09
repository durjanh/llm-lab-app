"""python-control: Claude tunes a proportional gain for a motor-position loop, and the step response is measured.

The plant is G(s) = 1 / (s (s + 2)), a motor with a built-in integrator. With unity feedback and gain K the closed loop
is a standard second-order system with natural frequency sqrt(K) and damping ratio 1 / sqrt(K), so its overshoot has a
closed form: exp(-pi z / sqrt(1 - z^2)). The tool simulates the step response and reports what it measures; the check
compares that with the formula for the gain Claude chose.
"""
import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))  # examples/stack
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # examples/stack/engineering
import shared  # noqa: E402

NAME = "engineering/python-control"


def analytic_overshoot_pct(k: float) -> float:
    """Percentage overshoot of 1 / (s^2 + 2 s + K) (a gain of 1 or less is over-damped, so no overshoot)."""
    z = 1 / math.sqrt(k)
    return 0.0 if z >= 1 else 100 * math.exp(-math.pi * z / math.sqrt(1 - z * z))


def loop(k: float) -> dict:
    """Close the loop with gain k, simulate the unit step and report overshoot, settling time and phase margin."""
    import control as ct
    import numpy as np

    if not 0 < k <= 1000:
        raise ValueError("gain must be above 0 and at most 1000")
    plant = ct.tf([1], [1, 2, 0])
    open_loop = k * plant
    closed = ct.feedback(open_loop, 1)
    t = np.linspace(0, 30, 30001)
    info = ct.step_info(closed, T=t)
    _, pm, _, _, wp, _ = ct.stability_margins(open_loop)
    return {"gain": float(k), "overshoot_pct": round(float(info["Overshoot"]), 2),
            "settling_time_s": round(float(info["SettlingTime"]), 2),
            "phase_margin_deg": round(float(pm), 1), "poles": [str(complex(round(p.real, 3), round(p.imag, 3)))
                                                                   for p in closed.poles()]}


TOOL = shared.Tool(
    "loop",
    "Close a unity-feedback loop with proportional gain K around the plant 1 / (s (s + 2)), simulate the unit step "
    "response, and return the overshoot in percent, the 2% settling time in seconds, the phase margin in degrees and "
    "the closed-loop poles.",
    {"type": "object", "properties": {"k": {"type": "number"}}, "required": ["k"]},
    loop)

TASK = ("A motor position loop has the plant 1 / (s (s + 2)) with unity feedback and a proportional gain K. Find a K "
        "whose step response overshoots by about 10 percent (between 8 and 12), trying values with the tool. Tell me "
        "the K you chose and the overshoot it gave.")


def check(r: shared.AgentResult) -> tuple[bool, str]:
    call = r.last("loop")
    if not call:
        return False, "loop was never called successfully"
    out = call.output
    want = analytic_overshoot_pct(out["gain"])
    ok = (8 <= out["overshoot_pct"] <= 12 and shared.close(out["overshoot_pct"], want, rel=0.02)
          and shared.number_in(r.text, out["overshoot_pct"], rel=0.05) and shared.number_in(r.text, out["gain"], rel=0.01))
    return ok, f"K={out['gain']} gave {out['overshoot_pct']} % (formula {want:.2f} %) after {len(r.calls)} call(s)"


def main() -> None:
    try:
        lib = loop(5.0)
    except ImportError:
        return shared.checks.skip(NAME, "pip install -r requirements.txt into this folder's .venv")
    want = analytic_overshoot_pct(5.0)  # 20.79 %
    wc = math.sqrt((-4 + math.sqrt(16 + 4 * 25)) / 2)  # |K / (jw (jw + 2))| = 1
    pm_want = 180 - 90 - math.degrees(math.atan(wc / 2))
    ok = shared.close(lib["overshoot_pct"], want, rel=0.01) and shared.close(lib["phase_margin_deg"], pm_want, rel=0.005)
    shared.finish(NAME, ok, f"K=5: overshoot {lib['overshoot_pct']} % (formula {want:.2f}), phase margin "
                  f"{lib['phase_margin_deg']} deg (formula {pm_want:.1f})", TASK, [TOOL], check)


if __name__ == "__main__":
    main()
