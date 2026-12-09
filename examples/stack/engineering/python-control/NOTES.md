# python-control

python-control (`control`) is a Python library for feedback control: transfer functions, state space, step and
frequency responses, margins and root locus. It is BSD-3 licensed and builds on NumPy, SciPy and Matplotlib, with an
interface modelled on MATLAB's Control Systems Toolbox. This example uses control 0.10.2 with NumPy 2.5.5, SciPy 1.18.1
and Matplotlib 3.11.2.

## How it does this task

- `loop` builds the plant 1 / (s (s + 2)), scales it by the gain K, closes it with unity feedback, simulates the step
  response over 30 s and reads overshoot and settling time with `step_info`, and the phase margin with
  `stability_margins`.
- The closed loop is 1 / (s^2 + 2s + K), so its damping ratio is 1 / sqrt(K) and its overshoot is
  exp(-pi z / sqrt(1 - z^2)). The library check uses K = 5: 20.79 % overshoot and a 47.4 degree phase margin, both
  worked out by hand.
- Claude must find a K that gives about 10 % overshoot by calling the tool. The run passes when the last call is
  between 8 % and 12 %, matches the formula for that K, and Claude's answer states both K and the overshoot.

## Limits and notes

- Claude usually knows the closed form and lands on K near 2.86 in one call. It still has to call the tool, and the
  number the check reads is the tool's.
- `step_info` measures the simulated curve, so it depends on the time grid; a fine grid (30001 points) keeps it within
  0.1 % of the formula.
- python-control pulls in Matplotlib even though nothing is plotted here.

Ran on 2026-12-08: PASS, K = 2.86 gave 9.99 % overshoot, matching the formula (about 8 s).
