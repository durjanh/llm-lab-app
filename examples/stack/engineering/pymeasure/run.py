"""PyMeasure: Claude sources a current through a simulated resistor with PyMeasure's own Keithley 2400 driver.

PyMeasure's `Keithley2400` class is the real driver. Instead of a GPIB cable it gets `SimulatedSMU`, a small Adapter
that answers the same SCPI commands and models a 4.7 kOhm resistor with a voltage compliance limit. The tool sources
a current, switches the output on and reads voltage and current back. The check works out V / I from those readings.
"""
import sys
import warnings
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))  # examples/stack
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # examples/stack/engineering
import shared  # noqa: E402

NAME = "engineering/pymeasure"
RESISTOR_OHMS = 4700.0


def make_adapter():
    """A PyMeasure Adapter that behaves like a Keithley 2400 with a resistor on its terminals."""
    from pymeasure.adapters import Adapter

    class SimulatedSMU(Adapter):
        """Stores every `COMMAND value` written to it; a `COMMAND?` is answered from storage, or from physics for measurements."""

        def __init__(self):
            super().__init__()
            self.state: dict[str, str] = {}
            self.reply = ""

        def _write(self, command, **kwargs):
            for part in command.split(";"):  # the driver chains commands with ;
                part = part.strip()
                if part.endswith("?"):
                    self.reply = self.answer(part)
                elif part:
                    key, _, value = part.partition(" ")
                    self.state[key.upper()] = value.strip()

        def _read(self, **kwargs):
            return self.reply

        def answer(self, command):
            """Answer a query. Measurement queries return V, I, R, time, status as the driver expects."""
            key = command.strip().rstrip("?").upper()
            if key.startswith(":MEASURE"):
                current = float(self.state.get(":SOURCE:CURRENT", "0"))
                compliance = float(self.state.get(":SENSE:VOLTAGE:PROTECTION", "21"))
                on = self.state.get("OUTPUT", "0") == "1"
                volts = max(-compliance, min(compliance, current * RESISTOR_OHMS)) if on else 0.0
                amps = volts / RESISTOR_OHMS
                return f"{volts:.9e},{amps:.9e},{RESISTOR_OHMS:.9e},0.0,0.0"
            if key == "*IDN":
                return "KEITHLEY INSTRUMENTS INC.,MODEL 2400,SIM0001,C30"
            return self.state.get(key, "0")

        def _read_bytes(self, count, break_on_termchar, **kwargs):
            raise NotImplementedError

        def _write_bytes(self, content, **kwargs):
            raise NotImplementedError

    return SimulatedSMU()


def smu_measure(current_ma: float, compliance_v: float = 20.0) -> dict:
    """Source a current with the Keithley 2400 driver and read back the voltage and current at the terminals."""
    from pymeasure.instruments.keithley import Keithley2400

    if not (-100 <= current_ma <= 100 and 0 < compliance_v <= 200):
        raise ValueError("current_ma must be within +-100 mA and compliance_v within 0 to 200 V")
    adapter = make_adapter()
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        smu = Keithley2400(adapter)
        smu.source_mode = "current"
        smu.compliance_voltage = float(compliance_v)
        smu.source_current = current_ma / 1000
        smu.source_enabled = True
        out = {"source_current_a": float(current_ma / 1000), "voltage_v": float(smu.voltage),
               "current_a": float(smu.current), "compliance_v": float(compliance_v),
               "in_compliance": abs(float(smu.voltage)) >= compliance_v}
        smu.source_enabled = False
    return out


TOOL = shared.Tool(
    "smu_measure",
    "Use a Keithley 2400 source-measure unit connected to the device under test: source a current (in milliamps) "
    "with a voltage compliance limit (volts), switch the output on, and return the measured voltage and current.",
    {"type": "object", "properties": {"current_ma": {"type": "number"}, "compliance_v": {"type": "number"}},
     "required": ["current_ma"]},
    smu_measure)

TASK = ("The device under test is a resistor. Source 2 mA through it with a 20 V compliance limit, then work out its "
        "resistance in ohms from the voltage and current the source-measure unit reports.")


def check(r: shared.AgentResult) -> tuple[bool, str]:
    call = r.last("smu_measure")
    if not call:
        return False, "smu_measure was never called successfully"
    out = call.output
    ohms = out["voltage_v"] / out["current_a"] if out["current_a"] else float("nan")
    ok = (not out["in_compliance"] and shared.close(ohms, RESISTOR_OHMS, rel=1e-3)
          and shared.number_in(r.text, RESISTOR_OHMS))
    return ok, f"{out['voltage_v']:.3f} V at {out['current_a'] * 1000:.3f} mA, so {ohms:.1f} ohm"


def main() -> None:
    try:
        lib = smu_measure(1.0)
    except ImportError:
        return shared.checks.skip(NAME, "pip install -r requirements.txt into this folder's .venv")
    want = 1e-3 * RESISTOR_OHMS  # Ohm's law: 1 mA x 4.7 kOhm = 4.7 V
    ok = shared.close(lib["voltage_v"], want, rel=1e-6)
    shared.finish(NAME, ok, f"Keithley2400 driver on a simulated 4.7 kOhm: 1 mA gives {lib['voltage_v']} V "
                  f"(Ohm's law: {want} V)", TASK, [TOOL], check)


if __name__ == "__main__":
    main()
