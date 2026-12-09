"""capellambse: Claude questions the Logical Architecture of Capella's In-Flight Entertainment System sample.

Capella is the open-source MBSE tool (Eclipse) that models systems in layers: operational, system, logical, physical.
capellambse reads its model files from Python. The sample model is downloaded once from the Eclipse Capella samples
mirror into a cache in the system temp folder, checked against a pinned SHA-256, and loaded from there. It is not in
the repository. The library check compares capellambse's counts with a count made another way: matching the element
types in the raw .capella XML. The tools then query the loaded model.
"""
import hashlib
import re
import shutil
import sys
import tempfile
import urllib.request
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))  # examples/stack
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # examples/stack/engineering
import shared  # noqa: E402

NAME = "engineering/capellambse"
URL = "https://ftp.halifax.rwth-aachen.de/eclipse/capella/samples/6.1.0/InFlightEntertainmentSystem.zip"
SHA256 = "57914d55c875f7e934224379c082ce19ddb85b866a20689cf5fcd3512fb7c948"
CACHE = Path(tempfile.gettempdir()) / "stack-engineering-capellambse"
MODEL = CACHE / "In-Flight Entertainment System"
_model = None


def fetch_model() -> Path:
    """Download the sample zip once, check its hash, unpack it, and return the model folder."""
    if all((MODEL / f"In-Flight Entertainment System.{ext}").exists() for ext in ("aird", "capella")):
        return MODEL
    CACHE.mkdir(exist_ok=True)
    zip_path = CACHE / "ife.zip"
    with urllib.request.urlopen(URL, timeout=60) as r:
        data = r.read()
    if hashlib.sha256(data).hexdigest() != SHA256:
        raise ValueError("the downloaded sample model does not match the pinned SHA-256")
    zip_path.write_bytes(data)
    unpacked = Path(tempfile.mkdtemp(dir=CACHE))  # unpack beside the cache, then move in, so a stopped run leaves no half model
    with zipfile.ZipFile(zip_path) as z:
        z.extractall(unpacked)
    shutil.rmtree(MODEL, ignore_errors=True)
    (unpacked / MODEL.name).rename(MODEL)
    shutil.rmtree(unpacked, ignore_errors=True)
    return MODEL


def model():
    """The loaded Capella model (loaded once)."""
    global _model
    if _model is None:
        import capellambse
        _model = capellambse.MelodyModel(str(fetch_model()))
    return _model


def raw_counts() -> tuple[int, int]:
    """Count logical components and logical functions by matching element types in the raw .capella XML."""
    xml = (MODEL / "In-Flight Entertainment System.capella").read_text(encoding="utf-8")
    return (len(re.findall(r'xsi:type="org\.polarsys\.capella\.core\.data\.la:LogicalComponent"', xml)),
            len(re.findall(r'xsi:type="org\.polarsys\.capella\.core\.data\.la:LogicalFunction"', xml)))


def logical_counts() -> dict:
    """Count the logical components (split into actors and system components) and logical functions."""
    m = model()
    comps = list(m.la.all_components)
    actors = sum(1 for c in comps if c.is_actor)
    return {"logical_components": len(comps), "actors": actors, "non_actor_components": len(comps) - actors,
            "logical_functions": len(m.la.all_functions)}


def busiest_component() -> dict:
    """The non-actor logical component with the most allocated logical functions."""
    rows = sorted(((len(c.allocated_functions), c.name) for c in model().la.all_components if not c.is_actor),
                  reverse=True)
    return {"component": rows[0][1], "allocated_functions": rows[0][0], "runner_up": rows[1][1],
            "runner_up_functions": rows[1][0]}


TOOLS = [
    shared.Tool("logical_counts", "Count the logical components (with actors and non-actors split out) and the logical "
                "functions in the Capella model's Logical Architecture.",
                {"type": "object", "properties": {}}, logical_counts),
    shared.Tool("busiest_component", "Find the logical component (not an actor) that has the most logical functions "
                "allocated to it, and the runner-up.", {"type": "object", "properties": {}}, busiest_component),
]

TASK = ("In the In-Flight Entertainment System Capella model, how many logical functions does the Logical "
        "Architecture have (write it as a digit), and which logical component, not counting actors, has the most "
        "functions allocated to it?")


def check(r: shared.AgentResult) -> tuple[bool, str]:
    a, b = r.last("logical_counts"), r.last("busiest_component")
    if not a or not b:
        return False, "both tools must be called successfully"
    ok = (a.output["logical_functions"] == 64 and b.output["component"] == "Seat TV Airline-Specific Interactions Manager"
          and shared.number_in(r.text, 64) and "Seat TV Airline-Specific Interactions Manager" in r.text)
    return ok, f"{a.output['logical_functions']} logical functions, busiest component {b.output['component']} ({b.output['allocated_functions']})"


def main() -> None:
    try:
        import capellambse  # noqa: F401
    except ImportError:
        return shared.checks.skip(NAME, "pip install -r requirements.txt into this folder's .venv")
    try:
        fetch_model()
    except OSError as e:
        return shared.checks.skip(NAME, f"needs network once to download the Capella sample from {URL} ({e})")
    comps, funcs = raw_counts()
    got = logical_counts()
    ok = (got["logical_components"] == comps == 23 and got["logical_functions"] == funcs == 64
          and got["actors"] == 4)
    shared.finish(NAME, ok, f"capellambse found {got['logical_components']} logical components and "
                  f"{got['logical_functions']} functions; the raw XML holds {comps} and {funcs}", TASK, TOOLS, check)


if __name__ == "__main__":
    main()
