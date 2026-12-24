"""Who uses Genie, and which rows each of them may see.

The lab has no sign-in, so these are four of Northwind's own staff and the page has a switch between them. The switch is
the stand-in: a real system takes the person from their sign-in and never from the page. Everything after it is real.
PostgreSQL holds each person's rights and applies them to every query (genie_db.py), and to whose dashboard is whose
(genie_boards.py).

A person's rights in a space are the values of its key column: the employees whose orders they see in Northwind, the
customer segments they look after in the shop. ALL is every row.
"""
from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any

from ..core.errors import ApiError

ALL: tuple[str, ...] = ("*",)


@dataclass(frozen=True)
class Person:
    key: str
    name: str
    title: str
    rows: Mapping[str, tuple[str, ...]]  # by space: the key values whose rows they see, or ALL
    sees: Mapping[str, str]  # by space: the same in words, for the page and the model
    curator: bool = False  # looks after the spaces and the shared dashboards: only they change a space, reset a
    # shared dashboard, or remove somebody else's widget from it

    def limits(self, space: str) -> str:
        """What this person's rows are limited to in a space, in words, or "" when they see them all."""
        return "" if self.rows[space] == ALL else self.sees[space]


ANDREW = Person("andrew", "Andrew Fuller", "Vice President, Sales", {"northwind": ALL, "shop": ALL},
                {"northwind": "every order", "shop": "every customer"}, curator=True)

PEOPLE: dict[str, Person] = {p.key: p for p in (
    ANDREW,
    Person("steven", "Steven Buchanan", "Sales Manager",
           {"northwind": ("5", "6", "7", "9"), "shop": ("value", "mid")},
           {"northwind": "orders taken by Steven Buchanan's team (employees 5, 6, 7 and 9)",
            "shop": "customers whose stated budget is value or mid, and their orders"}),
    Person("nancy", "Nancy Davolio", "Sales Representative",
           {"northwind": ("1",), "shop": ("premium",)},
           {"northwind": "orders taken by Nancy Davolio (employee 1)",
            "shop": "customers whose stated budget is premium, and their orders"}),
    Person("anne", "Anne Dodsworth", "Sales Representative",
           {"northwind": ("9",), "shop": ("value",)},
           {"northwind": "orders taken by Anne Dodsworth (employee 9)",
            "shop": "customers whose stated budget is value, and their orders"}),
)}


def person(key: str) -> Person:
    if key not in PEOPLE:
        raise ApiError(404, "not_found", f"Nobody called {key}. The people are: {', '.join(PEOPLE)}.")
    return PEOPLE[key]


def owner(record: Mapping[str, Any]) -> str:
    """Whose chat or feedback this is. One saved before Genie had people names nobody, and is Andrew's: everybody saw
    every row then, as he does."""
    return record.get("person") or ANDREW.key
