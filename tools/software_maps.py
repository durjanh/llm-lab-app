#!/usr/bin/env python3
"""Takes the snapshot of GitHub and Hugging Face that the /software-eras page draws, so the page needs no backend.

    python3 tools/software_maps.py            both maps (about four minutes: GitHub allows ten searches a minute)
    python3 tools/software_maps.py github     only the repositories
    python3 tools/software_maps.py models     only the models

It reads public listings without an account and writes two files in frontend/src/pages/software-eras/data/, which are
committed. Only what the maps draw is kept: names, counts, topics and base models, never who starred or liked what.
Entries marked as adult are left out. Safe to run again: each file is replaced only by a complete new one.
"""
from __future__ import annotations

import datetime
import http.client
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request
from collections import Counter
from pathlib import Path
from typing import Any, Callable

DATA = Path(__file__).resolve().parents[1] / "frontend" / "src" / "pages" / "software-eras" / "data"
REPOS = 3000
GITHUB_PAUSE_S = 6.5  # ten searches a minute without an account
MODEL_PAGES = 4  # pages of a thousand, by downloads and again by likes
BIG_BASES = 12  # the bases with the most models made from them, each asked for its own thousand
RELATIONS = ("finetune", "adapter", "quantized", "merge")
ADULT = re.compile(r"nsfw|porn|hentai|erotic|\bsex", re.I)
# Models are often named after what they draw, so more words are needed there than would be fair to a code project
ADULT_MODEL = re.compile(ADULT.pattern + r"|nude|nudi|undress|lewd|waifu|girl|uncensored|abliterat|heretic|"
                         r"not-for-all-audiences", re.I)

Fetch = Callable[[str], tuple[Any, str | None]]


def fetch(url: str) -> tuple[Any, str | None]:
    """The JSON at a URL, and the next page's URL when the reply names one."""
    request = urllib.request.Request(url, headers={"User-Agent": "software-maps", "Accept": "application/json"})
    with urllib.request.urlopen(request, timeout=60) as reply:  # noqa: S310  (only the two addresses below)
        following = re.search(r'<([^>]+)>;\s*rel="next"', reply.headers.get("Link") or "")
        return json.load(reply), following.group(1) if following else None


def repositories(get: Fetch, wanted: int = REPOS, pause: float = GITHUB_PAUSE_S) -> list[list[Any]]:
    """The most starred repositories as [name, stars, language, topics, description]. One search returns a thousand
    at most, so each further search starts from the fewest stars seen."""
    seen: dict[str, list[Any]] = {}
    left_out: set[str] = set()
    ceiling = ""
    while len(seen) < wanted:
        before = len(seen)
        for page in range(1, 11):
            query = urllib.parse.urlencode({"q": f"stars:{ceiling or '>1000'}", "sort": "stars", "per_page": 100,
                                            "page": page})
            items = get(f"https://api.github.com/search/repositories?{query}")[0]["items"]
            for r in items:
                about = " ".join((r.get("description") or "").split())[:140]
                if ADULT.search(" ".join([r["full_name"], about, *r["topics"]])):
                    left_out.add(r["full_name"])
                    continue
                seen[r["full_name"]] = [r["full_name"], r["stargazers_count"], r["language"] or "", r["topics"], about]
            if len(seen) >= wanted or len(items) < 100:
                break
            time.sleep(pause)
        if len(seen) == before:
            break  # nothing new: the list has ended
        ceiling = f"1000..{min(r[1] for r in seen.values())}"
        time.sleep(pause)
    print(f"{len(left_out)} repositories left out as adult", file=sys.stderr)  # so the filter can be checked
    return list(seen.values())[:wanted]


def models(get: Fetch, pages: int = MODEL_PAGES, big: int = BIG_BASES) -> dict[str, Any]:
    """The most downloaded and most liked models, and those made from the largest bases, each with its bases as
    positions in the list. A base that was not itself listed is added, with no counts."""
    fields = "&".join(f"expand[]={f}" for f in ("baseModels", "downloads", "likes", "pipeline_tag", "tags"))
    found: dict[str, dict[str, Any]] = {}
    left_out: set[str] = set()

    def take(url: str | None, count: int) -> None:
        for _ in range(count):
            if not url:
                return
            rows, url = get(url)
            for m in rows:
                if ADULT_MODEL.search(" ".join([m["id"], *(m.get("tags") or [])])):
                    left_out.add(m["id"])
                else:
                    found[m["id"]] = m

    for order in ("downloads", "likes"):
        take(f"https://huggingface.co/api/models?sort={order}&direction=-1&limit=1000&{fields}", pages)

    def bases(m: dict[str, Any]) -> list[str]:
        ids = [b["id"] for b in (m.get("baseModels") or {}).get("models") or []]
        return [i for i in dict.fromkeys(ids) if i != m["id"] and not ADULT_MODEL.search(i)]

    for base, _ in Counter(b for m in found.values() for b in bases(m)).most_common(big):
        wanted = urllib.parse.quote(f"base_model:{base}", safe="")
        take(f"https://huggingface.co/api/models?filter={wanted}&sort=downloads&direction=-1&limit=1000&{fields}", 1)

    parents = {name: bases(m) for name, m in found.items()}
    linked = {b for above in parents.values() for b in above}
    alone = [name for name in found if not parents[name] and name not in linked]  # no known relative: only counted
    names = [n for n in dict.fromkeys([*found, *sorted(linked)]) if n in linked or parents.get(n)]
    place = {name: i for i, name in enumerate(names)}
    tasks = sorted({m.get("pipeline_tag") or "" for m in found.values()} | {""})
    rows = []
    for name in names:
        m = found.get(name, {})
        relation = (m.get("baseModels") or {}).get("relation")
        how = RELATIONS.index(relation) if relation in RELATIONS else -1
        rows.append([name, m.get("downloads"), m.get("likes"), tasks.index(m.get("pipeline_tag") or ""), how,
                     [place[b] for b in parents.get(name, [])]])
    print(f"{len(left_out)} models left out as adult", file=sys.stderr)
    return {"tasks": tasks, "relations": list(RELATIONS), "alone": len(alone), "models": rows}


def save(name: str, body: dict[str, Any], folder: Path = DATA) -> Path:
    """Writes one snapshot with the day it was taken, replacing the old one only once it is complete."""
    folder.mkdir(parents=True, exist_ok=True)
    path, part = folder / f"{name}.json", folder / f"{name}.json.part"
    part.write_text(json.dumps({"taken": datetime.date.today().isoformat(), **body}, ensure_ascii=False,
                               separators=(",", ":")) + "\n")
    os.replace(part, path)
    return path


def main(argv: list[str], get: Fetch = fetch, folder: Path = DATA, pause: float = GITHUB_PAUSE_S) -> int:
    which = argv or ["github", "models"]
    if any(w not in ("github", "models") for w in which):
        print(__doc__)
        return 0 if which[0] in ("-h", "--help") else 2
    try:
        if "github" in which:
            repos = repositories(get, pause=pause)
            print(f"{len(repos)} repositories -> {save('github', {'repos': repos}, folder)}")
        if "models" in which:
            atlas = models(get)
            print(f"{len(atlas['models'])} models -> {save('models', atlas, folder)}")
    except (OSError, http.client.HTTPException, KeyError, TypeError, ValueError) as exc:
        # Offline, a rate limit, a reply cut short or one of another shape
        print(f"Stopped: {exc!r}. The last snapshot is kept; try again in a few minutes.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
