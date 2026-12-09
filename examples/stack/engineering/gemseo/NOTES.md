# GEMSEO

GEMSEO (Generic Engine for Multi-disciplinary Scenarios, Exploration and Optimization) comes from IRT Saint Exupéry
and is open source (LGPL-3.0). It wraps disciplines (Python functions, files or other tools), builds an MDO
formulation over them (MDF, IDF and others) and drives an optimiser or a DOE. This example uses GEMSEO 6.3.3.

## How it does this task

- `run_sellar` loads the three Sellar disciplines that ship with GEMSEO (`Sellar1`, `Sellar2`, `SellarSystem`),
  builds a scenario with `create_scenario` over the Sellar design space, adds the two inequality constraints and
  runs SLSQP.
- The known optimum of this problem is f = 3.1834 at x_local = 0 and z = (1.9776, 0). The check reads `f_opt` from
  the tool, wants a feasible result, and wants Claude's answer to state the value.
- The tool takes the formulation (MDF or IDF) and an iteration limit, so Claude picks how to run the scenario.

## Limits and notes

- Only MDF was run for the result. The IDF option is offered but not tested.
- Surprise: in GEMSEO 6 the formulation is a keyword (`formulation_name=`), no longer the second positional
  argument that older tutorials show. The old order fails with a confusing "obj not found" file error.
- `n_obj_call` came back as 0 for this run, so the tool does not report an evaluation count.
- GEMSEO logs the whole run at INFO level to the console, which is noisy but harmless.

Ran on 2026-12-08: PASS, MDF optimum f = 3.1834 at x_local = 0, z = (1.9776, 0), feasible (about 4 s).
