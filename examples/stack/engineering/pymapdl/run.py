"""PyMAPDL: Claude solves a cantilever beam in Ansys MAPDL and the tip deflection is checked against PL³/3EI.

PyMAPDL drives a running Ansys MAPDL (the solver) from Python, so it needs a licensed Ansys install, or a remote MAPDL
reached through PYMAPDL_IP. Without one this example cannot solve. It still checks that the package imports and that
the MAPDL input it would send is built correctly, and then reports SKIP with what to install or set.
"""
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))  # examples/stack
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # examples/stack/engineering
import shared  # noqa: E402

NAME = "engineering/pymapdl"
E = 210e9  # Pa, steel


def beam_commands(length: float, width: float, height: float, load: float, elements: int = 10) -> list[str]:
    """The MAPDL input for a cantilever: BEAM188, a rectangular section, the left end fixed, a point load downwards."""
    if not (length > 0 and width > 0 and height > 0 and elements >= 1):
        raise ValueError("length, width and height must be positive")
    return [
        "/PREP7", "ET,1,BEAM188", f"MP,EX,1,{E}", "MP,PRXY,1,0.3",
        "SECTYPE,1,BEAM,RECT", f"SECDATA,{width},{height}",
        "N,1,0,0,0", f"N,{elements + 1},{length},0,0", f"FILL,1,{elements + 1}", "N,9999,0,1,0",  # 9999 orients the beam
        *[f"E,{i},{i + 1},9999" for i in range(1, elements + 1)],
        "D,1,ALL", f"F,{elements + 1},FY,{-load}", "FINISH", "/SOLU", "ANTYPE,STATIC", "SOLVE", "FINISH",
    ]


def solve_cantilever(length: float, width: float, height: float, load: float) -> dict:
    """Launch MAPDL, solve the beam and read the tip deflection from the solution (metres, newtons)."""
    from ansys.mapdl.core import launch_mapdl

    elements = 10
    mapdl = launch_mapdl(loglevel="ERROR")
    try:
        mapdl.clear()
        mapdl.input_strings("\n".join(beam_commands(length, width, height, load, elements)))
        mapdl.post1()
        mapdl.set(1, 1)
        tip = float(mapdl.get("TIPY", "NODE", elements + 1, "U", "Y"))
        return {"tip_deflection_m": round(abs(tip), 6), "elements": elements}
    finally:
        mapdl.exit()


def reference(length: float, width: float, height: float, load: float) -> float:
    """Tip deflection of a cantilever with an end load: P·L³ / (3·E·I), with I = b·h³/12."""
    return load * length ** 3 / (3 * E * width * height ** 3 / 12)


def missing() -> str:
    """What the machine lacks to run MAPDL, or an empty string if it can."""
    if os.environ.get("PYMAPDL_IP"):
        return ""
    try:
        from ansys.mapdl.core.launcher import get_default_ansys_path
        if get_default_ansys_path()[0]:  # an installed Ansys found in the usual places
            return ""
    except Exception:
        pass
    if os.environ.get("PYMAPDL_MAPDL_EXEC"):
        return ""
    return ("a licensed Ansys MAPDL: install Ansys and set PYMAPDL_MAPDL_EXEC to its executable (or have it found "
            "automatically), or point PYMAPDL_IP and PYMAPDL_PORT at a running remote MAPDL")


TOOL = shared.Tool(
    "solve_cantilever",
    "Solve a steel cantilever beam (E = 210 GPa) in Ansys MAPDL: fixed at one end, a point load at the free end. "
    "Returns the tip deflection in metres. Sizes in metres, load in newtons.",
    {"type": "object", "properties": {
        "length": {"type": "number"}, "width": {"type": "number"}, "height": {"type": "number"},
        "load": {"type": "number"}},
     "required": ["length", "width", "height", "load"]},
    solve_cantilever)

EXPECTED = reference(1.0, 0.02, 0.04, 1000.0)  # 0.014881 m
TASK = ("A steel cantilever beam is 1 m long with a 20 mm wide, 40 mm deep rectangular section, fixed at one end. "
        "A 1000 N load pushes down on the free end. Solve it and tell me the tip deflection in millimetres.")


def check(r: shared.AgentResult) -> tuple[bool, str]:
    call = r.last("solve_cantilever")
    if not call:
        return False, "solve_cantilever was never called successfully"
    m = call.output["tip_deflection_m"]
    ok = shared.close(m, EXPECTED, rel=0.03) and shared.number_in(r.text, EXPECTED * 1000, rel=0.03)
    return ok, f"MAPDL tip deflection {m * 1000:.3f} mm, P·L³/3EI gives {EXPECTED * 1000:.3f} mm"


def main() -> None:
    try:
        import ansys.mapdl.core  # noqa: F401
    except ImportError:
        return shared.checks.skip(NAME, "pip install -r requirements.txt into this folder's .venv")
    cmds = beam_commands(1.0, 0.02, 0.04, 1000.0)
    built = cmds[0] == "/PREP7" and "SOLVE" in cmds and sum(c.startswith("E,") for c in cmds) == 10
    detail = f"package imports and {len(cmds)} MAPDL commands build (expected tip {EXPECTED * 1000:.3f} mm)"
    if not built:
        return shared.checks.report(NAME, False, "the MAPDL input did not build")
    need = missing()
    if need:
        print(f"Library check: ok, {detail}")
        return shared.checks.skip(NAME, f"{detail}; needs {need}")
    shared.finish(NAME, True, detail, TASK, [TOOL], check)


if __name__ == "__main__":
    main()
