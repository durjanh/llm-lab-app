"""Genie's data in PostgreSQL: a space's curated, read-only views over its source tables (genie_spaces.py), and a
reader that runs the SQL the model writes at run time.

The views are the space's tables: readable column names and units, comments that tell the model what each column
means, and none of the personal columns (e-mail addresses, phone numbers, birth dates).

Which rows a person sees is decided by PostgreSQL's row-level security on the source tables (policy_sql), from the
rights in genie_people.py: each person's queries log in as their own reader, and the policies go by that login.

Model-written SQL never runs as the connecting user, which on this lab's database is a superuser. It runs on a separate
connection that logs in as the person's reader for the space (`genie_reader_nancy` for the shop): a role with no
privileges but USAGE on the schema and SELECT on its views, whose sessions are read-only by default. Each query also runs inside `SET TRANSACTION READ ONLY` with a statement
timeout, and only one SELECT (or WITH ... SELECT) statement is accepted. Logging in as the reader, rather than
switching to it with SET ROLE, matters: a session that started as a superuser could switch back. Connections are kept
open and used again (gateways/pg_pool.py), and cleared between queries, so nothing one query sets reaches the next.
"""
from __future__ import annotations

import copy
import datetime as dt
import decimal
import hashlib
import re
import threading
import time
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any
from urllib.parse import quote, urlsplit, urlunsplit

from ..gateways import pg_locks as locks
from ..gateways.pg_pool import Pool
from ..gateways.pgvector import VectorDbUnavailable, connect
from .genie_people import ALL, ANDREW, PEOPLE
from .genie_spaces import SHOP, SpaceDef
from .shop_schema import check_schema

TIMEOUT_MS = 5000
MAX_ROWS = 2000
MAX_SQL_CHARS = 8000
CONNECTION_LIMIT = 20  # queries at once per person and space, across every backend; more are told to try again
OWNER_AT_ONCE = 8  # short questions of the lab's own: data versions, saved answers
QUERIES_AT_ONCE = 16  # per space, from this backend: more wait here for a place
PERSON_AT_ONCE = 8  # of them for one person, so nobody takes every place
WORK_MEM = "32MB"  # per sort or hash in the reader's queries, so joins over millions of lines stay in memory
DESCRIBE_TTL_S = 600.0  # counting millions of rows takes a second or two; set-up starts it afresh


class GenieSqlError(Exception):
    """SQL that cannot run: refused before it reaches the database, or failed there. The message goes to the model so
    it can correct itself, and to the page."""


def reader_role(schema: str, person: str) -> str:
    """The login a person's queries run as: one each, so PostgreSQL itself knows who is asking."""
    return f"{check_schema(schema)}_reader_{PEOPLE[person].key}"


def reader_password(owner_url: str, role: str) -> str:
    """The reader's password, derived from the owner's, so no second secret is kept and it differs per database."""
    owner = urlsplit(owner_url).password or ""
    return hashlib.sha256(f"{owner}:{role}".encode()).hexdigest()[:32]


def reader_url(owner_url: str, schema: str, person: str) -> str:
    """The owner's connection string with the reader's name and password in place of the owner's."""
    parts = urlsplit(owner_url)
    role = reader_role(schema, person)
    host = parts.netloc.rpartition("@")[2]  # with its port, and the brackets of an IPv6 address
    netloc = f"{quote(role)}:{reader_password(owner_url, role)}@{host}"
    return urlunsplit((parts.scheme, netloc, parts.path, parts.query, parts.fragment))


def policy_sql(schema: str, source: str, space: SpaceDef) -> str:
    """Row-level security on the source tables, for queries through this space's views.

    The policies go by `session_user`, the login, and not by a setting: SQL a model writes can change any setting
    (SELECT set_config(...)) but not who it logged in as. They apply to the views' owner, because a view reads its
    tables as its owner. The one that limits rows is RESTRICTIVE, so it holds whatever other policies the table has:
    the shop's own let through the rows of whoever a setting names. Somebody with no entry in row_access sees nothing."""
    owner, access = f"{schema}_owner", f"{schema}.row_access WHERE login = session_user"
    every = f"(SELECT every_row FROM {access})"
    mine = f"(SELECT keys FROM {access})::text[]"
    out = []
    for table, condition in space.policies:
        t, rule = f"{source}.{table}", condition.format(mine=mine, s=source)
        out.append(f"""ALTER TABLE {t} ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS {schema}_see ON {t};
DROP POLICY IF EXISTS {schema}_only ON {t};
CREATE POLICY {schema}_see ON {t} FOR SELECT TO {owner} USING (true);
CREATE POLICY {schema}_only ON {t} AS RESTRICTIVE FOR SELECT TO {owner} USING ({every} OR {rule});""")
    return "\n".join(out)


