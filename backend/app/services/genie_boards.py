"""Genie's dashboards in PostgreSQL: one of their own for each person, and a shared one in each space that everybody sees.

A widget is a title, SQL and a chart. Sharing one, or copying one from the shared dashboard to your own, copies those and
never its rows: rows are kept for each person who looks, read with their own login (genie_db.py), so the same shared
chart shows Nancy her orders and Andrew everybody's.

Row-level security keeps people apart here too. Every call runs as `<schema>_member`, a role that can do only what is
granted below, with `app.person` naming who it is for, and the policies compare rows with that name. A setting is safe
enough here, and not for Genie's data, because no SQL a model or a person wrote ever runs on these tables.
"""
from __future__ import annotations

import json
import uuid
from collections.abc import Iterable, Iterator
from contextlib import contextmanager
from typing import Any

from ..core.errors import ApiError
from ..gateways import pg_locks as locks
from ..gateways.pg_pool import Pool, Tables
from .genie_people import ANDREW, PEOPLE
from .shop_schema import check_schema

SCHEMA = "genie_boards"
MAX_WIDGETS = 40  # on one dashboard
COLUMNS = "id, title, sql, viz, owner, shared"  # as _entry reads them


def create_sql(schema: str) -> str:
    b = check_schema(schema)
    member, me = f"{b}_member", "current_setting('app.person', true)"
    curators = ", ".join(f"('{p.key}')" for p in PEOPLE.values() if p.curator)
    curator = f"EXISTS (SELECT 1 FROM {b}.curators WHERE person = {me})"

    def policy(table: str, name: str, rule: str) -> str:
        return f"DROP POLICY IF EXISTS {name} ON {b}.{table};\nCREATE POLICY {name} ON {b}.{table} {rule};"

    return f"""CREATE SCHEMA IF NOT EXISTS {b};
CREATE TABLE IF NOT EXISTS {b}.started (space text PRIMARY KEY);  -- spaces whose shared dashboard has been filled once
CREATE TABLE IF NOT EXISTS {b}.curators (person text PRIMARY KEY);  -- who may remove anybody's shared widget
DELETE FROM {b}.curators;
INSERT INTO {b}.curators VALUES {curators};
CREATE TABLE IF NOT EXISTS {b}.widgets (
  id text PRIMARY KEY,
  space text NOT NULL,
  owner text NOT NULL CHECK (owner <> ''),  -- whose dashboard it is on, or who shared it
  shared boolean NOT NULL,
  title text NOT NULL,
  sql text NOT NULL,
  viz text NOT NULL,                        -- JSON with its keys in order, so equal charts are equal text
  place bigint GENERATED ALWAYS AS IDENTITY
);
CREATE TABLE IF NOT EXISTS {b}.rows (
  widget_id text NOT NULL REFERENCES {b}.widgets ON DELETE CASCADE,
  person text NOT NULL,                     -- who read them: their rights decided what is in here
  body json NOT NULL,                       -- columns, rows, truncated
  retrieved float8 NOT NULL,                -- seconds since 1970
  version text,                             -- of the data, then
  PRIMARY KEY (widget_id, person)
);
DO $$ BEGIN
  CREATE ROLE {member} NOLOGIN NOSUPERUSER NOBYPASSRLS;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
GRANT {member} TO CURRENT_USER;
GRANT USAGE ON SCHEMA {b} TO {member};
GRANT SELECT ON {b}.curators TO {member};
GRANT SELECT, INSERT, DELETE ON {b}.widgets TO {member};
GRANT SELECT, INSERT, UPDATE ON {b}.rows TO {member};
ALTER TABLE {b}.widgets ENABLE ROW LEVEL SECURITY;
ALTER TABLE {b}.rows ENABLE ROW LEVEL SECURITY;
{policy("widgets", "see", f"FOR SELECT USING (shared OR owner = {me})")}
{policy("widgets", "add", f"FOR INSERT WITH CHECK (owner = {me})")}
{policy("widgets", "remove", f"FOR DELETE USING (owner = {me} OR (shared AND {curator}))")}
{policy("rows", "own", f'''USING (person = {me})
  WITH CHECK (person = {me} AND EXISTS (SELECT 1 FROM {b}.widgets w WHERE w.id = widget_id))''')}"""


