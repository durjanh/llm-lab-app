"""skidl: Claude picks the two resistors of a voltage divider, SKiDL builds the circuit, and the netlist is checked.

The tool builds the divider in code with SKiDL's own part definitions (so no KiCad libraries are needed), writes a
KiCad netlist file and returns it. The check then parses that file's text, finds which resistor sits between the
input and the output and which between the output and ground, and works out Vout = Vin * R2 / (R1 + R2) from the
values written there. So the answer comes from the circuit that was built, not from what Claude said.
"""
import os
import re
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))  # examples/stack
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # examples/stack/engineering
import shared  # noqa: E402

NAME = "engineering/skidl"
OUT = Path(tempfile.mkdtemp(prefix="stack-engineering-skidl-"))  # fresh each run, so runs never share files
SUFFIX = {"k": 1e3, "K": 1e3, "M": 1e6, "m": 1e-3, "R": 1.0}


def ohms(text: str) -> float:
    """Read a resistor value such as 10k, 4.7k, 330 or 2M2 as ohms."""
    m = re.fullmatch(r"(\d+)([kKMR])(\d+)|(\d+(?:\.\d+)?)([kKM]?)", text.strip().removesuffix("Ω").removesuffix("ohm"))
    if not m:
        raise ValueError(f"cannot read the resistor value {text!r}")
    if m.group(1):
        return float(f"{m.group(1)}.{m.group(3)}") * SUFFIX[m.group(2)]
    return float(m.group(4)) * SUFFIX.get(m.group(5), 1.0)


def netlist_divider(netlist: str, vin: float) -> float:
    """Work Vout out of the netlist text alone: find the part on VIN-VOUT and the part on VOUT-GND."""
    values = dict(re.findall(r'\(comp\s+\(ref "?([^")\s]+)"?\)\s+\(value "?([^")]+)"?\)', netlist))
    nets_text = re.findall(r'\(name "([^"]+)"\)\s+\(class "[^"]*"\)(.*?)(?=\(net\s|\Z)', netlist, re.S)
    nets = {n: set(re.findall(r'\(ref "([^"]+)"\)', body)) for n, body in nets_text}
    (top,) = nets["VIN"] & nets["VOUT"]
    (bottom,) = nets["VOUT"] & nets["GND"]
    r1, r2 = ohms(values[top]), ohms(values[bottom])
    return vin * r2 / (r1 + r2)


def build_divider(r1: str, r2: str, vin_volts: float = 12.0) -> dict:
    """Build the divider in SKiDL, write its netlist, and report the parts, nets and Vout read back from the file."""
    OUT.mkdir(exist_ok=True)
    os.chdir(OUT)  # before the import: SKiDL opens its log and ERC files in the working directory as it loads
    from skidl import KICAD8, SKIDL, TEMPLATE, Net, Part, Pin, generate_netlist, reset, set_default_tool

    ohms(r1), ohms(r2)  # refuse values that are not resistances before building anything
    reset()
    set_default_tool(SKIDL)
    template = Part(name="R", tool=SKIDL, dest=TEMPLATE, ref_prefix="R", footprint="Resistor_SMD:R_0603_1608Metric",
                    pins=[Pin(num=1, name="1", func=Pin.types.PASSIVE), Pin(num=2, name="2", func=Pin.types.PASSIVE)])
    top, bottom = template(value=r1), template(value=r2)
    vin, vout, gnd = Net("VIN"), Net("VOUT"), Net("GND")
    top[1] += vin
    top[2] += vout
    bottom[1] += vout
    bottom[2] += gnd
    path = OUT / "divider.net"
    generate_netlist(tool=KICAD8, file_=str(path))
    text = path.read_text()
    return {"file": path.name, "parts": {p.ref: p.value for p in (top, bottom)}, "nets": ["VIN", "VOUT", "GND"],
            "vin_volts": vin_volts, "vout_volts": round(netlist_divider(text, vin_volts), 4)}


TOOL = shared.Tool(
    "build_divider",
    "Build a two-resistor voltage divider in SKiDL (R1 from the input to the output, R2 from the output to ground), "
    "write its KiCad netlist, and return the part values and the output voltage worked out from the netlist. "
    "Resistor values are strings such as '10k' or '3.9k'.",
    {"type": "object", "properties": {"r1": {"type": "string"}, "r2": {"type": "string"},
                                      "vin_volts": {"type": "number"}}, "required": ["r1", "r2", "vin_volts"]},
    build_divider)

TASK = ("Design a voltage divider that turns 12 V into about 3.3 V. Pick R1 and R2 from the standard E24 series, build "
        "it with the tool, and tell me the output voltage it gives.")


def check(r: shared.AgentResult) -> tuple[bool, str]:
    call = r.last("build_divider")
    if not call:
        return False, "build_divider was never called successfully"
    out = call.output
    by_hand = 12.0 * ohms(out["parts"]["R2"]) / (ohms(out["parts"]["R1"]) + ohms(out["parts"]["R2"]))
    ok = (call.input.get("vin_volts") == 12 and shared.close(out["vout_volts"], 3.3, rel=0.04)
          and shared.close(out["vout_volts"], by_hand, rel=1e-3) and shared.number_in(r.text, out["vout_volts"], rel=0.01))
    return ok, f"R1={out['parts']['R1']} R2={out['parts']['R2']} gives {out['vout_volts']} V from the netlist"


def main() -> None:
    try:
        lib = build_divider("10k", "2.2k", 12.0)
    except ImportError:
        return shared.checks.skip(NAME, "pip install -r requirements.txt into this folder's .venv")
    want = 12 * 2200 / (10000 + 2200)
    ok = shared.close(lib["vout_volts"], want, rel=1e-4) and sorted(lib["parts"].values()) == ["10k", "2.2k"]
    shared.finish(NAME, ok, f"10k/2.2k divider netlist read back, Vout {lib['vout_volts']} V (formula {want:.4f})", TASK,
                  [TOOL], check)


if __name__ == "__main__":
    main()
