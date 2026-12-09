"""OpenMDAO: Claude runs an optimisation of the Paraboloid model and the optimum is checked against the analytic one.

The tool builds an OpenMDAO problem (one ExecComp, f = (x-3)² + xy + (y+4)² - 3), runs SciPy's SLSQP through
ScipyOptimizeDriver and reports the design variables and objective. Setting the gradient to zero gives the optimum by
hand: x = 20/3, y = -22/3, f = -82/3.
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))  # examples/stack
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # examples/stack/engineering
import shared  # noqa: E402

NAME = "engineering/openmdao"
OPT = (20 / 3, -22 / 3, -82 / 3)  # df/dx = 2(x-3) + y = 0 and df/dy = x + 2(y+4) = 0


def minimise(x0: float = 0.0, y0: float = 0.0, lower: float = -50.0, upper: float = 50.0) -> dict:
    """Minimise f(x, y) = (x-3)² + xy + (y+4)² - 3 from a starting point, with both variables bounded."""
    import openmdao.api as om

    if not lower < upper:
        raise ValueError("lower must be less than upper")
    prob = om.Problem(reports=False)
    prob.model.add_subsystem("parab", om.ExecComp("f = (x - 3.0)**2 + x*y + (y + 4.0)**2 - 3.0", x=0.0, y=0.0, f=0.0),
                             promotes=["*"])
    prob.model.add_design_var("x", lower=lower, upper=upper)
    prob.model.add_design_var("y", lower=lower, upper=upper)
    prob.model.add_objective("f")
    prob.driver = om.ScipyOptimizeDriver(optimizer="SLSQP", tol=1e-9, disp=False)
    prob.setup()
    prob.set_val("x", float(x0))
    prob.set_val("y", float(y0))
    prob.run_driver()
    return {"x": round(float(prob.get_val("x")[0]), 4), "y": round(float(prob.get_val("y")[0]), 4),
            "f": round(float(prob.get_val("f")[0]), 4), "driver": "ScipyOptimizeDriver SLSQP"}


TOOL = shared.Tool(
    "minimise",
    "Run an OpenMDAO optimisation (SLSQP) of the Paraboloid model f(x, y) = (x-3)² + x·y + (y+4)² - 3 within bounds "
    "on x and y, from a starting point. Returns the optimal x, y and the minimum f.",
    {"type": "object", "properties": {
        "x0": {"type": "number"}, "y0": {"type": "number"},
        "lower": {"type": "number", "description": "lower bound on x and y"},
        "upper": {"type": "number", "description": "upper bound on x and y"}}},
    minimise)

TASK = ("Find the minimum of f(x, y) = (x-3)² + x·y + (y+4)² - 3, with x and y each between -50 and 50, starting at "
        "x = 0, y = 0. What is the smallest value of f?")


def check(r: shared.AgentResult) -> tuple[bool, str]:
    call = r.last("minimise")
    if not call:
        return False, "minimise was never called successfully"
    o = call.output
    ok = (shared.close(o["x"], OPT[0]) and shared.close(o["y"], OPT[1]) and shared.close(o["f"], OPT[2])
          and shared.number_in(r.text, OPT[2]))
    return ok, f"optimum x={o['x']}, y={o['y']}, f={o['f']} (analytic {OPT[2]:.4f})"


def main() -> None:
    try:
        lib = minimise(0.0, 0.0)
    except ImportError:
        return shared.checks.skip(NAME, "pip install -r requirements.txt into this folder's .venv")
    ok = all(shared.close(lib[k], v, rel=1e-4, abs_tol=1e-3) for k, v in zip("xyf", OPT))
    shared.finish(NAME, ok, f"SLSQP gives x={lib['x']}, y={lib['y']}, f={lib['f']} (analytic {OPT[0]:.4f}, {OPT[1]:.4f}, {OPT[2]:.4f})",
                  TASK, [TOOL], check)


if __name__ == "__main__":
    main()
