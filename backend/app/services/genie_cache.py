"""Genie's saved answers: the same question asked again within the hour is served from PostgreSQL, with when its data was
retrieved, instead of paying the model to work it out again.

An answer is only reused when nothing that could change it has changed. Its key holds the question (its case, spacing
and final punctuation aside), the conversation it was asked in, the model, the day, the space's own settings, Genie's
prompts, and the version of the data (GenieDb.data_version), so an edit to the space or a new order in the shop is a
new key. The hour is a limit on top of that. Questions are matched word for word and not by meaning: the semantic cache
lab shows that "sales in May" and "sales in March" are near neighbours with different answers.

When several people ask the same thing at once, the first asks the model and the others wait for that answer: a lease on
the key, kept in the same table, so it also holds between two backends. A lease runs out, so a backend that stops
part-way holds nobody up for long.

The cache is a help and never a condition: if the database does not answer, the question is asked as usual.
"""
from __future__ import annotations

import json
import logging
import re
import threading
import time
import uuid
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from typing import Any

from ..gateways.pg_pool import Pool, Tables
from ..gateways.pgvector import VectorDbUnavailable
from .genie_db import OWNER_AT_ONCE
from .shop_agent import cache_key, normalise
from .shop_schema import check_schema

log = logging.getLogger("llm_lab")

SCHEMA = "genie_cache"
LEASE_S = 300  # longer than nearly every answer takes; after it, somebody else may ask
QUERY_S = 5  # for one statement here, so a busy database cannot hold a question up
WAIT_S = 60  # how long to wait for somebody else's answer before asking anyway
POLL_S = 0.5  # between looks, growing to SLOWEST_POLL_S, so a crowd waiting does not swamp the database
SLOWEST_POLL_S = 3.0

# Words that point at the conversation: a question with one means something else in another chat.
REFERS = re.compile(r"\b(that|this|these|those|it|its|them|they|their|same|instead|also|only|above|previous|next|now|"
                    r"another|again|other|others|rest|ones?|both|former|latter|more|further|back|undo|earlier|"
                    r"without|the (chart|graph|answer|results?|table|list|query|file))\b|^(and|but|or|so|then|why|what about|how about)\b")
NOT_REFERRING = re.compile(r"\bthis (year|month|week|quarter)\b|\b(more|other) than\b")
# How a whole question begins. "Split by region", "Germany too" and "sales by quantity" may be changes to the last one.
WHOLE = re.compile(r"^(what|which|who|whose|how|when|where|is|are|was|were|do|does|did|has|have)\b|"
                   r"^(show|list|give|tell|find|compare|make|create|draw|build|export|generate|plot|chart)\b")
# Asked twice, these ask for something new each time ("the next ten"), or for the work to be done again.
MOVES_ON = re.compile(r"\b(next|another|more|again|previous|further|back|undo|refresh|re-?run|redo)\b")
# A rule given in passing that later questions in the chat should follow.
STANDING = re.compile(r"\b(from now on|going forward|onwards|always|never|ignore|exclude|only|assume|treat|use)\b")
PLAIN = frozenset("a an and are as at bar bigger build by can chart compare create csv did do does draw excel export "
                  "file find for from generate give graph has have how in is larger line list make many me much of on or "
                  "our pdf picture pie please plot show smaller spreadsheet table tell the title to us was we were what "
                  "when where which who whose with you your".split())


def stands_alone(question: str) -> bool:
    """Whether a normalised question means the same in any conversation: it is a whole question, points at nothing said
    before, and names at least three things of its own. When in doubt it does not, and the model is asked."""
    text = NOT_REFERRING.sub(" period ", question)
    return bool(WHOLE.search(text)) and not REFERS.search(text) and len(
        set(re.findall(r"[\w£$%'-]+", text)) - PLAIN) >= 3


@dataclass(frozen=True)
class Keys:
    """Where a question's answer may be found, best match first, and where a new one is kept. Empty when answers are
    not being saved."""
    find: tuple[str, ...] = ()
    keep: tuple[str, ...] = ()


