"""A limit on how much of one kind of work runs at once, with a first-come, first-served line for the rest. Without it a
burst of questions would all start together, run into the model's rate limit and the database's connection limit, and
fail; in a line, each one only waits its turn. The line has an end too: past it people are told to try again, rather
than wait for minutes."""
from __future__ import annotations

import threading
from collections import deque
from collections.abc import Callable, Iterator
from contextlib import contextmanager

from .errors import ApiError

CHECK_S = 0.5  # how often someone waiting looks at whether they have given up


class WaitingLine:
    def __init__(self, at_once: int, busy: str, most_waiting: int = 30):
        self.at_once, self.busy, self.most_waiting = max(1, at_once), busy, most_waiting
        self.running = 0
        self._waiting: deque[object] = deque()
        self._turn = threading.Condition()

    @contextmanager
    def place(self, cancelled: threading.Event, moved: Callable[[int], None]) -> Iterator[None]:
        """Waits for a place and holds it for the block. `moved` is told the position in the line (1 is next) each time
        it changes, and never when there is no wait. Someone who gives up stops waiting and goes straight in, holding
        no place: their work sees that it is cancelled and ends at once."""
        ticket, told, holds = object(), 0, False
        with self._turn:
            if len(self._waiting) >= self.most_waiting:
                raise ApiError(429, "busy", self.busy)
            self._waiting.append(ticket)
            try:
                while not cancelled.is_set():
                    position = self._waiting.index(ticket) + 1
                    if position == 1 and self.running < self.at_once:
                        self.running += 1
                        holds = True
                        break
                    if position != told:
                        told = position
                        moved(position)
                    self._turn.wait(CHECK_S)
            finally:
                self._waiting.remove(ticket)
                self._turn.notify_all()
        try:
            yield
        finally:
            if holds:
                with self._turn:
                    self.running -= 1
                    self._turn.notify_all()
