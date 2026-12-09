# OpenHTF

OpenHTF is Google's Hardware Testing Framework: you write a test as a list of phases (Python functions) that record
measurements with limits, and it produces a test record for each unit. It is Apache-2.0 licensed. This example uses
openhtf 1.6.3 with protobuf 7.36.2.

## How it does this task

- `run_plan` defines a simulated board as a plug (OpenHTF's way to hold a piece of equipment) and two phases: a 3.3 V
  rail check (3.135 to 3.465 V, plus or minus 5 percent) and an idle current check (at most 50 mA). It runs the test
  and collects the `TestRecord` through an output callback, then returns the outcome and every measurement with its
  own PASS or FAIL.
- The library check runs a good board (3.31 V, 20 mA, expect PASS) and a bad one (3.05 V, expect FAIL with only
  `rail_v` failing). The task has Claude run board SN-4417 at 3.05 V and 22 mA and say which measurement failed.
  The check reads the record: outcome FAIL, failed measurements `["rail_v"]`, value 3.05, and Claude's answer says
  3.05 and fail.

## Limits and notes

- No protobuf trouble with the latest versions on Python 3.12 here; the install resolved cleanly.
- `Test.execute` returns only a boolean, and prints a banner with the outcome; the record comes from output callbacks.
- Units are stored as UNECE codes (volts show as `VLT`).
- OpenHTF normally waits for an operator or a prompt through its web UI or console; `test_start=lambda: serial` skips
  that. The framework keeps global state, so this example runs the plan from a function each time, not in parallel.

Ran on 2026-12-08: PASS, the board with 3.05 V on its rail was reported FAIL on `rail_v` only, matching the record (about 4 s).
