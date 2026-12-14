"""Runs every SDK's tasks with that SDK's own virtual environment, and writes RESULTS.md (and RESULTS.json, which
the agent frameworks page reads).

    python examples/sdks/run_all.py                          # every SDK folder that has a .venv
    python examples/sdks/run_all.py langgraph crewai
    python examples/sdks/run_all.py --only 11_harness        # one task everywhere; the other results stay
    python examples/sdks/run_all.py --jobs 4                 # four SDKs at once (each SDK's tasks still in turn)
    SDK_MODEL=local python examples/sdks/run_all.py langgraph  # on the local model, into RESULTS-local.md
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from pathlib import Path

HERE = Path(__file__).resolve().parent
TASKS = ["00_hello", "01_structured", "02_tools", "03_mcp", "04_agent", "05_multi_agent", "06_streaming", "07_memory",
         "08_workflow", "09_rag", "10_tracing", "11_harness"]
ORDER = ["openai", "openai-agents", "claude", "agent-framework", "semantic-kernel", "autogen", "langchain", "langgraph", "crewai", "strands", "pydantic-ai",
         "agno", "camel", "llamaindex", "google-adk", "gemini", "bedrock-agents", "codex"]
CHILD_ENV: dict[str, str] | None = None  # the scripts' environment, when the run adds to it (see main)


def stdlib_only(sdk: Path) -> bool:
    """A folder whose requirements.txt lists no packages (only comments) has no .venv: it runs on the lab's own."""
    req = sdk / "requirements.txt"
    return req.is_file() and not any(l.strip() and not l.lstrip().startswith("#") for l in req.read_text().splitlines())


def run(sdk: Path, task: str) -> tuple[str, float]:
    script = sdk / f"{task}.py"
    if not script.exists():
        return "—", 0.0
    python = (HERE.parents[1] if stdlib_only(sdk) else sdk) / ".venv" / "bin" / "python"
    args = [str(python), str(script)] + (["--auto-approve"] if task == "04_agent" else [])
    start = time.time()
    try:
        out = subprocess.run(args, capture_output=True, text=True, timeout=300, cwd=HERE.parents[1], env=CHILD_ENV)
        text = out.stdout + out.stderr
    except subprocess.TimeoutExpired:
        return "TIMEOUT", time.time() - start
    found = re.findall(r"^(PASS|FAIL|SKIP) " + task, text, flags=re.M)  # SKIP: the SDK needs an account this machine lacks
    result = found[-1] if found else "ERROR"
    if result not in ("PASS", "SKIP"):  # keep the whole output of a failure, to see what the model did
        (HERE / "logs").mkdir(exist_ok=True)
        (HERE / "logs" / f"{sdk.name}-{task}.log").write_text(text)
    return result, time.time() - start


