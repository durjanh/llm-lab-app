"""Running a child process that prints JSON lines: lines passed on, a cancel or the time limit kills it."""
from __future__ import annotations

import sys
import threading
from pathlib import Path

from backend.app.core.child_env import child_env, run_json_lines

ECHO = [sys.executable, "-c", "import json, sys; print(json.dumps({'job': sys.stdin.read()})); print('noise'); print('[1]')"]
SLEEP = [sys.executable, "-c", "import time; time.sleep(30)"]


def run(argv, cancelled=None, timeout_s=30.0, tmp=Path(".")):
    events: list[dict] = []
    code, timed_out = run_json_lines(argv, "hi", events.append, cancelled or threading.Event(), timeout_s, tmp,
                                     child_env())
    return events, code, timed_out


def test_object_lines_are_passed_on_and_other_output_is_skipped(tmp_path: Path) -> None:
    assert run(ECHO, tmp=tmp_path) == ([{"job": "hi"}], 0, False)


def test_the_time_limit_kills_the_child_and_says_so(tmp_path: Path) -> None:
    events, code, timed_out = run(SLEEP, timeout_s=0.0, tmp=tmp_path)
    assert events == [] and code != 0 and timed_out is True


def test_a_cancel_kills_the_child_and_is_not_a_timeout(tmp_path: Path) -> None:
    cancelled = threading.Event()
    cancelled.set()
    events, code, timed_out = run(SLEEP, cancelled=cancelled, tmp=tmp_path)
    assert events == [] and code != 0 and timed_out is False


def test_a_child_that_exits_before_reading_its_job_is_not_a_crash(tmp_path: Path) -> None:
    quick = [sys.executable, "-c", "pass"]
    assert run_json_lines(quick, "x" * 5_000_000, lambda e: None, threading.Event(), 30, tmp_path, child_env())[0] == 0
