"""Running independent calls at the same time, each in a copy of the request's context, so the control layer files every
call under the page that made it, as it would a direct call."""
from __future__ import annotations

import contextvars
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from typing import Any


def run_parallel(
    fns: list[Callable[[], Any]], workers: int = 4, name: str = "parallel"
) -> tuple[list[Any], float, float]:
    """Runs the calls at the same time. Returns their results, the wall-clock time and the sum of their own times.
    The threads are named after `name`, so a thread dump says which page's calls they are."""
    durations = [0.0] * len(fns)

    def timed(i: int) -> Any:
        started = time.perf_counter()
        try:
            return fns[i]()
        finally:
            durations[i] = time.perf_counter() - started

    started = time.perf_counter()
    with ThreadPoolExecutor(max(1, min(workers, len(fns))), thread_name_prefix=name) as pool:
        futures = [pool.submit(contextvars.copy_context().run, timed, i) for i in range(len(fns))]
        results, error = [], None
        for f in futures:
            try:
                results.append(f.result())
            except BaseException as exc:  # every call finishes before the first failure is raised
                results.append(None)
                error = error or exc
    wall = time.perf_counter() - started
    if error:
        raise error
    return results, wall, sum(durations)
