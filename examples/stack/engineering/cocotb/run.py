"""cocotb: Claude adds two bytes in a simulated 8-bit hardware adder, driven by a cocotb test.

adder.v is a small Verilog module (8-bit sum plus carry out). The tool builds it with Icarus Verilog through cocotb's
runner, runs adder_bench.py (which drives the inputs and reads the output pins) and returns what the pins showed. The
library check compares that with Python arithmetic.
"""
import json
import os
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))  # examples/stack
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # examples/stack/engineering
import shared  # noqa: E402

NAME = "engineering/cocotb"
HERE = Path(__file__).resolve().parent
BUILD = Path(tempfile.mkdtemp(prefix="stack-engineering-cocotb-"))  # fresh each run, so runs never share files


def simulate_add(a: int, b: int) -> dict:
    """Run the adder in Icarus Verilog under cocotb with inputs a and b (0 to 255) and read back sum and carry."""
    from cocotb_tools.runner import get_runner

    if not (isinstance(a, int) and isinstance(b, int) and 0 <= a <= 255 and 0 <= b <= 255):
        raise ValueError("a and b must be whole numbers from 0 to 255")
    BUILD.mkdir(exist_ok=True)
    out = BUILD / "result.json"
    out.unlink(missing_ok=True)
    os.environ.update(ADDER_A=str(a), ADDER_B=str(b), ADDER_OUT=str(out))
    runner = get_runner("icarus")
    runner.build(sources=[HERE / "adder.v"], hdl_toplevel="adder", build_dir=BUILD / "sim_build", always=True)
    runner.test(hdl_toplevel="adder", test_module="adder_bench", test_dir=HERE, build_dir=BUILD / "sim_build",
                results_xml=BUILD / "results.xml")
    if not out.exists():  # runner.test() does not raise when the cocotb test fails, so look for the output
        raise RuntimeError(f"the cocotb test failed; see {BUILD / 'results.xml'}")
    pins = json.loads(out.read_text())
    return {"a": a, "b": b, "sum_pin": pins["sum"], "carry_pin": pins["carry"], "total": pins["sum"] + 256 * pins["carry"]}


TOOL = shared.Tool(
    "simulate_add",
    "Simulate a Verilog 8-bit adder with carry out. Inputs a and b are whole numbers from 0 to 255. Returns the 8-bit "
    "sum pin, the carry pin and the total (sum + 256 * carry) as the hardware produced them.",
    {"type": "object", "properties": {"a": {"type": "integer"}, "b": {"type": "integer"}}, "required": ["a", "b"]},
    simulate_add)

EXPECTED = 200 + 100  # 300 = 256 + 44: the sum pin shows 44 and the carry is set
TASK = ("Use the hardware adder simulation to add 200 and 100. What do the sum and carry pins show, "
        "and what is the full result?")


def check(r: shared.AgentResult) -> tuple[bool, str]:
    call = r.last("simulate_add")
    if not call:
        return False, "simulate_add was never called successfully"
    out = call.output
    ok = out["total"] == EXPECTED and out["sum_pin"] == 44 and out["carry_pin"] == 1 and shared.number_in(r.text, EXPECTED)
    return ok, f"{out['a']} + {out['b']}: sum pin {out['sum_pin']}, carry {out['carry_pin']}, total {out['total']}"


def main() -> None:
    try:
        import cocotb_tools.runner  # noqa: F401
    except ImportError:
        return shared.checks.skip(NAME, "pip install -r requirements.txt into this folder's .venv")
    if not shared.have("iverilog"):
        return shared.checks.skip(NAME, "install the Icarus Verilog simulator: brew install icarus-verilog")
    lib = simulate_add(100, 55)
    ok = lib["total"] == 155 and lib["carry_pin"] == 0 and simulate_add(250, 10)["total"] == 260
    shared.finish(NAME, ok, f"simulated 100 + 55 = {lib['total']} (expected 155) and 250 + 10 = 260 with carry", TASK,
                  [TOOL], check)


if __name__ == "__main__":
    main()
