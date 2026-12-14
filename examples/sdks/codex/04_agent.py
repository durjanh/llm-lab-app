"""Task 4 with OpenAI Codex: a coding agent fixes the practice project's failing tests in a temporary copy.

Codex runs with a workspace-write sandbox, so it can edit files in the copy but not elsewhere, and with no
approval prompts (`codex exec` never asks). The script then runs the tests itself rather than trusting the agent.
"""
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import _codex as c
from shared.checks import report

PROJECT = Path(__file__).resolve().parents[3] / "python" / "coding_project"
INSTRUCTION = ("Make the failing tests pass by fixing the code, not the tests. Run the tests with "
               "`python3 -m unittest` from the project root. Say what you changed.")

work = Path(tempfile.mkdtemp(prefix="codex-"))
try:
    project = work / "coding_project"
    shutil.copytree(PROJECT, project, ignore=shutil.ignore_patterns("__pycache__"))
    cmd = c.command(INSTRUCTION, "workspace-write", project)
    c.require_codex("04_agent", cmd)
    message, usage = c.run(cmd)
    print(message)
    tests = subprocess.run([sys.executable, "-m", "unittest"], cwd=project, capture_output=True, text=True)
    print(tests.stderr.strip().splitlines()[-1] if tests.stderr.strip() else tests.stdout)
    report("04_agent", tests.returncode == 0, "the project's tests pass after Codex's changes")
finally:
    shutil.rmtree(work, ignore_errors=True)