def answer_keys(question: str, turns: list[dict[str, Any]], chat_id: str, scope: list[Any]) -> Keys:
    """The keys for a question asked after `turns`. `scope` is everything else the answer depends on.

    The conversation counts as its questions and the SQL each one showed, which with the data's version fixes what
    "that" refers to. The same question asked again straight away is the same place in the conversation. A question
    that stands alone is also looked for as asked earlier in this chat, unless the person has given the chat a rule of
    its own; never in another chat, as something said here ("in Germany") may still apply."""
    q = normalise(question)
    before = [[normalise(t["question"]), (t.get("result") or {}).get("sql")] for t in turns]
    while before and before[-1][0] == q and not MOVES_ON.search(q):
        before.pop()
    here = cache_key("answer", q, scope, before)
    if not stands_alone(q) or any(STANDING.search(asked) for asked, _ in before):
        return Keys((here,), (here,))
    chat = cache_key("answer", q, scope, chat_id)
    return Keys((here, chat), (here, chat))


@dataclass(frozen=True)
class Saved:
    body: dict[str, Any]
    retrieved: float  # seconds since 1970: when the data was read
    chat_id: str  # the chat it was first given in, whose folder holds its files


def create_sql(schema: str) -> str:
    """`json` and not `jsonb`: a result's columns keep their order, and nothing searches inside."""
    s = check_schema(schema)
    return f"""CREATE SCHEMA IF NOT EXISTS {s};
CREATE TABLE IF NOT EXISTS {s}.entries (
  key text PRIMARY KEY,
  space text NOT NULL,
  question text NOT NULL,          -- normalised
  chat_id text NOT NULL DEFAULT '',
  body json,                       -- null while the first answer is being worked out
  retrieved timestamptz,
  holder text,                     -- who is working it out, until lease_until
  lease_until timestamptz
);"""


