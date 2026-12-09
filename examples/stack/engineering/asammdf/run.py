"""asammdf: Claude reads a recorded engine-speed channel from an MDF4 measurement file and reports statistics.

A 10 s ramp (800 rpm plus 200 rpm per second, sampled at 100 Hz) is written to an MDF4 file. The tool reopens the
saved file and works out the maximum, mean and time above a threshold from the stored samples. The library check
compares these with numpy on the source data and with the straight-line formula.
"""
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))  # examples/stack
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # examples/stack/engineering
import shared  # noqa: E402

NAME = "engineering/asammdf"
OUT = Path(tempfile.mkdtemp(prefix="stack-engineering-asammdf-"))  # fresh each run, so runs never share files
PATH = OUT / "drive.mf4"


def source():
    import numpy as np
    t = np.round(np.arange(1001) * 0.01, 2)
    return t, 800.0 + 200.0 * t


def record() -> None:
    """Write the engine-speed ramp to an MDF4 file."""
    from asammdf import MDF, Signal
    t, rpm = source()
    mdf = MDF(version="4.10")
    mdf.append(Signal(samples=rpm, timestamps=t, name="EngineSpeed", unit="rpm"))
    OUT.mkdir(exist_ok=True)
    mdf.save(PATH, overwrite=True)
    mdf.close()


def signal_stats(channel: str, threshold: float) -> dict:
    """Open the saved MDF4 file, read the channel, and report its max, mean and the time spent above the threshold."""
    from asammdf import MDF
    if not PATH.exists():
        record()
    with MDF(PATH) as mdf:
        sig = mdf.get(channel)
        values, times = sig.samples, sig.timestamps
        dt = float(times[1] - times[0])
        return {"channel": channel, "unit": sig.unit, "samples": int(len(values)), "duration_s": round(float(times[-1] - times[0]), 3),
                "max": float(values.max()), "mean": round(float(values.mean()), 3), "threshold": threshold,
                "seconds_above_threshold": round(float((values > threshold).sum() * dt), 3)}


TOOL = shared.Tool(
    "signal_stats",
    "Open the recorded drive file (an MDF4 measurement with the channel EngineSpeed, in rpm) and return the channel's "
    "maximum, mean and the number of seconds it spent above a threshold.",
    {"type": "object", "properties": {"channel": {"type": "string"}, "threshold": {"type": "number"}},
     "required": ["channel", "threshold"]},
    signal_stats)

EXPECTED = 3.98  # samples above 2005 rpm: t > 6.025 s, so 6.03 to 10.00 s is 398 samples of 10 ms
TASK = ("The drive was recorded in an MDF4 file with an EngineSpeed channel. For how many seconds was the engine "
        "above 2005 rpm, and what was the maximum speed?")


def check(r: shared.AgentResult) -> tuple[bool, str]:
    call = r.last("signal_stats")
    if not call:
        return False, "signal_stats was never called successfully"
    out = call.output
    ok = (shared.close(out["seconds_above_threshold"], EXPECTED) and shared.close(out["max"], 2800)
          and shared.number_in(r.text, EXPECTED) and shared.number_in(r.text, 2800))
    return ok, f"{out['seconds_above_threshold']} s above {out['threshold']}, max {out['max']} {out['unit']}"


def main() -> None:
    try:
        import numpy as np
        record()
        lib = signal_stats("EngineSpeed", 2005)
    except ImportError:
        return shared.checks.skip(NAME, "pip install -r requirements.txt into this folder's .venv")
    t, rpm = source()
    ok = (lib["samples"] == 1001 and lib["max"] == float(rpm.max()) and abs(lib["mean"] - 1800) < 1e-6
          and abs(lib["seconds_above_threshold"] - float((rpm > 2005).sum() * 0.01)) < 1e-9
          and abs(lib["seconds_above_threshold"] - (10 - 6.025)) < 0.01)
    shared.finish(NAME, ok, f"MDF4 round trip: max {lib['max']}, mean {lib['mean']} (expected 2800 and 1800), "
                  f"{lib['seconds_above_threshold']} s above 2005", TASK, [TOOL], check)


if __name__ == "__main__":
    main()
