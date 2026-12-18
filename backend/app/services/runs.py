"""Live runs: work that happens in a background thread and reports its progress as a stream of events.

A Run is the channel between the worker and the page: the worker publishes events to it, and a
command that needs a person waits on it until the page answers. The RunRegistry keeps the runs in
progress so an answer from the page can find its run.
"""
from __future__ import annotations

import contextvars
import json
import queue
import threading
import uuid
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from typing import Any

from ..core.errors import ApiError, describe


class Run:
    def __init__(self, approval_timeout_s: float = 120.0):
        self.id = uuid.uuid4().hex
        self.approval_timeout_s = approval_timeout_s
        self.cancelled = threading.Event()
        self._events: queue.Queue[dict | None] = queue.Queue()
        self._waiting: dict[str, dict] = {}  # tool_use_id -> {"answered": Event, "allow": bool}
        self._lock = threading.Lock()

    def publish(self, event: dict | None) -> None:
        """Sends an event to the page. None marks the end of the run."""
        self._events.put(event)

    def next_event(self, timeout: float) -> dict | None:
        """The next event, or raises queue.Empty after `timeout` seconds."""
        return self._events.get(timeout=timeout)

    def ask(self, block: Any, who: str, depth: int, reason: str) -> bool:
        """A permission prompt answered on the page. Unanswered, cancelled or denied means no."""
        waiter = {"answered": threading.Event(), "allow": False}
        with self._lock:
            self._waiting[block.id] = waiter
        self.publish({"type": "approval", "who": who, "depth": depth, "id": block.id, "name": block.name,
                      "input": block.input, "reason": reason, "timeout_s": self.approval_timeout_s})
        answered = waiter["answered"].wait(self.approval_timeout_s)
        with self._lock:
            self._waiting.pop(block.id, None)
        allow = answered and waiter["allow"] and not self.cancelled.is_set()
        self.publish({"type": "approval_done", "id": block.id, "allow": allow, "timed_out": not answered})
        return allow

    def answer(self, tool_use_id: str, allow: bool) -> bool:
        """Records the page's answer. False when nothing with that id is waiting."""
        with self._lock:
            waiter = self._waiting.get(tool_use_id)
        if waiter is None:
            return False
        waiter["allow"] = allow
        waiter["answered"].set()
        return True

    def cancel(self) -> None:
        """The page went away: stop the work and refuse every command still waiting."""
        self.cancelled.set()
        with self._lock:
            for waiter in self._waiting.values():
                waiter["answered"].set()


class RunRegistry:
    """The runs in progress, by id."""

    def __init__(self) -> None:
        self._runs: dict[str, Run] = {}
        self._lock = threading.Lock()

    def add(self, run: Run) -> None:
        with self._lock:
            self._runs[run.id] = run

    def get(self, run_id: str) -> Run | None:
        with self._lock:
            return self._runs.get(run_id)

    def remove(self, run_id: str) -> None:
        with self._lock:
            self._runs.pop(run_id, None)

    def end_all(self) -> int:
        """The server is stopping: cancel every run and end its stream now, not at the next heartbeat."""
        with self._lock:
            runs = list(self._runs.values())
        for run in runs:
            run.cancel()
            run.publish(None)
        return len(runs)


class RunStreamer:
    """Starts a run's work in a thread and turns its events into newline-delimited JSON for the page."""

    def __init__(self, registry: RunRegistry, heartbeat_s: float):
        self.registry, self.heartbeat_s = registry, heartbeat_s

    def lines(self, run: Run, work: Callable[[], None]) -> Iterator[str]:
        def worker() -> None:
            try:
                work()
            except Exception as exc:  # anything unexpected still reaches the page
                run.publish({"type": "error", "message": describe(exc)})
            finally:
                run.publish(None)

        self.registry.add(run)
        # The worker keeps the request's context, so the call log knows which area and trace its model calls belong to.
        threading.Thread(target=contextvars.copy_context().run, args=(worker,), daemon=True).start()
        try:
            yield json.dumps({"type": "run", "run_id": run.id}) + "\n"
            while True:
                try:
                    event = run.next_event(self.heartbeat_s)
                except queue.Empty:
                    yield "\n"  # writing fails once the page has gone, which ends this loop
                    continue
                if event is None:
                    break
                yield json.dumps(event, default=str) + "\n"
        finally:
            run.cancel()
            self.registry.remove(run.id)


class RunGuard:
    """One run at a time on something that cannot be shared, such as the GPU. Whoever holds the guard can cancel the
    run that has it, so a page told it is busy can do what the message says."""

    def __init__(self, busy: str):
        self.busy = busy
        self.current: Run | None = None
        self._lock = threading.Lock()

    def locked(self) -> bool:
        return self._lock.locked()

    def acquire(self) -> bool:
        return self._lock.acquire(blocking=False)

    def release(self) -> None:
        self._lock.release()

    def refuse_if_busy(self) -> None:
        if self.locked():  # a quick answer; the lock itself is taken by the run, when it starts
            raise ApiError(409, "busy", self.busy)

    @contextmanager
    def hold(self, run: Run | None = None) -> Iterator[Run]:
        """Holds the guard for a short job that is not streamed, or one step of `run`. Raises if it is busy."""
        if not self.acquire():
            raise ApiError(409, "busy", self.busy)
        with self._held(run or Run()) as held:
            yield held

    @contextmanager
    def _held(self, run: Run) -> Iterator[Run]:
        self.current = run
        try:
            yield run
        finally:
            self.current = None
            self.release()

    def stream(self, streamer: RunStreamer | None, work: Callable[[Run], None]) -> Iterator[str]:
        """Runs `work`, streamed. The lock is taken when the stream starts, not before: a page gone before that would
        otherwise leave it held, and every later run refused, until a restart."""
        if streamer is None:
            raise ApiError(503, "not_configured", "Streaming is not set up on this server.")
        self.refuse_if_busy()
        run = Run()

        def guarded() -> None:
            if not self.acquire():
                run.publish({"type": "error", "message": self.busy})
                return
            with self._held(run):
                work(run)

        return streamer.lines(run, guarded)

    def cancel(self) -> dict[str, Any]:
        run = self.current
        if run is None:
            return {"cancelled": False}
        run.cancel()
        return {"cancelled": True}