def _reader_sql(schema: str, role: str, password: str) -> str:
    """One person's login. The planner cannot estimate how many rows a policy lets through, and then looks orders up one
    by one for millions of lines; with nested loops off it hashes them once (Northwind's sales by month over 5 million
    lines: 3.1 s, then 0.6 s, against 1.4 s with no policies at all). Compiling a query (jit) costs more than it saves."""
    if not re.fullmatch(r"[0-9a-f]{32}", password):
        raise ValueError("The reader's password must be 32 hex characters.")
    login = f"LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS CONNECTION LIMIT {CONNECTION_LIMIT}"
    return f"""DO $$ BEGIN
  CREATE ROLE {role} {login};
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER ROLE {role} WITH {login} PASSWORD '{password}';
ALTER ROLE {role} SET default_transaction_read_only = on;
ALTER ROLE {role} SET statement_timeout = '{TIMEOUT_MS}ms';
ALTER ROLE {role} SET work_mem = '{WORK_MEM}';
ALTER ROLE {role} SET enable_nestloop = off;
ALTER ROLE {role} SET jit = off;
GRANT USAGE ON SCHEMA {schema} TO {role};"""


def create_sql(schema: str, source: str, passwords: dict[str, str], space: SpaceDef = SHOP) -> str:
    """The space's views, their comments, who may see which rows, and a reader for each person (`passwords`, by
    person), from scratch each time: views hold no data, and dropping them first lets a changed column list replace an
    old one. The views belong to a role that cannot log in and is not a superuser, so the policies apply to it."""
    g, s = check_schema(schema), check_schema(source)
    owner, roles = f"{g}_owner", {p: reader_role(g, p) for p in passwords}
    drops = "\n".join(f"DROP VIEW IF EXISTS {g}.{v};" for v in reversed(space.views))
    readers = "\n".join(_reader_sql(g, role, passwords[p]) for p, role in roles.items())
    owned = "\n".join(f"ALTER VIEW {g}.{v} OWNER TO {owner};" for v in space.views)
    views = ", ".join(f"{g}.{v}" for v in space.views)

    def access(p: str) -> str:
        rows = PEOPLE[p].rows[space.key]
        keys = ", ".join("'" + k.replace("'", "''") + "'" for k in rows if rows != ALL)
        return f"('{roles[p]}', {str(rows == ALL).lower()}, ARRAY[{keys}]::text[])"

    return f"""CREATE SCHEMA IF NOT EXISTS {g};
{drops}
{space.body(g, s)}
DO $$ BEGIN
  CREATE ROLE {owner} NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
GRANT {owner} TO CURRENT_USER;
CREATE TABLE IF NOT EXISTS {g}.row_access (login name PRIMARY KEY, every_row boolean NOT NULL, keys text[] NOT NULL);
DELETE FROM {g}.row_access;
INSERT INTO {g}.row_access VALUES {", ".join(access(p) for p in passwords)};
GRANT USAGE, CREATE ON SCHEMA {g} TO {owner};
GRANT USAGE ON SCHEMA {s} TO {owner};
GRANT SELECT ON {g}.row_access TO {owner};
GRANT SELECT ON ALL TABLES IN SCHEMA {s} TO {owner};
{policy_sql(g, s, space)}
{owned}
{readers}
GRANT SELECT ON {views} TO {", ".join(roles.values())};
{_drop_role(f"{g}_reader")}"""


def _drop_role(role: str) -> str:
    """Removes a role with everything granted to it, if it is there."""
    return f"""DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '{role}') THEN
    EXECUTE 'DROP OWNED BY {role} CASCADE';
    EXECUTE 'DROP ROLE {role}';
  END IF;
END $$;"""


