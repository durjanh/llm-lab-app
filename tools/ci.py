"""The lab's CI, in one place: GitHub Actions runs it, and so can you or a coding agent, from the command line.

    python tools/ci.py                     the areas whose files changed since they last passed (the rest are skipped)
    python tools/ci.py --since origin/main  only the areas a branch changes, as a pull request's CI does
    python tools/ci.py --all                every area, ignoring what passed before
    python tools/ci.py --coverage           also gate on every line changed since --base (origin/main) being covered
    python tools/ci.py --list               say what would run and why, and run nothing
    python tools/ci.py frontend            just the areas named

It never does the same work twice. Each area has a fingerprint, a hash of every file it reads; when an area passes,
the fingerprint is kept in generated/ci-cache/, with its coverage report when there is one. A later run skips an area
whose fingerprint is unchanged and reuses that report, so the coverage gate still sees it. CI restores the same folder
between runs, so a push that only touches the frontend does not run the backend's four minutes of tests again.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import time
from dataclasses import dataclass, field
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / "generated" / "ci-cache"
COVERAGE = ROOT / "generated" / "coverage"
PY = sys.executable
# Never passed to the checks: the tests use fakes, and under the CI-fixing agent they run a branch's code.
SECRETS = ("ANTHROPIC_API_KEY", "GH_TOKEN", "GITHUB_TOKEN", "OPENAI_API_KEY", "AZURE_OPENAI_API_KEY")


@dataclass(frozen=True)
class Area:
    name: str
    paths: tuple[str, ...]  # what the area reads: a change here means it must run again
    steps: tuple[tuple[str, ...], ...]
    cwd: str = "."
    skip: tuple[str, ...] = ()  # inside `paths`, but not read by the area's checks
    covered: tuple[tuple[str, ...], ...] = ()  # the steps to run instead with --coverage
    report: str = ""  # the coverage report those steps write, relative to the repo root
    env: dict[str, str] = field(default_factory=dict)


AREAS = {
    a.name: a for a in [
        # The backend's tests read much of the repo (examples, infra, workflows, .env.example), so it is everything but
        # what it is known not to read. Its practice project's failing tests are deliberate and never run here.
        Area("backend",
             paths=("",),
             skip=("frontend/", "dotnet/", "examples/stack/", "examples/sdks/", "python/coding_project/"),
             steps=((PY, "-m", "pytest", "backend", "-q", "-p", "no:cacheprovider"),),
             covered=((PY, "-m", "pytest", "backend", "-q", "-p", "no:cacheprovider", "--cov=backend/app",
                       "--cov=python", "--cov=tools", "--cov-report=xml:generated/coverage/backend.xml",
                       "--cov-report="),),
             report="generated/coverage/backend.xml",
             env={"COVERAGE_FILE": str(COVERAGE / ".coverage")}),
        Area("frontend",
             paths=("frontend/",),
             skip=("frontend/dist/", "frontend/node_modules/"),
             cwd="frontend",
             steps=(("npm", "run", "typecheck"), ("npx", "vitest", "run"), ("npx", "vite", "build")),
             covered=(("npm", "run", "typecheck"),
                      ("npx", "vitest", "run", "--coverage.enabled", "--coverage.reporter=cobertura",
                       "--coverage.reportsDirectory=../generated/coverage/frontend", "--coverage.include=src/**"),
                      ("npx", "vite", "build")),
             report="generated/coverage/frontend/cobertura-coverage.xml"),
        Area("stack",
             paths=("examples/stack/run_all.py", "examples/stack/test_run_all.py", "examples/stack/engineering/shared.py",
                    "examples/stack/engineering/test_shared.py"),
             steps=((PY, "-m", "pytest", "examples/stack/test_run_all.py", "examples/stack/engineering/test_shared.py",
                     "-q", "-p", "no:cacheprovider"),)),
    ]
}


def git(*args: str) -> list[str]:
    out = subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True, check=True).stdout
    return [line for line in out.splitlines() if line]


def files(area: Area) -> list[str]:
    """Every file the area reads: tracked, and new files git does not ignore, under its paths."""
    found = git("ls-files", "-co", "--exclude-standard", "--", *(p or "." for p in area.paths))  # "" is the repo
    return sorted(f for f in set(found) if not f.startswith(area.skip) and (ROOT / f).is_file())


def commands(area: Area, coverage: bool) -> tuple[tuple[str, ...], ...]:
    """What the area runs: its measured steps with --coverage, when it has any; otherwise its plain steps."""
    return area.covered if coverage and area.covered else area.steps


def fingerprint(area: Area, coverage: bool) -> str:
    """A hash of the area's files and of what it runs: equal fingerprints mean the same checks on the same input."""
    steps = [["python" if arg == PY else arg for arg in step] for step in commands(area, coverage)]
    h = hashlib.sha256(json.dumps([steps, area.cwd]).encode())  # not the interpreter's path: CI plans with another
    for f in files(area):
        h.update(f.encode() + b"\0" + (ROOT / f).read_bytes() + b"\0")
    return h.hexdigest()