class GenieCache:
    def __init__(self, url: str, keep_s: float, schema: str = SCHEMA, connect_timeout_s: int = 3,
                 pool: Pool | None = None):
        self.keep_s, self.schema = keep_s, check_schema(schema)
        self.pool = pool or Pool(url, OWNER_AT_ONCE, connect_timeout_s)
        self.tables = Tables(self.pool, self.schema, create_sql, QUERY_S)
        self.on = bool(url) and keep_s > 0

    def ensure(self) -> None:
        """Creates the table if it is not there. Errors are raised, for the set-up script to report."""
        self.tables.ensure()

    def _try(self, work: Callable[[Any], Any], otherwise: Any) -> Any:
        """What `work` returns, or `otherwise` when the cache is off or the database cannot do it."""
        if not self.on:
            return otherwise
        import psycopg

        try:
            with self.tables.connection() as conn:
                return work(conn)
        except (VectorDbUnavailable, psycopg.Error) as exc:
            log.warning("Genie's saved answers could not be used: %s", exc)
            return otherwise

    def get(self, keys: tuple[str, ...]) -> dict[str, Saved]:
        """The entries that are there and not too old, by key."""
        rows = self._try(lambda c: c.execute(
            f"SELECT key, body, extract(epoch FROM retrieved)::float8, chat_id FROM {self.schema}.entries "
            "WHERE key = ANY(%s) AND body IS NOT NULL AND retrieved >= to_timestamp(%s)",
            (list(keys), time.time() - self.keep_s)).fetchall(), []) if keys else []
        return {key: Saved(body, retrieved, chat_id) for key, body, retrieved, chat_id in rows}

    def put(self, bodies: dict[str, dict[str, Any]], space: str, question: str, retrieved: float,
            chat_id: str = "") -> None:
        """Saves each body under its key, over an older one, and clears out what is too old to be used."""
        def work(conn: Any) -> None:
            for key, body in bodies.items():
                conn.execute(
                    f"INSERT INTO {self.schema}.entries (key, space, question, chat_id, body, retrieved) "
                    "VALUES (%s, %s, %s, %s, %s, to_timestamp(%s)) ON CONFLICT (key) DO UPDATE SET "
                    "chat_id = EXCLUDED.chat_id, body = EXCLUDED.body, retrieved = EXCLUDED.retrieved",
                    (key, space, question, chat_id, json.dumps(body, default=str), retrieved))
            conn.execute(f"DELETE FROM {self.schema}.entries WHERE (retrieved IS NULL OR retrieved < to_timestamp(%s)) "
                         "AND (lease_until IS NULL OR lease_until < now())", (time.time() - self.keep_s,))

        if bodies:
            self._try(work, None)

    def forget(self, space: str, question: str = "", chat_id: str = "") -> None:
        """Drops a question's saved answers (somebody said one was wrong), or those first given in a chat that is
        being deleted."""
        column, value = ("chat_id", chat_id) if chat_id else ("question", normalise(question))
        self._try(lambda c: c.execute(f"DELETE FROM {self.schema}.entries WHERE space = %s AND {column} = %s "
                                      "AND body IS NOT NULL", (space, value)), None)

    # ----- one asker at a time -----
    def _claim(self, key: str, space: str, question: str, holder: str) -> bool:
        """Whether this asker may work the answer out: nobody else is, or their lease has run out. True when the
        database cannot say, so the question is still answered."""
        return bool(self._try(lambda c: c.execute(
            f"INSERT INTO {self.schema}.entries AS e (key, space, question, holder, lease_until) "
            "VALUES (%s, %s, %s, %s, now() + make_interval(secs => %s)) ON CONFLICT (key) DO UPDATE SET "
            "holder = EXCLUDED.holder, lease_until = EXCLUDED.lease_until "
            "WHERE e.lease_until IS NULL OR e.lease_until < now() RETURNING key",
            (key, space, question, holder, LEASE_S)).fetchone(), True))

    def _holder(self, key: str) -> str | None:
        """Who is working the answer out now, if anybody is."""
        row = self._try(lambda c: c.execute(f"SELECT holder FROM {self.schema}.entries WHERE key = %s", (key,)).fetchone(),
                        None)
        return row[0] if row else None

    def _release(self, key: str, holder: str) -> None:
        def work(conn: Any) -> None:
            conn.execute(f"DELETE FROM {self.schema}.entries WHERE key = %s AND holder = %s AND body IS NULL", (key, holder))
            conn.execute(f"UPDATE {self.schema}.entries SET holder = NULL, lease_until = NULL "
                         "WHERE key = %s AND holder = %s", (key, holder))

        self._try(work, None)

    @contextmanager
    def first(self, keys: Keys, space: str, question: str, cancelled: threading.Event, waiting: Callable[[], None],
              fresh: bool = False) -> Iterator[Saved | None]:
        """The saved answer, or None when the caller should work it out (and `put` it inside the block). If somebody
        else is already working it out, `waiting` is called and theirs is waited for: once only, so if it came to
        nothing (a refusal, an error) everybody still waiting goes ahead, rather than each trying in turn. `fresh`
        asks for a new answer whatever is saved, and waits for nobody."""
        if not keys.find:
            yield None
            return

        def look() -> Saved | None:
            entries = {} if fresh else self.get(keys.find)
            return next((entries[k] for k in keys.find if k in entries), None)

        key, holder, held, told = keys.find[0], uuid.uuid4().hex, False, False
        leader = None  # whose answer is being waited for
        give_up, pause = time.monotonic() + WAIT_S, POLL_S
        try:
            found = look()
            while not found:
                held = self._claim(key, space, normalise(question), holder)
                if held:
                    found = look()  # it may have been saved between the look and the claim
                    break
                if fresh or time.monotonic() > give_up:
                    break
                now = self._holder(key)
                if leader and now and now != leader:
                    found = look()  # unless the new holder has only just found it saved
                    break
                leader = leader or now
                if not told:
                    told = True
                    waiting()
                if cancelled.wait(pause):
                    break
                pause = min(pause * 1.5, SLOWEST_POLL_S)
                found = look()
            yield found
        finally:
            if held:
                self._release(key, holder)
