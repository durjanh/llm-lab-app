"""GEMSEO: Claude runs the Sellar multidisciplinary optimisation, and the optimum is checked against the known one.

The tool builds GEMSEO's Sellar scenario (two coupled disciplines, a design variable x_local, a shared z, and two
constraints) with the MDF formulation and the SLSQP optimiser. The published optimum is f = 3.1834 at
x_local = 0, z = (1.9776, 0), which is the value the check expects.
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))  # examples/stack
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # examples/stack/engineering
import shared  # noqa: E402

NAME = "engineering/gemseo"
OPT_F = 3.1834


def run_sellar(formulation: str = "MDF", max_iter: int = 50) -> dict:
    """Build the Sellar scenario with the given formulation, execute it with SLSQP and report the optimum."""
    from gemseo import create_discipline, create_scenario
    from gemseo.problems.mdo.sellar.sellar_design_space import SellarDesignSpace

    if formulation not in ("MDF", "IDF"):
        raise ValueError("formulation must be MDF or IDF")
    disciplines = create_discipline(["Sellar1", "Sellar2", "SellarSystem"])
    scenario = create_scenario(disciplines, "obj", SellarDesignSpace(), formulation_name=formulation)
    scenario.add_constraint("c_1", constraint_type="ineq")
    scenario.add_constraint("c_2", constraint_type="ineq")
    scenario.execute(algo_name="SLSQP", max_iter=int(max_iter))
    opt = scenario.optimization_result
    x = [float(v) for v in opt.x_opt]
    return {"formulation": formulation, "f_opt": round(float(opt.f_opt), 4), "x_opt": [round(v, 4) for v in x],
            "feasible": bool(opt.is_feasible), "evaluations": int(opt.n_obj_call)}


TOOL = shared.Tool(
    "run_sellar",
    "Run the Sellar multidisciplinary design optimisation problem in GEMSEO (two coupled disciplines, two "
    "constraints) with the chosen MDO formulation, using the SLSQP optimiser. Returns the optimal objective, the "
    "optimal design variables, and whether the result is feasible.",
    {"type": "object", "properties": {
        "formulation": {"type": "string", "enum": ["MDF", "IDF"]},
        "max_iter": {"type": "integer"}}},
    run_sellar)

TASK = "Run the Sellar MDO problem with the MDF formulation. What is the optimal value of the objective?"


def check(r: shared.AgentResult) -> tuple[bool, str]:
    call = r.last("run_sellar")
    if not call:
        return False, "run_sellar was never called successfully"
    o = call.output
    ok = shared.close(o["f_opt"], OPT_F, rel=1e-3) and o["feasible"] and shared.number_in(r.text, OPT_F, rel=1e-3)
    return ok, f"{o['formulation']} optimum f={o['f_opt']} at {o['x_opt']}, feasible={o['feasible']}"


def main() -> None:
    try:
        lib = run_sellar("MDF")
    except ImportError:
        return shared.checks.skip(NAME, "pip install -r requirements.txt into this folder's .venv")
    ok = shared.close(lib["f_opt"], OPT_F, rel=1e-3) and lib["feasible"]
    shared.finish(NAME, ok, f"MDF Sellar f*={lib['f_opt']} at {lib['x_opt']} (published {OPT_F})", TASK, [TOOL], check)


if __name__ == "__main__":
    main()
