"""The environment for a program the backend starts that runs third-party packages (the local voice, image to 3D).

It gets what a program needs to run, never the keys and endpoints the backend loaded from .env. Reading os.environ
here is passing the machine's own settings through, not configuration, which stays in python/settings.py.
"""
from __future__ import annotations

import json
import os
import subprocess
import threading
import time
from pathlib import Path
from typing import Callable

BASE = ("PATH", "HOME", "TMPDIR", "LANG", "LC_ALL", "LC_CTYPE",
        # how this machine reaches the internet: without them a download fails behind a proxy or a company CA
        "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "https_proxy", "http_proxy", "no_proxy",
        "SSL_CERT_FILE", "SSL_CERT_DIR", "REQUESTS_CA_BUNDLE", "CURL_CA_BUNDLE")


HF = ("HF_HOME", "HF_TOKEN", "HF_HUB_CACHE", "HUGGINGFACE_HUB_CACHE", "HF_ENDPOINT")  # the person's Hugging Face login


def child_env(*extra: str, **set_: str) -> dict[str, str]:
    """BASE and the `extra` names that are set here, plus `set_` (values the backend chooses)."""
    return {k: os.environ[k] for k in (*BASE, *extra) if k in os.environ} | set_


def run_json_lines(argv: list[str], job: str, on_line: Callable[[dict], None], cancelled: threading.Event,
                   timeout_s: float, cwd: Path, env: dict[str, str]) -> tuple[int, bool]:
    """Runs a child with the job on stdin and passes each JSON-object line it prints on. Cancelling or the time limit
    kills it. Returns its exit code and whether the time limit (not a cancel) was what stopped it."""
    proc = subprocess.Popen(argv, cwd=cwd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                            text=True, bufsize=1, env=env)
    deadline = time.monotonic() + timeout_s
    timed_out = threading.Event()

    def watch() -> None:
        while proc.poll() is None:
            if cancelled.wait(0.5) or time.monotonic() > deadline:
                if not cancelled.is_set():
                    timed_out.set()
                proc.kill()
                return

    threading.Thread(target=watch, daemon=True).start()
    assert proc.stdin and proc.stdout
    try:
        proc.stdin.write(job)
        proc.stdin.close()
    except BrokenPipeError:  # already gone: cancelled at once, or it failed on start; the exit code says which
        pass
    for line in proc.stdout:
        try:
            event = json.loads(line)
        except json.JSONDecodeError:
            continue  # progress bars and warnings from the libraries
        if isinstance(event, dict):
            on_line(event)
    return proc.wait(), timed_out.is_set()