def drop_sql(schema: str) -> str:
    """Removes the views, the readers and the policies (tests)."""
    g = check_schema(schema)
    return "\n".join([f"DROP SCHEMA IF EXISTS {g} CASCADE;", _drop_role(f"{g}_owner"),
                      *(_drop_role(reader_role(g, p)) for p in PEOPLE)])


# Quoted text first, so a comment mark inside a string is text and a quote inside a comment is not: E'...' strings
# (where \' is a quote), plain strings, quoted names and $tag$ strings, then comments.
_LITERAL = r"\b[eE]'(?:\\.|''|[^'\\])*'|'(?:[^']|'')*'|\$(?P<tag>\w*)\$.*?\$(?P=tag)\$"
_NAME = r'"(?:[^"]|"")*"'
_COMMENTS = re.compile(rf"(?P<keep>{_LITERAL}|{_NAME})|--[^\n]*|/\*.*?\*/", re.S)
_QUOTED = re.compile(rf"{_LITERAL}|{_NAME}", re.S)
_PART = rf"(?:{_NAME}|\w+)"
_WORDS = re.compile(rf"(?P<name>{_PART}(?:\s*\.\s*{_PART})*)|[(),]")  # schema.table is one word
_ENDS_FROM = {"where", "group", "having", "window", "order", "limit", "offset", "fetch", "union", "intersect", "except",
              "select", "with"}


def check_sql(sql: str) -> str:
    """One SELECT statement, comments removed and a final semicolon dropped. Everything else is refused here, with a
    message the model can act on; the database refuses it again (GenieDb.run sends the text in a pipeline, which takes
    one statement only, and the reader cannot write)."""
    text = _COMMENTS.sub(lambda m: m.group("keep") or " ", sql or "").strip().rstrip(";").strip()
    if not text:
        raise GenieSqlError("The SQL is empty.")
    if len(text) > MAX_SQL_CHARS:
        raise GenieSqlError(f"The SQL is longer than {MAX_SQL_CHARS:,} characters.")
    if ";" in _QUOTED.sub("''", text):
        raise GenieSqlError("Only one statement can run at a time.")
    if not re.match(r"(?is)^\s*(select|with)\b", text):
        raise GenieSqlError("Only a SELECT query (or WITH ... SELECT) can run.")
    return text


def _tables_read(sql: str) -> set[str]:
    """The names, in lower case, that the SQL takes rows from: those after FROM, JOIN or TABLE, or a comma in a FROM
    list. A column or an alias of the same name is not one of them."""
    text = _QUOTED.sub(lambda m: m[0] if m[0].startswith('"') else "''", sql).lower()  # names stay, strings go
    found: set[str] = set()
    in_from: list[bool | None] = [False]  # by open bracket: whether in a FROM list, or None where nothing is selected
    due = False  # whether a table's name comes next
    for m in _WORDS.finditer(text):
        word = m[0]
        if word == "(":
            in_from.append(due or None)  # FROM (a JOIN b), or a subquery, whose SELECT changes this
        elif word == ")":
            if len(in_from) > 1:
                in_from.pop()
            due = False
        elif word == ",":
            due = bool(in_from[-1])
        elif word == "from" and in_from[-1] is None:
            pass  # extract(year FROM placed_at)
        elif word in ("from", "join", "table"):
            in_from[-1] = in_from[-1] or word == "from"
            due = True
        elif word in _ENDS_FROM:
            in_from[-1] = due = False
        elif due and word not in ("lateral", "only"):
            found.add(re.findall(_PART, word)[-1].strip('"'))
            due = False
    return found


def hidden_tables(sql: str, hidden: list[str]) -> list[str]:
    """The space's hidden tables that the SQL reads. Hiding is a curation choice (the model is not told about them);
    the reader can still read every view, so this check keeps the model's SQL to the space's tables."""
    read = _tables_read(sql)
    return [t for t in hidden if t in read]


def apart(names: list[str]) -> list[str]:
    """Column names with no two alike: a row is kept by name, so of two called id one would hide the other. The second
    becomes id_2."""
    taken, count = set(names), {}
    out: list[str] = []
    for name in names:
        new = name
        while name in count and new in taken:
            count[name] += 1
            new = f"{name}_{count[name]}"
        count.setdefault(name, 1)
        taken.add(new)
        out.append(new)
    return out


