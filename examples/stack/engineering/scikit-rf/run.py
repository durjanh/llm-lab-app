"""scikit-rf: Claude designs an LC notch filter, and the network's own S-parameters give the notch frequency.

The tool builds a 50 ohm through line with a series L-C branch to ground (a shunt trap) from ideal lumped parts in
scikit-rf, writes the result to a Touchstone file, reads the file back and finds the frequency where |S21| is lowest.
The textbook value for a series L-C resonance is f = 1 / (2 pi sqrt(L C)).
"""
import math
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))  # examples/stack
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # examples/stack/engineering
import shared  # noqa: E402

NAME = "engineering/scikit-rf"
OUT = Path(tempfile.mkdtemp(prefix="stack-engineering-scikit-rf-"))  # fresh each run, so runs never share files


def notch(l_nh: float, c_pf: float) -> dict:
    """Build the trap, save it as Touchstone, read it back and report where S21 is lowest."""
    import numpy as np
    import skrf as rf

    if l_nh <= 0 or c_pf <= 0:
        raise ValueError("inductance and capacitance must be positive")
    freq = rf.Frequency(0.1, 3, 2001, "ghz")  # a fixed sweep, so the formula is not baked into the answer
    line = rf.media.DefinedGammaZ0(freq, z0=50)
    branch = line.inductor(l_nh * 1e-9) ** line.capacitor(c_pf * 1e-12) ** line.short()
    ntwk = line.shunt(branch)
    OUT.mkdir(exist_ok=True)
    ntwk.write_touchstone("trap", dir=str(OUT))
    back = rf.Network(str(OUT / "trap.s2p"))  # measure the saved file, not the object in memory
    s21_db = back.s_db[:, 1, 0]
    i = int(np.argmin(s21_db))
    return {"file": "trap.s2p", "points": int(len(back.f)), "notch_ghz": round(float(back.f[i]) / 1e9, 4),
            "s21_at_notch_db": round(float(s21_db[i]), 1), "s21_at_start_db": round(float(s21_db[0]), 2)}


TOOL = shared.Tool(
    "notch",
    "Build a 50 ohm through line with an ideal series inductor and capacitor from the line to ground, save its "
    "S-parameters as a Touchstone file, read them back and return the frequency in GHz where transmission (S21) is "
    "lowest. Inductance is in nanohenries, capacitance in picofarads.",
    {"type": "object", "properties": {"l_nh": {"type": "number"}, "c_pf": {"type": "number"}},
     "required": ["l_nh", "c_pf"]},
    notch)

EXPECTED = 1 / (2 * math.pi * math.sqrt(10e-9 * 2.5e-12)) / 1e9  # 1.0066 GHz
TASK = "I want to trap a 1 GHz interferer with a series inductor-capacitor branch to ground. Use L = 10 nH and C = 2.5 pF. At what frequency does the trap actually cut transmission the most?"


def check(r: shared.AgentResult) -> tuple[bool, str]:
    call = r.last("notch")
    if not call:
        return False, "notch was never called successfully"
    out = call.output
    ok = (call.input.get("l_nh") == 10 and call.input.get("c_pf") == 2.5 and shared.close(out["notch_ghz"], EXPECTED, rel=0.005)
          and out["s21_at_notch_db"] < -40 and shared.number_in(r.text, EXPECTED, rel=0.01))
    return ok, f"notch at {out['notch_ghz']} GHz, S21 {out['s21_at_notch_db']} dB (formula {EXPECTED:.4f})"


def main() -> None:
    try:
        lib = notch(20, 5)
    except ImportError:
        return shared.checks.skip(NAME, "pip install -r requirements.txt into this folder's .venv")
    want = 1 / (2 * math.pi * math.sqrt(20e-9 * 5e-12)) / 1e9
    ok = lib["points"] == 2001 and shared.close(lib["notch_ghz"], want, rel=0.002) and lib["s21_at_notch_db"] < -40
    shared.finish(NAME, ok, f"20 nH + 5 pF trap read back from .s2p, notch {lib['notch_ghz']} GHz (formula {want:.4f})",
                  TASK, [TOOL], check)


if __name__ == "__main__":
    main()
