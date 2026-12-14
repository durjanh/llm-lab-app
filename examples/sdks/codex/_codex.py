"""What the Codex examples share: the skip check, the dry run, and running `codex exec --json`.

There is no Codex CLI or OpenAI account on the lab machine, so each script prints `SKIP <task>: ...` and exits 0
when `codex` is not on PATH. `--dry-run` prints the exact command and exits 0, with or without Codex installed.
Nothing here has been run against a real Codex; the flags come from OpenAI's non-interactive mode documentation.
"""
from __future__ import annotations

import json
import shlex
import shutil
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

DRY_RUN = "--dry-run" in sys.argv


def command(prompt: str, sandbox: str, cwd: Path | None = None) -> list[str]:
    """The `codex exec` command: JSONL events on stdout, no session files kept, and no git repository required."""
    cmd = ["codex", "exec", "--json", "--sandbox", sandbox, "--skip-git-repo-check", "--ephemeral"]
    return cmd + (["-C", str(cwd)] if cwd else []) + [prompt]


def require_codex(task: str, cmd: list[str]) -> None:
    """Print the command and stop for a dry run; exit 0 with a SKIP line when Codex is not installed."""
    if DRY_RUN:
        print("DRYRUN " + task + ": " + shlex.join(cmd))
        sys.exit(0)
    if shutil.which("codex") is None:
        print(f"SKIP {task}: needs the Codex CLI (npm i -g @openai/codex) signed in with ChatGPT or an API key")
        sys.exit(0)


def run(cmd: list[str], timeout: int = 600) -> tuple[str, dict]:
    """Run codex and parse its JSONL events; returns the last agent message and the last turn's usage."""
    done = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
    message, usage = "", {}
    for line in done.stdout.splitlines():
        try:
            event = json.loads(line)
        except json.JSONDecodeError:
            continue  # non-JSON lines are ignored
        item = event.get("item", {})
        if event.get("type") == "item.completed" and item.get("type") == "agent_message":
            message = item.get("text", "")
            print(f"  agent: {message[:200]}")
        elif item.get("type") == "command_execution":
            print(f"  command: {item.get('command')}")
        elif event.get("type") == "turn.completed":
            usage = event.get("usage", {})
    if done.returncode:
        print(done.stderr[-500:])
    return message, usage