def plain(value: Any) -> Any:
    """A value the page and the model can read as JSON: decimals as numbers, dates as ISO text."""
    if isinstance(value, decimal.Decimal):
        return float(value)
    if isinstance(value, dt.datetime):
        return value.isoformat(timespec="seconds")
    if isinstance(value, (dt.date, dt.time)):
        return value.isoformat()
    if isinstance(value, (bytes, memoryview)):
        return "<binary>"
    return value


def _message(exc: Exception) -> str:
    """The database's own first line, which says what is wrong (a missing column, a type mismatch)."""
    name = type(exc).__name__
    if name == "QueryCanceled":
        return f"The query took longer than {TIMEOUT_MS // 1000} seconds and was stopped. Narrow it or aggregate more."
    if name in ("ReadOnlySqlTransaction", "InsufficientPrivilege"):
        return "Genie can only read the space's tables."
    first = (str(exc).strip().splitlines() or [name])[0]
    return first.removeprefix("ERROR:").strip() or name


# What GenieDb.data_version reads: the views' definitions with the rights PostgreSQL holds for one login, and its own
# counts for the tables the views use and for the documents' chunks.
VERSION_SQL = """WITH views AS (
    SELECT c.oid, c.relname, pg_get_viewdef(c.oid) AS body
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = %(schema)s AND c.relkind = 'v'),
  reads AS (
    SELECT DISTINCT d.refobjid AS relid
    FROM views v JOIN pg_rewrite r ON r.ev_class = v.oid
    JOIN pg_depend d ON d.classid = 'pg_rewrite'::regclass AND d.objid = r.oid
                    AND d.refclassid = 'pg_class'::regclass),
  counts AS (
    SELECT relid, schemaname, relname,
           concat_ws(':', relid, pg_relation_filenode(relid), n_tup_ins, n_tup_upd, n_tup_del) AS n
    FROM pg_stat_user_tables)
  SELECT (SELECT md5(string_agg(relname || body, '' ORDER BY relname)) FROM views),
         (SELECT json_build_array(every_row, ARRAY(SELECT unnest(keys) ORDER BY 1))::text
          FROM {schema}.row_access WHERE login = %(login)s),
         (SELECT string_agg(n, ',' ORDER BY relid) FROM counts JOIN reads USING (relid)),
         (SELECT string_agg(n, ',' ORDER BY relid) FROM counts
          WHERE schemaname = 'public' AND relname LIKE 'chunks%%')"""


def tables_changed(then: str | None, now: str | None) -> bool:
    """Whether the tables, or the rights to them, differ between two of GenieDb.data_version's versions. The documents
    do not count: rows never come from them. False when either is not known, so a change is only claimed when seen."""
    return bool(then and now) and then.split(":")[0] != now.split(":")[0]


