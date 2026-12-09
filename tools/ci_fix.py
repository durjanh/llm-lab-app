"""The CI-fixing agent's helper: the parts of .github/workflows/ci-fix.yml that are worth a test.

    python tools/ci_fix.py status --base origin/main   how many fix rounds the branch has had, and who made its last commit
    python tools/ci_fix.py prompt FAILED_LOG --round N  the agent's instructions, with the end of the failed log
    python tools/ci_fix.py guard                       fails if the agent changed the CI itself, or deleted a test
    python tools/ci_fix.py deny                        the same rule as Claude Code permission rules, one per line
    python tools/ci_fix.py comment --round N [--pushed SHA]   the pull request comment, from the agent's summary

A branch gets at most MAX_ROUNDS fixes (Stripe caps its agents at two CI rounds): each fix commit carries a
`CI-Fix-Round: n` trailer, so the count lives in the branch's history and survives re-runs. An agent that could edit
the workflow, this file or the coverage gate could make CI pass by weakening it, so `guard` refuses those changes.
The workflow runs `guard` and `comment` from the default branch's copy of this file with --root pointing at a fresh
checkout, so nothing the agent wrote runs while a write token exists.
"""
from __future__ import annotations

import argparse
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WORK = ROOT / "generated" / "ci-fix"  # the failed log, the prompt and the agent's summary (gitignored)
MAX_ROUNDS = 2
TRAILER = "CI-Fix-Round"
LOG_TAIL = 30_000  # characters of the failed log the agent sees: the failures are at the end
# What decides whether CI passes: the workflows, the CI scripts and what they source, test, type and build config.
PROTECTED = (".github/", ".claude/", ".gitignore", ".gitattributes", "tools/ci.py", "tools/ci.sh", "tools/ci_fix.py", "tools/coverage.sh",
             "tools/lib.sh", "backend/tests/conftest.py", "backend/requirements.txt", "pytest.ini", "pyproject.toml",
             "setup.cfg", "examples/stack/run_all.py", "frontend/vite.config.ts", "frontend/tsconfig",
             "frontend/package.json", "frontend/package-lock.json", "frontend/index.html")
# Never written by the agent either: code the CI runs before it drops the secrets (a sitecustomize.py, a .pth file).
INSTALLED = (".git/", ".venv/", "frontend/node_modules/")
ANSI = re.compile(r"\x1b\[[0-9;]*m")
STAMP = re.compile(r"^\S+\t\S+\t\d{4}-\d\d-\d\dT[\d:.]+Z ", re.M)  # `gh run view --log-failed`: job, step, time


def git(*args: str) -> str:
    return subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True, check=True).stdout


def rounds(base: str) -> int:
    """Fix commits on the branch since it left `base`."""
    out = git("log", f"--format=%(trailers:key={TRAILER},valueonly)", f"{base}..HEAD")
    return sum(1 for line in out.splitlines() if line.strip())


def last_was_fix() -> bool:
    return bool(git("log", "-1", f"--format=%(trailers:key={TRAILER},valueonly)").strip())


def tail(log: str) -> str:
    """The end of a failed log, without colour codes or the per-line job, step and time."""
    text = STAMP.sub("", ANSI.sub("", log))
    return text if len(text) <= LOG_TAIL else "[...the start of the log is cut...]\n" + text[-LOG_TAIL:]


def prompt(log: str, round_: int) -> str:
    return f"""CI failed on this branch. Fix it. This is fix round {round_} of {MAX_ROUNDS}; after that a person takes over.

Read CLAUDE.md first: it holds the project's rules. Then:

1. Find the cause in the failed log below, and reproduce it: `./tools/ci.sh --list` says which areas run;
   `./tools/ci.sh backend` (or frontend, stack) runs one. `./tools/coverage.sh` runs the coverage gate (every changed
   line covered). It never runs the same work twice, so run it as often as you need.
2. Fix the cause in the code, or in a test that is wrong. Never delete, skip or weaken a test to make it pass, and do
   not touch the CI itself (.github/, tools/ci*.py, tools/coverage.sh, the test and build config): those changes are
   refused. New or changed lines need tests.
3. Run the failing area again until it passes, then the coverage gate.
4. Write what you found and what you changed, in two or three plain sentences, to generated/ci-fix/summary.md. If
   you cannot fix it, change nothing and write there why, and what a person should look at.

Do not commit or push: the workflow does that after checking your change.

The failed log:

```
{tail(log)}
```
"""


def changed() -> list[tuple[str, str]]:
    """(status, path) of every change in the working tree, new files included. NUL-separated, so a path with spaces
    is not quoted; with no rename detection, a test moved away shows as deleted, and every entry is one path."""
    out = git("status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all")
    return [(item[:2].strip(), item[3:]) for item in out.split("\0") if item]


def refused(changes: list[tuple[str, str]]) -> list[str]:
    """Why each refused change is refused: the CI itself, or a deleted test."""
    out = []
    for status, path in changes:
        if path.startswith(PROTECTED):
            out.append(f"{path}: part of the CI, which the agent may not change")
        elif "D" in status and re.search(r"(^|/)(test_[^/]*\.py|[^/]*\.test\.tsx?)$", path):
            out.append(f"{path}: a deleted test")
    return out


def deny() -> list[str]:
    """PROTECTED and INSTALLED as Claude Code rules, for --disallowedTools: the agent cannot write them at all, rather
    than having its change refused afterwards."""
    paths = [f"./{p}**" if p.endswith("/") else f"./{p}*" for p in PROTECTED + INSTALLED]
    return [f"{tool}({p})" for p in paths for tool in ("Edit", "Write")]


def comment(round_: int, pushed: str | None) -> str:
    summary_file = WORK / "summary.md"
    summary = summary_file.read_text().strip() if summary_file.exists() else "The agent wrote no summary."
    summary = summary.replace("@", "@\u200b")  # the agent read a log anyone's code can print to: notify nobody
    if pushed:
        head = f"**CI fix, round {round_} of {MAX_ROUNDS}:** pushed {pushed[:7]} and started CI again."
    else:
        head = f"**CI fix, round {round_} of {MAX_ROUNDS}:** no change pushed."
    return f"{head}\n\n{summary}\n"


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--root", type=Path, help="the checkout to work on (default: the one this file is in)")
    sub = ap.add_subparsers(dest="cmd", required=True)
    st = sub.add_parser("status")
    st.add_argument("--base", default="origin/main")
    pr = sub.add_parser("prompt")
    pr.add_argument("log", type=Path)
    pr.add_argument("--round", type=int, required=True)
    sub.add_parser("guard")
    sub.add_parser("deny")
    cm = sub.add_parser("comment")
    cm.add_argument("--round", type=int, required=True)
    cm.add_argument("--pushed")
    args = ap.parse_args(argv)
    if args.root:
        global ROOT, WORK
        ROOT, WORK = args.root.resolve(), args.root.resolve() / "generated" / "ci-fix"

    if args.cmd == "status":  # lines for $GITHUB_OUTPUT
        n = rounds(args.base)
        print(f"rounds={n}\nlast={'fix' if last_was_fix() else 'person'}\ngo={'true' if n < MAX_ROUNDS else 'false'}")
    elif args.cmd == "prompt":
        print(prompt(args.log.read_text(errors="replace"), args.round))
    elif args.cmd == "guard":
        problems = refused(changed())
        for p in problems:
            print(f"Refused: {p}")
        return 1 if problems else 0
    elif args.cmd == "deny":
        print("\n".join(deny()))
    else:
        print(comment(args.round, args.pushed))
    return 0


if __name__ == "__main__":
    sys.exit(main())
