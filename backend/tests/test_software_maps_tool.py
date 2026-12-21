"""tools/software_maps.py, which takes the snapshot /software-eras draws. Nothing here goes to the network."""
from __future__ import annotations

import http.client
import importlib.util
import io
import json
import runpy
import sys
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlsplit

import pytest

PATH = Path(__file__).resolve().parents[2] / "tools" / "software_maps.py"
spec = importlib.util.spec_from_file_location("software_maps", PATH)
assert spec and spec.loader
tool = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tool)


def repo(name: str, stars: int, topics: list[str] | None = None, about: str | None = "A  tool") -> dict[str, Any]:
    return {"full_name": name, "stargazers_count": stars, "language": None, "topics": topics or [],
            "description": about}


def test_searches_past_the_thousand_one_search_allows() -> None:
    asked: list[tuple[str, int]] = []

    def get(url: str) -> tuple[Any, None]:
        q = parse_qs(urlsplit(url).query)
        asked.append((q["q"][0], int(q["page"][0])))
        top = 5000 if q["q"][0] == "stars:>1000" else int(q["q"][0].split("..")[1])
        first = top - (int(q["page"][0]) - 1) * 100
        return {"items": [repo(f"o/r{first - i}", first - i) for i in range(100)]}, None

    rows = tool.repositories(get, 1500, pause=0)
    assert len(rows) == 1500 == len({r[0] for r in rows}) and rows[0] == ["o/r5000", 5000, "", [], "A tool"]
    assert asked[0] == ("stars:>1000", 1) and asked[9][1] == 10 and asked[10] == ("stars:1000..4001", 1)


def test_the_end_of_the_list_and_adult_entries(capsys: Any) -> None:
    items = [repo("o/fine", 9, ["cli"], None), repo("o/x", 8, ["nsfw"])]
    assert tool.repositories(lambda url: ({"items": items}, None), 50, pause=0) == [["o/fine", 9, "", ["cli"], ""]]
    assert "1 repositories left out as adult" in capsys.readouterr().err  # counted, so the filter can be checked


def model(name: str, *bases: str, relation: str | None = None, tags: list[str] | None = None) -> dict[str, Any]:
    made = {"baseModels": {"relation": relation, "models": [{"id": b} for b in bases]}} if bases else {}
    return {"id": name, "downloads": 5, "likes": 1, "pipeline_tag": "text-generation", "tags": tags or [], **made}


def test_models_keep_their_bases_and_the_lonely_are_only_counted() -> None:
    asked: list[str] = []
    listed = [model("a/base"), model("a/tuned", "a/base", relation="finetune"),
              model("a/mix", "a/tuned", "b/unlisted", relation="merge"), model("c/alone"),
              model("d/self", "d/self", relation="finetune"), model("e/odd", "a/base", relation="new-way"),
              model("f/hidden", "a/base", tags=["not-for-all-audiences"])]

    def get(url: str) -> tuple[Any, str | None]:
        asked.append(url)
        if "filter=" in url:
            return [model("g/extra", "a/base", relation="quantized")], "more"
        return listed, None

    got = tool.models(get, pages=3, big=1)
    rows = {r[0]: r for r in got["models"]}
    order = [r[0] for r in got["models"]]
    assert got["alone"] == 2 and "c/alone" not in rows and "d/self" not in rows and "f/hidden" not in rows
    assert rows["a/tuned"][4:] == [0, [order.index("a/base")]]
    assert rows["a/mix"][4:] == [3, [order.index("a/tuned"), order.index("b/unlisted")]]
    assert rows["b/unlisted"][1:] == [None, None, 0, -1, []] and rows["e/odd"][4] == -1 and rows["g/extra"][4] == 2
    assert got["tasks"][rows["a/base"][3]] == "text-generation"
    assert len(asked) == 3 and "base_model%3Aa%2Fbase" in asked[-1]  # no next page: it did not ask for more


def test_a_snapshot_is_replaced_only_by_a_complete_one(tmp_path: Path, capsys: Any) -> None:
    def get(url: str) -> tuple[Any, None]:
        return ({"items": [repo("o/r", 5)]} if "github" in url else [model("a/b"), model("a/c", "a/b")]), None

    assert tool.main([], get, tmp_path, 0) == 0
    kept = (tmp_path / "github.json").read_text()
    assert json.loads(kept)["repos"][0][0] == "o/r" and len(json.loads((tmp_path / "models.json").read_text())["taken"]) == 10
    assert "1 repositories" in capsys.readouterr().out

    def offline(url: str) -> Any:
        raise OSError("HTTP Error 403: rate limit exceeded")

    assert tool.main(["github"], offline, tmp_path, 0) == 1
    assert "rate limit" in capsys.readouterr().err and (tmp_path / "github.json").read_text() == kept
    def cut_short(url: str) -> Any:
        raise http.client.IncompleteRead(b"")

    assert tool.main(["models"], cut_short, tmp_path, 0) == 1  # found in review: a traceback
    assert "IncompleteRead" in capsys.readouterr().err
    assert tool.main(["--help"]) == 0 and tool.main(["stars"]) == 2
    assert sorted(p.name for p in tmp_path.iterdir()) == ["github.json", "models.json"]


def test_fetch_reads_the_next_page_and_names_no_one(monkeypatch: pytest.MonkeyPatch) -> None:
    sent: list[Any] = []

    class Reply(io.BytesIO):
        headers = {"Link": '<https://huggingface.co/api/models?cursor=x>; rel="next"'}

    monkeypatch.setattr(tool.urllib.request, "urlopen", lambda request, timeout: sent.append(request) or Reply(b"[1]"))
    assert tool.fetch("https://huggingface.co/api/models") == ([1], "https://huggingface.co/api/models?cursor=x")
    assert sent[0].get_header("User-agent") == "software-maps"
    Reply.headers = {}
    assert tool.fetch("https://huggingface.co/api/models") == ([1], None)


def test_the_committed_snapshot_is_whole() -> None:
    repos = json.loads((tool.DATA / "github.json").read_text())["repos"]
    atlas = json.loads((tool.DATA / "models.json").read_text())
    assert len(repos) == tool.REPOS and all(len(r) == 5 for r in repos)
    n = len(atlas["models"])
    assert n > 5000 and all(0 <= b < n for m in atlas["models"] for b in m[5])
    assert not [m[0] for m in atlas["models"] if tool.ADULT_MODEL.search(m[0])]


def test_a_project_is_not_dropped_for_a_word_only_models_misuse() -> None:
    items = [repo("girls/who-code", 9), repo("o/uncensored-dns", 8)]  # found in review
    assert len(tool.repositories(lambda url: ({"items": items}, None), 50, pause=0)) == 2


def test_it_runs_as_a_script(monkeypatch: pytest.MonkeyPatch, capsys: Any) -> None:
    monkeypatch.setattr(sys, "argv", [str(PATH), "--help"])
    with pytest.raises(SystemExit) as done:
        runpy.run_path(str(PATH), run_name="__main__")
    assert done.value.code == 0 and "both maps" in capsys.readouterr().out
