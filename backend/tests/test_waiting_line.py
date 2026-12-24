"""The waiting line: only so many at once, the rest in the order they came, people told where they are, a full line
refused, and somebody who gives up holding nobody else back."""
from __future__ import annotations

import threading
import time

import pytest

from backend.app.core.errors import ApiError
from backend.app.core.waiting_line import WaitingLine


def until(what, seconds: float = 5.0) -> None:
    end = time.monotonic() + seconds
    while not what():
        assert time.monotonic() < end, "it never happened"
        time.sleep(0.005)


def test_the_rest_wait_in_order_and_are_told_their_position() -> None:
    line, order, told = WaitingLine(1, "full"), [], {1: [], 2: []}
    leave = threading.Event()

    def person(n: int) -> None:
        with line.place(threading.Event(), told.setdefault(n, []).append):
            order.append(n)
            if n == 0:
                leave.wait(5)

    people = []
    for n in range(3):
        t = threading.Thread(target=person, args=(n,))
        t.start()
        people.append(t)
        until(lambda: order == [0] if n == 0 else bool(told[n]))
    assert line.running == 1 and order == [0]
    leave.set()
    for t in people:
        t.join(5)
    assert order == [0, 1, 2] and told[0] == [] and told[1] == [1] and told[2][0] == 2
    assert line.running == 0


def test_a_full_line_refuses_and_giving_up_takes_no_place() -> None:
    line = WaitingLine(1, "Try again in a minute.", most_waiting=1)
    gone, inside = threading.Event(), threading.Event()

    def gives_up() -> None:
        with line.place(gone, lambda n: None):
            assert line.running == 1  # still only the first
            inside.set()

    with line.place(threading.Event(), pytest.fail):
        t = threading.Thread(target=gives_up)
        t.start()
        until(lambda: len(line._waiting) == 1)
        with pytest.raises(ApiError, match="Try again in a minute") as full:
            with line.place(threading.Event(), pytest.fail):
                pass
        assert full.value.status == 429
        gone.set()
        t.join(5)
        assert inside.is_set()
    assert line.running == 0


def test_a_failure_inside_gives_the_place_back() -> None:
    line = WaitingLine(0, "full")  # a limit of nothing would never answer: at least one
    for _ in range(2):
        with pytest.raises(ValueError):
            with line.place(threading.Event(), pytest.fail):
                raise ValueError
    assert line.running == 0