def drop_sql(schema: str) -> str:
    """Removes the tables and their role (tests)."""
    b = check_schema(schema)
    return f"""DROP SCHEMA IF EXISTS {b} CASCADE;
DROP ROLE IF EXISTS {b}_member;"""


def viz_text(viz: dict[str, Any]) -> str:
    return json.dumps(viz, sort_keys=True)


def same_chart(sql: str, viz: dict[str, Any]) -> tuple[str, str]:
    """What makes two widgets the same: their SQL and how it is drawn. A title is only wording, and a part left empty
    is the same as one left out."""
    return sql, viz_text({k: v for k, v in viz.items() if v and k != "title"})


class Boards:
    def __init__(self, pool: Pool, schema: str = SCHEMA):
        self.pool, self.schema = pool, check_schema(schema)
        self.tables = Tables(pool, self.schema, create_sql)

    def ensure(self) -> None:
        """Creates the tables and policies if they are not there, or brings them up to date."""
        self.tables.ensure()

    @contextmanager
    def _as(self, person: str) -> Iterator[Any]:
        """A transaction in which the policies hold for this person: every statement below runs in one."""
        with self.tables.connection() as conn, conn.transaction():
            conn.execute(f"SET LOCAL ROLE {self.schema}_member")
            conn.execute("SELECT set_config('app.person', %s, true)", (person,))
            yield conn

    # ----- widgets -----
    def start(self, space: str, shared: list[dict[str, Any]]) -> None:
        """Fills a space's shared dashboard with its starting widgets, once, as Andrew's: he looks after it."""
        if space in self.tables.done:
            return
        with self._as(ANDREW.key) as conn:
            conn.execute("RESET ROLE")
            locks.xact_lock(conn, "genie", self.schema, space)
            if conn.execute(f"INSERT INTO {self.schema}.started VALUES (%s) ON CONFLICT DO NOTHING RETURNING 1",
                            (space,)).fetchone():
                conn.execute(f"SET LOCAL ROLE {self.schema}_member")
                for w in shared:
                    self._insert(conn, space, ANDREW.key, True, w)
        self.tables.done.add(space)

    def widgets(self, space: str, person: str, shared: bool) -> list[dict[str, Any]]:
        """A dashboard's widgets, in the order they were added; a shared one says whether this person has `kept` the same
        chart on their own. No condition here keeps people apart: PostgreSQL does."""
        with self._as(person) as conn:
            rows = conn.execute(f"SELECT {COLUMNS} FROM {self.schema}.widgets WHERE space = %s ORDER BY place",
                                (space,)).fetchall()
        every = [self._entry(r, person) for r in rows]
        own = {same_chart(w["sql"], w["viz"]) for w in every if not w["shared"]}
        return [{**w, **({"kept": same_chart(w["sql"], w["viz"]) in own} if shared else {})}
                for w in every if w["shared"] == shared]

    def widget(self, space: str, person: str, widget_id: str) -> dict[str, Any] | None:
        """One widget this person can see, on either dashboard."""
        with self._as(person) as conn:
            r = conn.execute(f"SELECT {COLUMNS} FROM {self.schema}.widgets "
                             "WHERE space = %s AND id = %s", (space, widget_id)).fetchone()
            return self._entry(r, person) if r else None

    @staticmethod
    def _entry(r: tuple, person: str) -> dict[str, Any]:
        id_, title, sql, viz, owner, shared = r
        by = PEOPLE.get(owner)
        return {"id": id_, "title": title, "sql": sql, "viz": json.loads(viz), "shared": shared,
                **({"by": by.name if by else owner} if shared else {}),
                "removable": owner == person or bool(shared and PEOPLE[person].curator)}  # as the policy decides

    def add(self, space: str, person: str, shared: bool, widget: dict[str, Any]) -> dict[str, Any]:
        """Adds a widget to this person's dashboard, or to the shared one. The same chart of the same SQL is on a
        dashboard once, so adding it again gives back the one that is there."""
        with self._as(person) as conn:
            locks.xact_lock(conn, "genie", self.schema, space, "shared" if shared else person)
            have = conn.execute(f"SELECT {COLUMNS} FROM {self.schema}.widgets "
                                "WHERE space = %s AND shared = %s", (space, shared)).fetchall()
            for w in (self._entry(r, person) for r in have):
                if same_chart(w["sql"], w["viz"]) == same_chart(widget["sql"], widget["viz"]):
                    return w
            if len(have) >= MAX_WIDGETS:
                raise ApiError(400, "invalid_request", f"This dashboard already has {MAX_WIDGETS} widgets.")
            return self._insert(conn, space, person, shared, widget)

    def _insert(self, conn: Any, space: str, person: str, shared: bool, w: dict[str, Any]) -> dict[str, Any]:
        r = conn.execute(
            f"INSERT INTO {self.schema}.widgets (id, space, owner, shared, title, sql, viz) "
            f"VALUES (%s, %s, %s, %s, %s, %s, %s) RETURNING {COLUMNS}",
            (f"w-{uuid.uuid4().hex[:12]}", space, person, shared, w["title"], w["sql"], viz_text(w["viz"]))).fetchone()
        return self._entry(r, person)

    def remove(self, space: str, person: str, widget_id: str) -> None:
        """Removes a widget, with everybody's rows of it. PostgreSQL decides whether this person may."""
        with self._as(person) as conn:
            gone = conn.execute(f"DELETE FROM {self.schema}.widgets WHERE space = %s AND id = %s RETURNING 1",
                                (space, widget_id)).fetchone()
            if not gone and conn.execute(f"SELECT 1 FROM {self.schema}.widgets WHERE space = %s AND id = %s",
                                         (space, widget_id)).fetchone():
                raise ApiError(403, "not_allowed", "Only the person who shared this widget, or whoever looks after the "
                                                   "shared dashboard, can remove it.")

    def reset(self, space: str, person: str, widgets: list[dict[str, Any]]) -> None:
        """Puts the shared dashboard back to its starting widgets. Only its curator may."""
        if not PEOPLE[person].curator:
            raise ApiError(403, "not_allowed", "Only whoever looks after the shared dashboard can reset it.")
        with self._as(person) as conn:
            locks.xact_lock(conn, "genie", self.schema, space, "shared")
            conn.execute(f"DELETE FROM {self.schema}.widgets WHERE space = %s AND shared", (space,))
            for w in widgets:
                self._insert(conn, space, person, True, w)

    # ----- the rows each person last saw -----
    def rows(self, person: str, widget_ids: Iterable[str]) -> dict[str, dict[str, Any]]:
        with self._as(person) as conn:
            return {i: {**body, "retrieved": at, "version": version} for i, body, at, version in conn.execute(
                f"SELECT widget_id, body, retrieved, version FROM {self.schema}.rows WHERE widget_id = ANY(%s)",
                (list(widget_ids),))}

    def save_rows(self, person: str, rows: dict[str, dict[str, Any]]) -> None:
        """Keeps the rows this person's reader returned. Rows never go back in time: of two refreshes at once, or an
        answer added again later, the newest read stays. A widget removed meanwhile, or not theirs to see, is passed over."""
        import psycopg

        with self._as(person) as conn:
            for widget_id, r in rows.items():
                try:
                    with conn.transaction():
                        self._keep(conn, person, widget_id, r)
                except psycopg.errors.ForeignKeyViolation:
                    pass  # it went at this moment

    def _keep(self, conn: Any, person: str, widget_id: str, r: dict[str, Any]) -> None:
        body = json.dumps({k: r.get(k) for k in ("columns", "rows", "truncated")}, default=str)
        conn.execute(
            f"INSERT INTO {self.schema}.rows AS old (widget_id, person, body, retrieved, version) "
            f"SELECT id, %s, %s::json, %s::float8, %s FROM {self.schema}.widgets WHERE id = %s "
            "ON CONFLICT (widget_id, person) DO UPDATE SET body = EXCLUDED.body, "
            "retrieved = EXCLUDED.retrieved, version = EXCLUDED.version WHERE old.retrieved <= EXCLUDED.retrieved",
            (person, body, r["retrieved"], r.get("version"), widget_id))
