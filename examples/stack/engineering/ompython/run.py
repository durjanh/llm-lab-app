"""OMPython: Claude simulates an RC circuit in OpenModelica and the result is checked against 5 * (1 - exp(-t / RC)).

OMPython is the Python client for OpenModelica's compiler, `omc`, which it talks to over ZeroMQ. omc is not installed
on this machine, so the script starts the official image in Docker (`openmodelica/openmodelica:v1.27.1-minimal`,
arm64 build, about 1 GB on disk), named `stack-engineering-ompython` and bound to 127.0.0.1 only, and removes it at the
end. The tool writes a Modelica model of a resistor charging a capacitor from a voltage step, has omc compile and
simulate it, and reads the capacitor voltage back with `val()`.

If omc is already running elsewhere, set OMC_PORT to its ZeroMQ port (a plain `tcp://host:port` address) and nothing
is started. Without Docker or omc the script SKIPs.
"""
import gc
import json
import math
import os
import socket
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))  # examples/stack
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # examples/stack/engineering
import shared  # noqa: E402
from common import config  # noqa: E402

NAME = "engineering/ompython"
IMAGE = "openmodelica/openmodelica:v1.27.1-minimal"
CONTAINER = "stack-engineering-ompython"
PORT = config.PORTS["engineering"][0] + 70  # 18970
ADDRESS = os.environ.get("OMC_PORT", f"tcp://127.0.0.1:{PORT}")
_session = None

MODEL = """model RC
  parameter Real R = {r};
  parameter Real C = {c};
  parameter Real Vin = {vin};
  Real v(start = 0, fixed = true) "capacitor voltage";
equation
  R * C * der(v) = Vin - v;
end RC;"""


def start_omc() -> None:
    """Pull the image if it is missing and start omc in a container, then wait until the port answers."""
    if subprocess.run(["docker", "image", "inspect", IMAGE], capture_output=True).returncode != 0:
        print(f"Pulling {IMAGE} (about 270 MB download)...")
        subprocess.run(["docker", "pull", "-q", IMAGE], check=True, capture_output=True)
    subprocess.run(["docker", "rm", "-f", CONTAINER], capture_output=True)
    # Not root (omc refuses to serve as root), and a writable working folder for the files omc generates.
    subprocess.run(["docker", "run", "-d", "--name", CONTAINER, "--user", "1000", "-w", "/tmp",
                    "-p", f"127.0.0.1:{PORT}:{PORT}", IMAGE, "omc", "--interactive=zmq",
                    f"--interactivePort={PORT}", "-d=zmqDangerousAcceptConnectionsFromAnywhere", "-z=stackeng"],
                   check=True, capture_output=True)
    deadline = time.time() + 60  # a cold start after a pull can take longer than a few seconds
    while time.time() < deadline:
        try:
            with socket.create_connection(("127.0.0.1", PORT), timeout=1):
                break
        except OSError:
            time.sleep(0.5)
    else:
        raise TimeoutError(f"omc did not open port {PORT} within 60 s; see `docker logs {CONTAINER}`")
    time.sleep(1)  # Docker accepts on the port before omc itself is ready; give it a moment


def stop_omc() -> None:
    """Close the session while omc is still there (its destructor sends quit()), then remove the container."""
    global _session
    _session = None
    gc.collect()
    subprocess.run(["docker", "rm", "-f", CONTAINER], capture_output=True)


def session():
    """One OMPython session for the run."""
    global _session
    if _session is None:
        from OMPython import OMCSessionPort

        _session = OMCSessionPort(ADDRESS, timeout=60)
    return _session


def simulate_rc(r_ohm: float, c_farad: float, v_in: float, t_s: float) -> dict:
    """Compile and simulate the RC model in omc, and return the capacitor voltage at t_s seconds."""
    if not (r_ohm > 0 and c_farad > 0 and t_s > 0):
        raise ValueError("r_ohm, c_farad and t_s must be positive")
    om = session()
    om.sendExpression("clear()")
    source = MODEL.format(r=float(r_ohm), c=float(c_farad), vin=float(v_in))
    if om.sendExpression(f"loadString({json.dumps(source)})") is not True:  # a JSON string is a valid Modelica string
        raise RuntimeError("omc could not load the model: " + str(om.sendExpression("getErrorString()"))[:300])
    result = om.sendExpression(f"simulate(RC, stopTime={float(t_s)}, numberOfIntervals=500, tolerance=1e-9)")
    if "The simulation finished successfully" not in str(result.get("messages", "")):
        raise RuntimeError("simulation failed: " + str(result.get("messages", ""))[:300])
    v = om.sendExpression(f"val(v, {float(t_s)})")
    return {"omc_version": str(om.sendExpression("getVersion()")), "r_ohm": float(r_ohm), "c_farad": float(c_farad),
            "v_in": float(v_in), "t_s": float(t_s), "v_at_t": float(v)}


TOOL = shared.Tool(
    "simulate_rc",
    "Simulate a resistor charging a capacitor from a voltage step in OpenModelica, starting with the capacitor empty. "
    "Returns the capacitor voltage at time t_s. Units: ohms, farads, volts, seconds.",
    {"type": "object", "properties": {"r_ohm": {"type": "number"}, "c_farad": {"type": "number"},
                                      "v_in": {"type": "number"}, "t_s": {"type": "number"}},
     "required": ["r_ohm", "c_farad", "v_in", "t_s"]},
    simulate_rc)

EXPECTED = 5 * (1 - math.exp(-2))  # 4.3233 V
TASK = ("A 2 kilohm resistor charges a 500 microfarad capacitor from a 5 V step, the capacitor starting empty. "
        "Simulate it and tell me the capacitor voltage after 2 seconds.")


def check(r: shared.AgentResult) -> tuple[bool, str]:
    call = r.last("simulate_rc")
    if not call:
        return False, "simulate_rc was never called successfully"
    out = call.output
    ok = (shared.close(out["r_ohm"] * out["c_farad"], 1.0, rel=1e-6) and out["t_s"] == 2
          and shared.close(out["v_at_t"], EXPECTED, rel=1e-3) and shared.number_in(r.text, EXPECTED))
    return ok, f"v(2 s) = {out['v_at_t']:.4f} V (5(1 - e^-2) = {EXPECTED:.4f})"


def main() -> None:
    try:
        import OMPython  # noqa: F401
    except ImportError:
        return shared.checks.skip(NAME, "pip install -r requirements.txt into this folder's .venv")
    own = "OMC_PORT" not in os.environ
    if own:
        if not shared.have("docker") or not shared.docker_ready():
            return shared.checks.skip(NAME, "omc is not installed: start Docker (the script runs the "
                                      f"{IMAGE} image), or install OpenModelica and set OMC_PORT")
        try:
            start_omc()
        except subprocess.CalledProcessError as e:
            return shared.checks.skip(NAME, f"could not start {IMAGE}: {(e.stderr or b'').decode()[:200]}")
    try:
        lib = simulate_rc(1000, 1e-3, 5, 1.0)  # time constant 1 s
        want = 5 * (1 - math.exp(-1))
        ok = shared.close(lib["v_at_t"], want, rel=1e-4)
        shared.finish(NAME, ok, f"{lib['omc_version']}: RC step at t = tau gives {lib['v_at_t']:.4f} V "
                      f"(5(1 - e^-1) = {want:.4f})", TASK, [TOOL], check)
    except Exception as e:
        shared.checks.report(NAME, False, f"{type(e).__name__}: {e}"[:300])
    finally:
        if own:
            stop_omc()


if __name__ == "__main__":
    main()
