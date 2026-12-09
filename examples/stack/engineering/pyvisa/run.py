"""PyVISA: Claude sets and reads a simulated bench supply over SCPI, using pyvisa-sim.

`supply.yaml` describes a power supply (identity, a voltage setting and an output switch). PyVISA opens it with the
`@sim` backend exactly as it would open a real instrument, so the SCPI calls are the real code path. The tool sends
one SCPI command, or a query, and returns the reply. The check reads the voltage back from the instrument.
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))  # examples/stack
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # examples/stack/engineering
import shared  # noqa: E402

NAME = "engineering/pyvisa"
SIM = Path(__file__).resolve().parent / "supply.yaml"
RESOURCE = "ASRL1::INSTR"
_inst = None


def instrument():
    """Open the simulated supply once and keep it for the run."""
    global _inst
    if _inst is None:
        import pyvisa

        rm = pyvisa.ResourceManager(f"{SIM}@sim")
        _inst = rm.open_resource(RESOURCE, read_termination="\n", write_termination="\n")
    return _inst


def scpi(command: str) -> dict:
    """Send one SCPI command and return the reply. Setters answer OK in this simulated supply, so every command is a query."""
    command = command.strip()
    reply = instrument().query(command)
    return {"command": command, "reply": reply.strip()}


TOOL = shared.Tool(
    "scpi",
    "Send one SCPI command to the bench supply and return its reply. Commands: *IDN? (identity), VOLT <volts> (set "
    "the voltage, 0 to 30 V), MEAS:VOLT? (read the voltage), OUTP <0|1> (output off or on), OUTP? (output state).",
    {"type": "object", "properties": {"command": {"type": "string"}}, "required": ["command"]},
    scpi)

TASK = ("Find out what instrument is connected, set its voltage to 12.5 V, switch its output on, then read the "
        "voltage back from the instrument. What does it report?")


def check(r: shared.AgentResult) -> tuple[bool, str]:
    reads = [c for c in r.calls if not c.error and c.input.get("command", "").upper().startswith("MEAS:VOLT")]
    on = any(not c.error and c.input.get("command", "").upper().replace(" ", "") == "OUTP1" for c in r.calls)
    if not reads:
        return False, "the voltage was never read back"
    volts = float(reads[-1].output["reply"])  # the instrument's own reply, not Claude's text
    ok = volts == 12.5 and on and shared.number_in(r.text, 12.5)
    return ok, f"instrument reported {volts} V, output on: {on}"


def main() -> None:
    try:
        import pyvisa  # noqa: F401
        import pyvisa_sim  # noqa: F401
    except ImportError:
        return shared.checks.skip(NAME, "pip install -r requirements.txt into this folder's .venv")
    idn = scpi("*IDN?")["reply"]
    scpi("VOLT 3.300")
    back = float(scpi("MEAS:VOLT?")["reply"])
    ok = idn.startswith("Stack Lab,SIM-PSU-1") and back == 3.3
    shared.finish(NAME, ok, f"simulated supply '{idn}', set 3.3 V, read back {back} V", TASK, [TOOL], check)


if __name__ == "__main__":
    main()