class GenieDb:
    """One space's views, made with the owner's connection, and queries, run with a person's reader: Andrew's, who sees
    every row, or somebody else's after `reading_as`. The schemas default to
    the space's own; tests give throwaway ones. `owner` is a pool of the owner's connections to share."""

    def __init__(self, url: str, space: SpaceDef = SHOP, schema: str | None = None, source: str | None = None,
                 connect_timeout_s: int = 3, owner: Pool | None = None):
        self.url, self.space = url, space
        self.schema, self.source = check_schema(schema or space.schema), check_schema(source or space.source)
        self.connect_timeout_s = connect_timeout_s
        self._places = threading.BoundedSemaphore(QUERIES_AT_ONCE)
        self._owner = owner or Pool(url, OWNER_AT_ONCE, connect_timeout_s)
        self._people: dict[str, GenieDb] = {}  # one for each person who has asked, sharing the two above
        self._people_lock = threading.Lock()
        self._become(ANDREW.key)

    def _become(self, person: str) -> None:
        self.person = person
        self._described: tuple[float, str | None, dict[str, Any]] | None = None  # when, of which version, what
        self._lock = threading.Lock()
        self._mine = threading.BoundedSemaphore(PERSON_AT_ONCE)
        self._readers = Pool(reader_url(self.url, self.schema, person), PERSON_AT_ONCE, self.connect_timeout_s)
        self._people[person] = self

    def reading_as(self, person: str) -> GenieDb:
        """The same space as this person sees it: their own login, so their own rows, and their own description."""
        with self._people_lock:
            if person not in self._people:
                copy.copy(self)._become(person)
            return self._people[person]

    def ensure(self) -> dict[str, Any]:
        """Creates or replaces the views and the reader. Needs the shop's tables; takes the lock that keeps two
        processes from doing it at once."""
        if not urlsplit(self.url).password:  # the reader's password would then be one anybody could work out
            raise GenieSqlError("LLM_LAB_PGVECTOR_URL has no password, so Genie cannot make a safe login for its "
                                "reader. Add the owner's password to it.")
        with connect(self.url, self.connect_timeout_s, autocommit=True) as conn:
            if not conn.execute("SELECT to_regclass(%s)", (f"{self.source}.{self.space.check_table}",)).fetchone()[0]:
                raise GenieSqlError(f"This space's data is not loaded yet. Run {self.space.script} first.")
            with conn.transaction():
                locks.xact_lock(conn, "genie", self.schema, "setup")
                conn.execute(create_sql(
                    self.schema, self.source,
                    {p: reader_password(self.url, reader_role(self.schema, p)) for p in PEOPLE}, self.space))
        for db in self._everybody():
            db._readers.close()  # a login keeps the settings its role had when it was made
            with db._lock:
                db._described = None
        return {"schema": self.schema, "readers": [reader_role(self.schema, p) for p in PEOPLE],
                "views": list(self.space.views)}

    def _everybody(self) -> list[GenieDb]:
        with self._people_lock:
            return list(self._people.values())

    def close(self) -> None:
        """Closes the connections kept open."""
        for db in self._everybody():
            db._readers.close()
        self._owner.close()

    def drop(self) -> None:
        self.close()
        with connect(self.url, self.connect_timeout_s, autocommit=True) as conn:
            conn.execute(drop_sql(self.schema))

    def ready(self) -> bool:
        """Whether the views and everybody's reader exist (as the owner sees it: a reader may not exist yet)."""
        roles = [reader_role(self.schema, p) for p in PEOPLE]
        with self._owner.connection() as conn:
            return conn.execute("SELECT to_regclass(%s) IS NOT NULL AND (SELECT count(*) FROM pg_roles "
                                "WHERE rolname = ANY(%s)) = %s",
                                (f"{self.schema}.{self.space.views[0]}", roles, len(roles))).fetchone()[0]

    def data_version(self, documents: bool = False) -> str | None:
        """Changes whenever the space's data does, or this person's rights to it, so a saved answer can tell that it is
        out of date and never reaches somebody with other rights. It covers the views' definitions, the rights as
        PostgreSQL enforces them (which may not be what the code says until set-up runs again), and for each table
        which file holds it and how many rows were ever inserted, updated and deleted; with `documents`, a second part
        after a colon covers their chunks. PostgreSQL keeps those counts, so nothing is scanned; a change can take a few
        seconds to show in them. None when it cannot say: the views are not made, or are being made again just now."""
        import psycopg

        try:
            with self._owner.connection() as conn:
                conn.execute(f"SET statement_timeout = {TIMEOUT_MS}")
                views, rights, tables, chunks = conn.execute(
                    VERSION_SQL.format(schema=self.schema),
                    {"schema": self.schema, "login": reader_role(self.schema, self.person)}).fetchone()
        except psycopg.Error:
            return None
        if not views:
            return None
        parts = [f"{views} {rights} {tables}", *([str(chunks)] if documents else [])]
        return ":".join(hashlib.sha256(p.encode()).hexdigest() for p in parts)

    def run(self, sql: str, limit: int = 500) -> dict[str, Any]:
        """Runs one checked SELECT as the reader, read-only, with a time limit. Returns at most `limit` rows and says
        whether there were more."""
        text = check_sql(sql)
        limit = max(1, min(int(limit), MAX_ROWS))
        import psycopg

        try:
            with self._mine, self._places, self._reader() as conn:
                started = time.perf_counter()
                with conn.transaction():
                    conn.execute(f"SET TRANSACTION READ ONLY; SET LOCAL statement_timeout = {TIMEOUT_MS}; "
                                 f"SET LOCAL search_path = {self.schema}, pg_catalog")
                    # A pipeline, so PostgreSQL itself refuses a second statement, whatever the checks above missed:
                    # one could otherwise end this transaction and lift its time limit.
                    with conn.pipeline():
                        # PostgreSQL stops at the limit: psycopg would otherwise hold every row of a big table here.
                        cur = conn.execute(f"SELECT * FROM (\n{text}\n) AS answer LIMIT {limit + 1}")
                        fetched = cur.fetchall()
                    columns = apart([d.name for d in cur.description])
        except psycopg.Error as exc:
            raise GenieSqlError(_message(exc)) from exc
        rows = [{c: plain(v) for c, v in zip(columns, row)} for row in fetched[:limit]]
        return {"sql": text, "columns": columns, "rows": rows, "row_count": len(rows), "truncated": len(fetched) > limit,
                "ms": round((time.perf_counter() - started) * 1000, 1)}

    @contextmanager
    def _reader(self) -> Iterator[Any]:
        """A connection as the reader. A refused login means the reader was never made (or the database was
        reset), which is a set-up step, not a stopped database."""
        try:
            with self._readers.connection() as conn:
                yield conn
        except VectorDbUnavailable as exc:
            if exc.reason == "login":
                raise GenieSqlError("Genie's reader is not set up. Run ./tools/genie.sh, or Set up on the page.") from exc
            if exc.reason == "full":
                raise GenieSqlError("Too many queries are running just now. Try again in a moment.") from exc
            raise

    def describe(self, tables: list[str] | None = None, fresh: bool = False) -> dict[str, Any]:
        """The views the reader can see: columns with types and comments, row counts, and the values of short text
        columns, so the model filters on values that exist. Kept for a while (DESCRIBE_TTL_S), and for as long again while the
        data has not changed, unless `fresh`."""
        with self._lock:  # held while it is read, so people asking at once share one reading
            kept, now = self._described, time.monotonic()
            if fresh or not kept or now - kept[0] >= DESCRIBE_TTL_S:
                version = self.data_version()
                same = kept and not fresh and version and version == kept[1]
                kept = self._described = (now, version, kept[2] if same else self._describe())
            full = kept[2]
        wanted = set(tables) if tables is not None else set(self.space.views)
        joins = [f"{a} = {b}" for a, b in self.space.joins if a.split(".")[0] in wanted and b.split(".")[0] in wanted]
        return {"tables": [t for t in full["tables"] if t["table"] in wanted], "joins": joins}

    def _describe(self) -> dict[str, Any]:
        import psycopg

        try:
            return self._read_views()
        except psycopg.Error as exc:  # a view being made again just now, or a count that takes too long
            raise GenieSqlError(_message(exc)) from exc

    def _read_views(self) -> dict[str, Any]:
        from psycopg import sql

        with self._reader() as conn:
            cols = conn.execute(
                """SELECT c.table_name, c.column_name, c.data_type,
                          col_description(format('%%I.%%I', c.table_schema, c.table_name)::regclass, c.ordinal_position)
                   FROM information_schema.columns c WHERE c.table_schema = %s
                   ORDER BY c.table_name, c.ordinal_position""", (self.schema,)).fetchall()
            out = []
            for table in self.space.views:
                columns = [{"name": n, "type": t, **({"note": note} if note else {})}
                           for tn, n, t, note in cols if tn == table]
                note = conn.execute("SELECT obj_description(%s::regclass)", (f"{self.schema}.{table}",)).fetchone()[0]
                rows = conn.execute(f"SELECT count(*) FROM {self.schema}.{table}").fetchone()[0]
                for c in columns:
                    if c["type"] in ("text", "character varying") and not c["name"].endswith(("_id", "title", "name")):
                        name = sql.Identifier(c["name"]).as_string(conn)
                        values = conn.execute(
                            f"SELECT {name}, count(*) FROM {self.schema}.{table} WHERE {name} IS NOT NULL "
                            f"GROUP BY 1 ORDER BY 2 DESC LIMIT 13").fetchall()
                        if 0 < len(values) <= 12:
                            c["values"] = [v for v, _ in values]
                out.append({"table": table, "note": note or "", "rows": rows, "columns": columns})
        return {"tables": out}
