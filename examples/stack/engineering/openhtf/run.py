"""OpenHTF: Claude runs a production test plan on a simulated board and reports which limits it broke.

OpenHTF (Google's Hardware Testing Framework) describes a test as phases that record measurements with limits. The
plan here has two phases, a 3.3 V rail check (3.135 to 3.465 V, plus or minus 5 percent) and an idle current check
(at most 50 mA), on a simulated board held in a plug. The tool runs the plan for given board readings and returns the
outcome and every measurement as OpenHTF recorded it. The check reads that record, not Claude's text.
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))  # examples/stack
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # examples/stack/engineering
import shared  # noqa: E402

NAME = "engineering/openhtf"
BOARD = {"rail_v": 3.3, "idle_ma": 20.0}  # what the simulated board reads; set before each run


def run_plan(rail_v: float, idle_ma: float, serial: str = "SN-0001") -> dict:
    """Run the two-phase test plan on a simulated board and return the test record's outcome and measurements."""
    import openhtf as htf
    from openhtf.plugs import BasePlug
    from openhtf.util import units

    BOARD.update(rail_v=float(rail_v), idle_ma=float(idle_ma))

    class BoardPlug(BasePlug):
        """The simulated board: a real plug would wrap a bench supply and a meter."""

        def rail(self) -> float:
            return BOARD["rail_v"]

        def idle_current(self) -> float:
            return BOARD["idle_ma"]

    @htf.plug(board=BoardPlug)
    @htf.measures(htf.Measurement("rail_v").in_range(3.135, 3.465).with_units(units.VOLT))
    def rail_check(test, board):
        test.measurements.rail_v = board.rail()

    @htf.plug(board=BoardPlug)
    @htf.measures(htf.Measurement("idle_ma").in_range(maximum=50).with_units(units.MILLIAMPERE))
    def idle_check(test, board):
        test.measurements.idle_ma = board.idle_current()

    records = []
    test = htf.Test(rail_check, idle_check, test_name="board_bringup")
    test.add_output_callbacks(records.append)
    test.execute(test_start=lambda: serial)
    rec = records[0]
    measurements = []
    for phase in rec.phases:
        for name, m in phase.measurements.items():
            measurements.append({"phase": phase.name, "name": name, "value": float(m.measured_value.value),
                                 "unit": m.units.code if m.units else "", "outcome": m.outcome.name})
    return {"serial": serial, "outcome": rec.outcome.name, "measurements": measurements,
            "failed": [m["name"] for m in measurements if m["outcome"] != "PASS"]}


TOOL = shared.Tool(
    "run_board_test",
    "Run the board bring-up test plan (3.3 V rail within 3.135 to 3.465 V; idle current at most 50 mA) on a board "
    "whose readings are rail_v (volts) and idle_ma (milliamps). Returns the test outcome and each measurement.",
    {"type": "object", "properties": {"rail_v": {"type": "number"}, "idle_ma": {"type": "number"},
                                      "serial": {"type": "string"}},
     "required": ["rail_v", "idle_ma"]},
    run_plan)

TASK = ("Board SN-4417 reads 3.05 V on its 3.3 V rail and draws 22 mA at idle. Run the bring-up test on it. Does "
        "the board pass, and if not, which measurement failed and what did it read?")


def check(r: shared.AgentResult) -> tuple[bool, str]:
    call = r.last("run_board_test")
    if not call:
        return False, "run_board_test was never called successfully"
    out = call.output
    rail = next((m for m in out["measurements"] if m["name"] == "rail_v"), {})
    ok = (out["outcome"] == "FAIL" and out["failed"] == ["rail_v"] and rail.get("value") == 3.05
          and shared.number_in(r.text, 3.05) and "fail" in r.text.lower())
    return ok, f"record outcome {out['outcome']}, failed {out['failed']}, rail read {rail.get('value')} V"


def main() -> None:
    try:
        good = run_plan(3.31, 20)
        bad = run_plan(3.05, 20)
    except ImportError:
        return shared.checks.skip(NAME, "pip install -r requirements.txt into this folder's .venv")
    # By hand: 3.31 is inside 3.135..3.465 and 20 <= 50, so PASS; 3.05 is below 3.135, so only the rail fails.
    ok = good["outcome"] == "PASS" and bad["outcome"] == "FAIL" and bad["failed"] == ["rail_v"]
    shared.finish(NAME, ok, f"good board {good['outcome']}, 3.05 V board {bad['outcome']} (failed {bad['failed']})",
                  TASK, [TOOL], check)


if __name__ == "__main__":
    main()