def main() -> None:
    global CHILD_ENV

    def ready(name: str) -> bool:
        return (HERE / name / ".venv").exists() or stdlib_only(HERE / name)

    def position(name: str) -> int:
        return ORDER.index(name) if name in ORDER else 99

    args = sys.argv[1:]
    only, jobs = TASKS, 1
    if "--jobs" in args:  # several SDKs at once: each has its own .venv and row, so they do not share anything
        i = args.index("--jobs")
        value = args[i + 1] if i + 1 < len(args) else ""
        if not value.isdigit() or int(value) < 1:
            sys.exit("--jobs takes a number of SDKs to run at once, such as --jobs 4")
        jobs, args = int(value), args[:i] + args[i + 2:]
    if "--only" in args:  # rerun just these tasks; every other result stays as it was
        i = args.index("--only")
        only = [t for t in args[i + 1].split(",") if t] if i + 1 < len(args) else []
        args = args[:i] + args[i + 2:]
        unknown = [t for t in only if t not in TASKS]
        if unknown or not only:
            sys.exit(f"--only takes task names from: {', '.join(TASKS)}")
    wanted = args or [d.name for d in sorted(HERE.iterdir()) if ready(d.name)]
    sdks = sorted(wanted, key=position)
    local = os.environ.get("SDK_MODEL", "").strip().lower() == "local"
    if local:
        # The scripts' own settings (.env included), so this looks at the server they would use.
        sys.path.insert(0, str(Path(__file__).resolve().parent))
        from shared import config

        if not config.local_server_up(config.LOCAL_OPENAI_URL):  # the scripts would fall back to paid models
            sys.exit("run_all.py stops here instead: a run on the hosted models is not a local run. Start the local "
                     "model, or run without SDK_MODEL to use the hosted models on purpose.")
        CHILD_ENV = {**os.environ, "SDK_LOCAL_UP": "1"}  # checked once here, so each script need not look again
        if jobs > 1:
            print("--jobs is ignored on the local model: one model server answers one request well at a time.")
            jobs = 1
    results = HERE / ("RESULTS-local.md" if local else "RESULTS.md")
    old: dict[str, dict[str, str]] = {}  # each SDK's last result per task, read by the header's task names
    if results.exists():
        header: list[str] = []
        for line in results.read_text().splitlines():
            cells = [c.strip() for c in line.strip("|").split("|")]
            if not line.startswith("| "):
                continue
            if cells[0] == "SDK":
                header = cells[1:]
                dropped = [t for t in header if t not in TASKS]
                if dropped:
                    print(f"{results.name} columns no longer in TASKS, dropped: {', '.join(dropped)}", flush=True)
            elif header and len(cells) == len(header) + 1:
                old[cells[0]] = dict(zip(header, cells[1:]))
    today = date.today().isoformat()
    # The day each result was run, kept in the JSON copy: a rerun of some tasks dates only those. Results from before
    # dates were kept take the date the old file was written.
    saved = json.loads(results.with_suffix(".json").read_text()) if results.with_suffix(".json").exists() else {}
    written = re.search(r"Last run on (\d{4}-\d\d-\d\d)", results.read_text()) if results.exists() else None
    before = saved.get("date") or (written.group(1) if written else today)
    ran = {n: {t: saved.get("ran", {}).get(n, {}).get(t, before) for t in row if row[t] != "—"} for n, row in old.items()}
    missing = [name for name in sdks if not ready(name)]  # only ever ones named on the command line
    for name in missing:  # not set up: say so and keep its last results, rather than record import errors
        print(f"{name}: no .venv, so not run (see examples/sdks/README.md to set it up)", flush=True)

    def run_sdk(name: str) -> None:
        row = old[name]
        for task in only:
            result, secs = run(HERE / name, task)
            row[task] = f"{result} {secs:.0f}s" if result != "—" else result
            if result != "—":
                ran[name][task] = today
            print(f"{name:16} {task:15} {result:7} {secs:5.1f}s", flush=True)

    to_run = [n for n in sdks if n not in missing]
    for name in to_run:  # every row first, so the threads below only write into their own
        old.setdefault(name, {})
        ran.setdefault(name, {})
    with ThreadPoolExecutor(max_workers=jobs) as pool:
        list(pool.map(run_sdk, to_run))
    order = sorted(old, key=position)
    rows = [f"| {n} | " + " | ".join(old[n].get(t, "—") for t in TASKS) + " |" for n in order]
    table = "| SDK | " + " | ".join(TASKS) + " |\n|---|" + "---|" * len(TASKS) + "\n" + "\n".join(rows)
    model = "the local model (SDK_MODEL=local)" if local else "the hosted models"
    dates = {n: {t: ran[n][t] for t in TASKS if t in ran.get(n, {}) and old[n].get(t, "—") != "—"} for n in order}
    latest = max((d for row in dates.values() for d in row.values()), default=before)
    results.write_text(f"# Results\n\nLast run on {latest} with `run_all.py`, on {model} (task 4 with "
                       "`--auto-approve`). It replaces only the results it ran, so others keep their earlier dates, "
                       "which RESULTS.json records for each result. SKIP means the SDK needs an account this machine "
                       "lacks.\n\n" + table + "\n")
    # The same table for the page, so it never parses Markdown, with the day each result was run:
    # {"date": the latest, "local", "tasks", "results": {sdk: {task: cell}}, "ran": {sdk: {task: day}}}.
    results.with_suffix(".json").write_text(json.dumps(
        {"date": latest, "local": local, "tasks": TASKS,
         "results": {n: {t: old[n].get(t, "—") for t in TASKS} for n in order}, "ran": dates},
        indent=1, ensure_ascii=False) + "\n")
    print(f"\nWrote {results} and {results.with_suffix('.json').name}")
    if missing:  # asked for by name but not run: a failure, so a script that names SDKs does not count it as passed
        sys.exit(f"Not run, as they have no .venv: {', '.join(missing)}")


if __name__ == "__main__":
    main()
