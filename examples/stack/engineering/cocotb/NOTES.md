# cocotb

cocotb lets you write hardware testbenches in Python and run them in an HDL simulator (Icarus Verilog, Verilator,
GHDL, Questa and others). It is BSD-3-Clause licensed, an open-source project under the FOSSi Foundation. This example
uses cocotb 2.1.0 with Icarus Verilog 13.0.

## How it does this task

- Same vehicle story as the other three tools, in hardware form: an 8-bit adder (`adder.v`) of the kind that sums two
  payload bytes.
- The tool `simulate_add` builds the Verilog with `cocotb_tools.runner.get_runner("icarus")`, runs `adder_bench.py` (named so pytest does not collect it)
  and returns what the output pins showed. The test drives `a` and `b` (passed in environment variables), waits 1 ns
  and writes `sum` and `carry` to a JSON file that the tool reads back.
- The library check simulates 100 + 55 (155) and 250 + 10 (260, so the carry is set).
- The task: add 200 and 100. The pins show sum 44 and carry 1, so the full result is 300.

## Limits and notes

- It needs a simulator on the machine: `brew install icarus-verilog` (the only thing installed outside this folder).
  Without it the example SKIPs and says so.
- Surprise: in cocotb 2.x the runner is `cocotb_tools.runner`, not `cocotb.runner`, and a timer uses `unit=`, not `units=`.
- Surprise: `runner.test()` does not raise when a cocotb test fails; it writes `results.xml`. The tool checks that
  its output file exists and says where the XML is if not.
- Surprise: Verilog without a `timescale` gives the simulator a precision of 1 s, and `Timer(1, unit="ns")` then fails.
  `adder.v` starts with `` `timescale 1ns/1ps ``.
- A fresh build and run takes a few seconds, so this is a tool for a handful of checks, not a sweep over all inputs.
  For many inputs, one cocotb test should loop inside the simulation.

Ran on 2026-12-08: PASS, 200 + 100 gave sum pin 44, carry 1, total 300 (about 5 s).