def changed_since(ref: str) -> set[str]:
    """Files a branch changes against `ref`, committed or not, new files included."""
    return set(git("diff", "--name-only", f"{ref}...HEAD")) | set(git("diff", "--name-only", "HEAD")) | set(
        git("ls-files", "-o", "--exclude-standard"))


def touches(area: Area, changed: set[str]) -> bool:
    return any(f.startswith(area.paths) and not f.startswith(area.skip) for f in changed)


def entry(area: Area, coverage: bool) -> Path:
    """Where a pass is kept: one entry for the plain checks and one for the measured ones, so running one never
    forgets the other (an agent runs the tests, then the coverage gate)."""
    return CACHE / f"{area.name}{'.coverage' if coverage and area.covered else ''}.json"


def cached(area: Area, coverage: bool = False) -> dict | None:
    try:
        return json.loads(entry(area, coverage).read_text())
    except (OSError, ValueError):
        return None


def remember(area: Area, fp: str, coverage: bool) -> None:
    """Keeps a pass, and the coverage report it wrote, so an unchanged area can be skipped next time. A measured pass
    ran the plain checks too, so it counts for both."""
    CACHE.mkdir(parents=True, exist_ok=True)
    now = round(time.time())
    kept = {"fingerprint": fp, "passed_at": now}
    if coverage and area.covered:
        if area.report and (ROOT / area.report).exists():
            shutil.copyfile(ROOT / area.report, CACHE / f"{area.name}.coverage.xml")
            kept["report"] = True
        entry(area, False).write_text(json.dumps({"fingerprint": fingerprint(area, False), "passed_at": now}))
    entry(area, coverage).write_text(json.dumps(kept))


def reuse_report(area: Area) -> None:
    """Puts back the coverage report kept from the last pass, for the gate."""
    kept = CACHE / f"{area.name}.coverage.xml"
    if area.report and kept.exists():
        (ROOT / area.report).parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(kept, ROOT / area.report)


@dataclass
class Plan:
    area: Area
    fingerprint: str
    run: bool
    why: str


def plan(names: list[str], since: str | None, everything: bool, coverage: bool) -> list[Plan]:
    """What to run and why: unchanged against `since` is left out; unchanged since the last pass is skipped."""
    changed = changed_since(since) if since else None
    out = []
    for name in names:
        area = AREAS[name]
        if changed is not None and not touches(area, changed):
            continue
        fp = fingerprint(area, coverage)
        hit = cached(area, coverage)
        if everything or not hit or hit.get("fingerprint") != fp:
            out.append(Plan(area, fp, True, "changed since it last passed" if hit else "never passed here"))
        elif coverage and area.report and not (hit.get("report") and (CACHE / f"{name}.coverage.xml").exists()):
            out.append(Plan(area, fp, True, "no kept coverage report"))
        else:
            out.append(Plan(area, fp, False, "unchanged since it last passed"))
    return out


