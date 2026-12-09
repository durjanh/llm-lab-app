"""nidaqmx: Claude reads an analogue input on a National Instruments DAQ device (SKIPs on this Mac).

The tool opens a DAQmx task, adds a voltage input channel, sets a finite sample clock, reads the samples and returns
their mean. That needs the NI-DAQmx driver, which exists for Windows and Linux only, and a device (a real one, or a
simulated one made in NI MAX or with `nidaqmxconfig`). On a machine without them this script checks the parts that
work with no driver (the package imports and its constants match NI's C header) and then SKIPs saying what is missing.

Set NIDAQMX_DEVICE (default Dev1) and NIDAQMX_CHANNEL (default ai0) to point it at your device.
"""
import os
import statistics
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))  # examples/stack
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # examples/stack/engineering
import shared  # noqa: E402

NAME = "engineering/nidaqmx"
CHANNEL = f"{os.environ.get('NIDAQMX_DEVICE', 'Dev1')}/{os.environ.get('NIDAQMX_CHANNEL', 'ai0')}"


def read_voltage(samples: int, rate_hz: float, min_v: float = -10.0, max_v: float = 10.0) -> dict:
    """Read a finite number of voltage samples from the analogue input and return them with their mean."""
    import nidaqmx
    from nidaqmx.constants import AcquisitionType, TerminalConfiguration

    if not (1 <= samples <= 10000 and 1 <= rate_hz <= 1_000_000 and min_v < max_v):
        raise ValueError("samples must be 1 to 10000, rate_hz 1 to 1e6, and min_v below max_v")
    with nidaqmx.Task() as task:
        task.ai_channels.add_ai_voltage_chan(CHANNEL, terminal_config=TerminalConfiguration.DEFAULT,
                                             min_val=min_v, max_val=max_v)
        task.timing.cfg_samp_clk_timing(rate_hz, sample_mode=AcquisitionType.FINITE, samps_per_chan=samples)
        data = [float(v) for v in task.read(number_of_samples_per_channel=samples, timeout=10.0 + samples / rate_hz)]
    return {"channel": CHANNEL, "count": len(data), "mean_v": float(statistics.fmean(data)),
            "min_v": min(data), "max_v": max(data), "first_samples": data[:5]}


TOOL = shared.Tool(
    "read_voltage",
    "Read a finite burst of voltage samples from the DAQ device's analogue input channel and return the count, mean, "
    "minimum and maximum in volts.",
    {"type": "object", "properties": {"samples": {"type": "integer"}, "rate_hz": {"type": "number"},
                                      "min_v": {"type": "number"}, "max_v": {"type": "number"}},
     "required": ["samples", "rate_hz"]},
    read_voltage)

TASK = f"Read 100 voltage samples at 1000 Hz from {CHANNEL} (range -10 to 10 V). What is the mean voltage?"


def check(r: shared.AgentResult) -> tuple[bool, str]:
    call = r.last("read_voltage")
    if not call:
        return False, "read_voltage was never called successfully"
    out = call.output
    # No known right answer for an arbitrary device, so the mean must agree with the samples it was made from.
    ok = out["count"] == 100 and -10 <= out["min_v"] <= out["mean_v"] <= out["max_v"] <= 10 \
        and shared.number_in(r.text, out["mean_v"], rel=0.05)
    return ok, f"{out['count']} samples, mean {out['mean_v']:.4f} V"


def main() -> None:
    try:
        import nidaqmx
        from nidaqmx.constants import AcquisitionType, TerminalConfiguration
    except ImportError:
        return shared.checks.skip(NAME, "pip install -r requirements.txt into this folder's .venv")
    # NI's C header (NIDAQmx.h) defines DAQmx_Val_FiniteSamps = 10178 and DAQmx_Val_RSE = 10083.
    ok = AcquisitionType.FINITE.value == 10178 and TerminalConfiguration.RSE.value == 10083
    detail = f"nidaqmx {nidaqmx.__version__} imports; FINITE={AcquisitionType.FINITE.value}, RSE={TerminalConfiguration.RSE.value}"
    if not ok:
        return shared.checks.report(NAME, False, "constants differ from NIDAQmx.h: " + detail)
    try:
        with nidaqmx.Task():
            pass
    except nidaqmx.errors.DaqNotSupportedError:
        return shared.checks.skip(NAME, f"{detail}; the NI-DAQmx driver is not available on macOS: run on Windows "
                                  "or Linux with NI-DAQmx installed and a device (or a simulated one from NI MAX)")
    except Exception as e:  # driver missing on a supported OS, or a driver fault
        return shared.checks.skip(NAME, f"{detail}; no usable NI-DAQmx driver ({type(e).__name__}): install it "
                                  "from ni.com/downloads")
    shared.finish(NAME, ok, detail, TASK, [TOOL], check)


if __name__ == "__main__":
    main()
