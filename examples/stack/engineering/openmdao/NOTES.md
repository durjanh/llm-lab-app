# OpenMDAO

OpenMDAO is NASA's open source (Apache 2.0) framework for multidisciplinary analysis and optimisation. You build a
model from components in groups, declare design variables, constraints and an objective, and pick a driver. It
works out derivatives through the model and can hand them to an optimiser. This example uses OpenMDAO 3.45.2.

## How it does this task

- `minimise` builds the Paraboloid model from OpenMDAO's own tutorial: one `ExecComp` computing
  f = (x-3)² + xy + (y+4)² - 3. Both variables are design variables with bounds, and f is the objective.
- It runs `ScipyOptimizeDriver` with SLSQP and reads x, y and f from the problem.
- The analytic optimum is from setting both partial derivatives to zero: 2(x-3) + y = 0 and x + 2(y+4) = 0, so
  x = 20/3, y = -22/3 and f = -82/3 = -27.3333. The check reads f from the tool and wants Claude's answer to say it.
- The tool takes the start point and bounds, so the agent decides how to run the same model.

## Limits and notes

- The model is fixed in the tool. Claude does not write OpenMDAO code here; it chooses the inputs.
- `ExecComp` differentiates its expression with complex step, so no derivatives are written by hand.
- Reports are switched off (`reports=False`), which keeps the run from writing HTML files.

Ran on 2026-12-08: PASS, optimum x=6.6667, y=-7.3333, f=-27.3333 (about 6 s).