def run(area: Area, coverage: bool) -> bool:
    """Runs the area's steps in order and stops at the first that fails."""
    env = {k: v for k, v in os.environ.items() if k not in SECRETS} | area.env
    if coverage:
        COVERAGE.mkdir(parents=True, exist_ok=True)  # where the reports and the coverage data file go
    for step in commands(area, coverage):
        print(f"$ ({area.cwd}) {' '.join(step)}", flush=True)
        if subprocess.run(step, cwd=ROOT / area.cwd, env=env).returncode != 0:
            return False
    return True


def gate(base: str, show: bool, areas: list[Area]) -> bool:
    """Every line changed since `base` covered, from the reports these areas wrote or that were kept for them."""
    reports = [a.report for a in areas if a.report and (ROOT / a.report).exists()]
    if not reports:
        print("No coverage reports: nothing to gate.")
        return True
    args = [PY, "-m", "diff_cover.diff_cover_tool", *reports, f"--compare-branch={base}", "--include-untracked",
            "--fail-under=100", *(["--show-uncovered"] if show else [])]
    print(f"Lines changed since {base}, and whether each is covered:", flush=True)
    return subprocess.run(args, cwd=ROOT).returncode == 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("areas", nargs="*", metavar="area", help=f"any of: {', '.join(AREAS)} (default: all)")
    ap.add_argument("--since", metavar="REF", help="only the areas with files changed against REF")
    ap.add_argument("--all", action="store_true", help="run every area, ignoring what passed before")
    ap.add_argument("--coverage", action="store_true", help="measure coverage and gate on changed lines")
    ap.add_argument("--base", default="origin/main", help="the gate's base (default origin/main)")
    ap.add_argument("--report", action="store_true", help="with --coverage, list each file's uncovered lines")
    ap.add_argument("--list", action="store_true", help="say what would run, and run nothing")
    ap.add_argument("--plan-out", metavar="FILE", help="append `run=<areas that will run>` to FILE ($GITHUB_OUTPUT in CI)")
    args = ap.parse_args(argv)
    unknown = [a for a in args.areas if a not in AREAS]
    if unknown:
        ap.error(f"unknown area: {', '.join(unknown)}. Choose from: {', '.join(AREAS)}")

    steps = plan(args.areas or list(AREAS), args.since, args.all, args.coverage)
    for p in steps:
        print(f"{p.area.name:9} {'run ' if p.run else 'skip'}  {p.why}")
    if not steps:
        print("No area changed: nothing to run.")
    if args.plan_out:  # CI sets up Python or Node only for the areas that will run
        with open(args.plan_out, "a") as out:
            out.write(f"run={' '.join(p.area.name for p in steps if p.run)}\n")
    if args.list:
        return 0
    failed = []
    for p in steps:
        if args.coverage and p.area.report:  # an old report must never stand in for this run's
            (ROOT / p.area.report).unlink(missing_ok=True)
        if not p.run:
            if args.coverage:
                reuse_report(p.area)
            continue
        started = time.monotonic()
        ok = run(p.area, args.coverage)
        print(f"{p.area.name}: {'passed' if ok else 'FAILED'} in {time.monotonic() - started:.0f} s", flush=True)
        if ok:
            remember(p.area, p.fingerprint, args.coverage)
        else:
            failed.append(p.area.name)
    if failed:
        print(f"Failed: {', '.join(failed)}")
        return 1
    unmeasured = [p.area.name for p in steps if args.coverage and p.area.report and not (ROOT / p.area.report).exists()]
    if unmeasured:  # a missing report would let the gate pass lines nobody measured
        print(f"No coverage report from: {', '.join(unmeasured)}. Run again with --all.")
        return 1
    if args.coverage and not gate(args.base, args.report, [p.area for p in steps]):
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
