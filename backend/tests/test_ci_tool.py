"""tools/ci.py, the lab's CI: which areas run (changed against a branch, or since they last passed), the cache that
skips an unchanged area and keeps its coverage report, failures, and the coverage gate. It runs in a throwaway git
repository with small fake areas, so it never runs the lab's own suites. tools/ci.sh and tools/coverage.sh are run too."""
from __future__ import annotations

import importlib.util
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

ROOT = Path(__file__).resolve().parents[2]


def load(name: str):
    """tools/ci.py as a module; registered first, as its dataclasses need it in sys.modules."""
    s = importlib.util.spec_from_file_location(name, ROOT / "tools" / "ci.py")
    module = importlib.util.module_from_spec(s)
    sys.modules[name] = module
    s.loader.exec_module(module)
    return module


ci = load("ci_tool")


def sh(*args: str, cwd: Path) -> None:
    subprocess.run(args, cwd=cwd, check=True, capture_output=True)


@pytest.fixture
def repo(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """A git repo with two areas: `app` (passes; with coverage it writes a report) and `web` (fails when told to)."""
    sh("git", "init", "-q", "-b", "main", cwd=tmp_path)
    sh("git", "config", "user.email", "t@example.com", cwd=tmp_path)
    sh("git", "config", "user.name", "t", cwd=tmp_path)
    (tmp_path / "app").mkdir()
    (tmp_path / "app" / "a.py").write_text("x = 1\n")
    (tmp_path / "app" / "skip.txt").write_text("not read\n")
    (tmp_path / "web").mkdir()
    (tmp_path / "web" / "w.ts").write_text("ok\n")
    sh("git", "add", "-A", cwd=tmp_path)
    sh("git", "commit", "-qm", "start", cwd=tmp_path)
    report = "cov/app.xml"
    write_report = f"import pathlib; p = pathlib.Path('{report}'); p.parent.mkdir(exist_ok=True); p.write_text('<r/>')"
    fail_if = "import pathlib, sys; sys.exit(1 if 'fail' in pathlib.Path('web/w.ts').read_text() else 0)"
    areas = {
        "app": ci.Area("app", paths=("app/",), skip=("app/skip.txt",), steps=((sys.executable, "-c", "pass"),),
                       covered=((sys.executable, "-c", write_report),), report=report, env={"X": "1"}),
        "web": ci.Area("web", paths=("web/",), steps=((sys.executable, "-c", fail_if),)),
    }
    monkeypatch.setattr(ci, "ROOT", tmp_path)
    monkeypatch.setattr(ci, "CACHE", tmp_path / "generated" / "ci-cache")
    monkeypatch.setattr(ci, "COVERAGE", tmp_path / "generated" / "coverage")
    monkeypatch.setattr(ci, "AREAS", areas)
    return tmp_path


def test_an_area_runs_until_it_passes_then_is_skipped_until_its_files_change(repo: Path, capsys) -> None:
    assert [p.why for p in ci.plan(["app", "web"], None, False, False)] == ["never passed here"] * 2
    assert ci.main([]) == 0
    assert all(not p.run for p in ci.plan(["app", "web"], None, False, False))
    assert ci.main([]) == 0 and "unchanged since it last passed" in capsys.readouterr().out
    (repo / "app" / "skip.txt").write_text("changed, but the area does not read it\n")
    assert not ci.plan(["app"], None, False, False)[0].run
    (repo / "app" / "new.py").write_text("y = 2\n")  # a new, untracked file counts
    [p] = ci.plan(["app"], None, False, False)
    assert p.run and p.why == "changed since it last passed"
    assert ci.plan(["web"], None, True, False)[0].run  # --all ignores the cache


def test_since_a_branch_leaves_out_areas_it_does_not_change(repo: Path) -> None:
    assert ci.plan(["app", "web"], "HEAD", False, False) == []
    (repo / "web" / "w.ts").write_text("edited\n")
    assert [p.area.name for p in ci.plan(["app", "web"], "HEAD", False, False)] == ["web"]
    assert ci.touches(ci.AREAS["app"], {"app/a.py"}) and not ci.touches(ci.AREAS["app"], {"app/skip.txt"})


def test_a_failing_area_fails_the_run_and_is_not_remembered(repo: Path, capsys) -> None:
    (repo / "web" / "w.ts").write_text("fail\n")
    assert ci.main(["web"]) == 1
    assert "Failed: web" in capsys.readouterr().out
    assert ci.cached(ci.AREAS["web"]) is None
    ci.CACHE.mkdir(parents=True, exist_ok=True)
    (ci.CACHE / "web.json").write_text("not json")
    assert ci.cached(ci.AREAS["web"]) is None  # a broken cache entry is ignored, not fatal


def test_coverage_keeps_the_report_and_reuses_it_when_the_area_is_skipped(repo: Path, monkeypatch) -> None:
    calls: list[list[str]] = []
    real = subprocess.run

    def fake(args, **kw):  # the diff-cover gate; every other step runs for real
        if "diff_cover.diff_cover_tool" in args:
            calls.append(list(args))
            return SimpleNamespace(returncode=0)
        return real(args, **kw)

    monkeypatch.setattr(ci.subprocess, "run", fake)
    assert ci.main(["--coverage", "--base", "HEAD", "--report", "app"]) == 0
    assert (ci.CACHE / "app.coverage.xml").exists() and ci.cached(ci.AREAS["app"], True)["report"] is True
    assert not ci.plan(["app"], None, False, False)[0].run  # a measured pass counts for the plain checks too
    (repo / "cov" / "app.xml").unlink()
    assert not ci.plan(["app"], None, False, True)[0].run
    assert ci.main(["--coverage", "--base", "HEAD", "app"]) == 0
    assert (repo / "cov" / "app.xml").exists()  # put back from the cache for the gate
    assert "--compare-branch=HEAD" in calls[-1] and "--show-uncovered" in calls[0] and "cov/app.xml" in calls[-1]
    # a measured pass whose report was lost must run again, for the gate's sake
    (ci.CACHE / "app.coverage.json").write_text('{"fingerprint": "%s"}' % ci.fingerprint(ci.AREAS["app"], True))
    assert ci.plan(["app"], None, False, True)[0].why == "no kept coverage report"


def test_the_plain_and_measured_checks_keep_separate_passes(repo: Path, monkeypatch) -> None:
    real = subprocess.run
    monkeypatch.setattr(ci.subprocess, "run", lambda args, **kw: SimpleNamespace(returncode=0)
                        if "diff_cover.diff_cover_tool" in args else real(args, **kw))
    assert ci.main(["app"]) == 0  # the tests, as an agent runs them first
    assert ci.plan(["app"], None, False, True)[0].why == "never passed here"  # nothing measured yet
    assert ci.main(["--coverage", "--base", "HEAD", "app"]) == 0  # then the gate
    assert ci.main(["app"]) == 0 and ci.main(["--coverage", "--base", "HEAD", "app"]) == 0
    assert [p.run for p in ci.plan(["app"], None, False, False) + ci.plan(["app"], None, False, True)] == [False, False]
    # an area with no measured steps runs its plain ones under --coverage, rather than nothing
    assert ci.commands(ci.AREAS["web"], True) == ci.AREAS["web"].steps
    assert ci.fingerprint(ci.AREAS["web"], True) == ci.fingerprint(ci.AREAS["web"], False)


def test_the_gate_never_reads_a_report_this_run_did_not_make_or_keep(repo: Path, monkeypatch) -> None:
    gated: list[list[str]] = []
    real = subprocess.run
    monkeypatch.setattr(ci.subprocess, "run", lambda args, **kw: (gated.append(list(args)), SimpleNamespace(
        returncode=0))[1] if "diff_cover.diff_cover_tool" in args else real(args, **kw))
    (repo / "cov").mkdir()
    (repo / "cov" / "app.xml").write_text("<stale/>")  # from an earlier run, before app's lines moved
    assert ci.main(["--coverage", "--base", "HEAD", "web"]) == 0
    assert not any("cov/app.xml" in args for args in gated)  # app was not part of this run
    (ci.CACHE / "app.coverage.json").write_text('{"fingerprint": "%s", "report": true}' % ci.fingerprint(
        ci.AREAS["app"], True))  # a pass whose kept report has gone missing
    assert ci.plan(["app"], None, False, True)[0].why == "no kept coverage report"
    assert ci.main(["--coverage", "--base", "HEAD", "app"]) == 0
    assert (repo / "cov" / "app.xml").read_text() == "<r/>"  # made by this run, and the stale one never gated


def test_the_gate_fails_on_uncovered_lines_and_passes_with_no_reports(repo: Path, monkeypatch, capsys) -> None:
    app = [ci.AREAS["app"]]
    assert ci.gate("HEAD", False, app) is True and "nothing to gate" in capsys.readouterr().out
    (repo / "cov").mkdir()
    (repo / "cov" / "app.xml").write_text("<r/>")
    real = subprocess.run
    monkeypatch.setattr(ci.subprocess, "run",  # diff-cover finds uncovered lines; git still runs for real
                        lambda args, **kw: SimpleNamespace(returncode=1) if "diff_cover.diff_cover_tool" in args
                        else real(args, **kw))
    assert ci.gate("HEAD", False, app) is False
    (ci.CACHE).mkdir(parents=True)
    (ci.CACHE / "app.coverage.json").write_text('{"fingerprint": "%s", "report": true}' % ci.fingerprint(ci.AREAS["app"], True))
    (ci.CACHE / "app.coverage.xml").write_text("<r/>")
    assert ci.main(["--coverage", "app"]) == 1  # skipped area, failed gate


def test_list_runs_nothing_and_an_unknown_area_is_refused(repo: Path, capsys) -> None:
    assert ci.main(["--list"]) == 0
    assert ci.cached(ci.AREAS["app"]) is None
    assert ci.main(["--list", "--since", "HEAD"]) == 0 and "nothing to run" in capsys.readouterr().out
    with pytest.raises(SystemExit):
        ci.main(["nope"])
    assert "unknown area: nope" in capsys.readouterr().err


def test_plan_out_lists_the_areas_that_will_run_for_ci_to_set_up(repo: Path, tmp_path: Path) -> None:
    out = tmp_path / "github_output"
    assert ci.main(["--list", "--plan-out", str(out)]) == 0
    assert ci.main(["app"]) == 0
    assert ci.main(["--list", "--plan-out", str(out)]) == 0  # app now passed, so only web would run
    assert out.read_text() == "run=app web\nrun=web\n"


def test_the_checks_never_see_the_keys_and_the_fingerprint_ignores_the_interpreter(repo: Path, monkeypatch) -> None:
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-not-for-tests")
    monkeypatch.setenv("GH_TOKEN", "not-for-tests")
    leak = "import os, sys; sys.exit(1 if {'ANTHROPIC_API_KEY', 'GH_TOKEN'} & set(os.environ) else 0)"
    area = ci.Area("env", paths=("app/",), steps=((sys.executable, "-c", leak), (sys.executable, "-c", "import os; assert os.environ['X'] == '1'")), env={"X": "1"})
    assert ci.run(area, False) is True
    before = ci.fingerprint(ci.AREAS["app"], False)
    monkeypatch.setattr(ci, "PY", "/elsewhere/python")  # CI plans with the runner's python3, then runs with .venv's
    moved = ci.Area("app", paths=("app/",), skip=("app/skip.txt",), steps=(("/elsewhere/python", "-c", "pass"),))
    assert ci.fingerprint(moved, False) == before


def test_the_real_areas_cover_what_their_tests_read() -> None:
    fresh = load("ci_tool_real")  # the fixture replaces AREAS on `ci`; this copy keeps the real ones
    backend = fresh.files(fresh.AREAS["backend"])
    assert ".env.example" in backend and ".github/workflows/infra.yml" in backend  # backend tests read both
    assert not any(f.startswith(("frontend/", "python/coding_project/")) for f in backend)
    frontend = fresh.files(fresh.AREAS["frontend"])
    assert "frontend/package.json" in frontend and not any(f.startswith("frontend/dist/") for f in frontend)


def test_the_shell_scripts_print_their_help_and_plan() -> None:
    for script in ("ci.sh", "coverage.sh"):
        out = subprocess.run([str(ROOT / "tools" / script), "--help"], capture_output=True, text=True, check=True).stdout
        assert "./tools/" + script in out
    out = subprocess.run([str(ROOT / "tools" / "ci.sh"), "--list", "stack"], capture_output=True, text=True, check=True)
    assert out.stdout.startswith("stack")


@pytest.mark.parametrize("script, word", [("ci.py", "--since"), ("ci_fix.py", "guard")])
def test_both_tools_run_as_scripts(script: str, word: str, monkeypatch: pytest.MonkeyPatch, capsys) -> None:
    import runpy

    monkeypatch.setattr("sys.argv", [script, "--help"])
    with pytest.raises(SystemExit) as done:
        runpy.run_path(str(ROOT / "tools" / script), run_name="__main__")
    assert done.value.code == 0 and word in capsys.readouterr().out


def test_an_area_that_should_have_measured_but_made_no_report_fails_the_gate(repo: Path, monkeypatch, capsys) -> None:
    import dataclasses

    silent = dataclasses.replace(ci.AREAS["app"], covered=((sys.executable, "-c", "pass"),))  # writes no report
    monkeypatch.setitem(ci.AREAS, "app", silent)
    assert ci.main(["--coverage", "--base", "HEAD", "app"]) == 1
    assert "No coverage report from: app" in capsys.readouterr().out
