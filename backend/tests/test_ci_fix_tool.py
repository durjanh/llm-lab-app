"""tools/ci_fix.py and the two workflows: the CI-fixing agent stops after two rounds, never changes the CI, and never
runs for a fork's branch or for main, and CI runs the same tools/ci.py a person runs. The helper runs in a throwaway
git repository; the workflows are read as YAML and checked for the rules that keep the agent safe."""
from __future__ import annotations

import importlib.util
import subprocess
import sys
from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[2]
_spec = importlib.util.spec_from_file_location("ci_fix_tool", ROOT / "tools" / "ci_fix.py")
fix = importlib.util.module_from_spec(_spec)
sys.modules["ci_fix_tool"] = fix
_spec.loader.exec_module(fix)


def sh(*args: str, cwd: Path) -> None:
    subprocess.run(args, cwd=cwd, check=True, capture_output=True)


@pytest.fixture
def repo(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """A branch one commit ahead of main, with a test file and a workflow."""
    sh("git", "init", "-q", "-b", "main", cwd=tmp_path)
    sh("git", "config", "user.email", "t@example.com", cwd=tmp_path)
    sh("git", "config", "user.name", "t", cwd=tmp_path)
    (tmp_path / "app.py").write_text("x = 1\n")
    (tmp_path / "test_app.py").write_text("def test(): pass\n")
    (tmp_path / ".github" / "workflows").mkdir(parents=True)
    (tmp_path / ".github" / "workflows" / "ci.yml").write_text("name: ci\n")
    sh("git", "add", "-A", cwd=tmp_path)
    sh("git", "commit", "-qm", "start", cwd=tmp_path)
    sh("git", "checkout", "-qb", "feature", cwd=tmp_path)
    (tmp_path / "app.py").write_text("x = 2\n")
    sh("git", "commit", "-qam", "a person's change", cwd=tmp_path)
    monkeypatch.setattr(fix, "ROOT", tmp_path)
    monkeypatch.setattr(fix, "WORK", tmp_path / "generated" / "ci-fix")
    return tmp_path


def fix_commit(repo: Path, n: int) -> None:
    (repo / "app.py").write_text(f"x = {10 + n}\n")
    sh("git", "commit", "-qam", f"fix(ci): round {n}", "--trailer", f"{fix.TRAILER}: {n}", cwd=repo)


def test_rounds_are_counted_from_the_branchs_commits_and_stop_at_two(repo: Path, capsys) -> None:
    assert fix.rounds("main") == 0 and not fix.last_was_fix()
    fix_commit(repo, 1)
    assert fix.rounds("main") == 1 and fix.last_was_fix()
    assert fix.main(["status", "--base", "main"]) == 0
    assert capsys.readouterr().out == "rounds=1\nlast=fix\ngo=true\n"
    fix_commit(repo, 2)
    (repo / "app.py").write_text("x = 99\n")
    sh("git", "commit", "-qam", "a person tries again", cwd=repo)
    fix.main(["status", "--base", "main"])
    assert capsys.readouterr().out == "rounds=2\nlast=person\ngo=false\n"  # the cap holds after a person's push


def test_the_prompt_gives_the_round_and_the_end_of_the_log_without_noise(tmp_path: Path, capsys) -> None:
    log = tmp_path / "failed.log"
    lines = [f"ci\tRun\t2026-12-09T10:00:0{i}.1234567Z \x1b[31mline {i}\x1b[0m" for i in range(3)]
    log.write_text("\n".join(lines))
    assert fix.main(["prompt", str(log), "--round", "2"]) == 0
    out = capsys.readouterr().out
    assert "fix round 2 of 2" in out and "line 0\nline 1\nline 2" in out
    assert "\x1b" not in out and "2026-12-09T" not in out
    long = fix.tail("start\n" + "x" * (fix.LOG_TAIL + 10) + "\nTHE FAILURE")
    assert long.startswith("[...the start of the log is cut...]") and long.endswith("THE FAILURE")
    assert "start" not in long.splitlines()[1]


def test_guard_refuses_changes_to_the_ci_and_deleted_tests(repo: Path, capsys) -> None:
    assert fix.main(["guard"]) == 0  # nothing changed
    (repo / "app.py").write_text("x = 3\n")
    (repo / "new_test.py").write_text("ok\n")
    assert fix.main(["guard"]) == 0  # code and a new file are the agent's to change
    (repo / ".github" / "workflows" / "ci.yml").write_text("name: weaker\n")
    (repo / "test_app.py").unlink()
    assert fix.main(["guard"]) == 1
    out = capsys.readouterr().out
    assert ".github/workflows/ci.yml: part of the CI" in out and "test_app.py: a deleted test" in out
    assert fix.refused([("??", "tools/ci.py"), ("M", "frontend/src/a.test.tsx"), ("D", "frontend/src/a.test.tsx")]) == [
        "tools/ci.py: part of the CI, which the agent may not change", "frontend/src/a.test.tsx: a deleted test"]
    for weakened in ("tools/lib.sh", "frontend/tsconfig.json", ".gitignore", "examples/stack/run_all.py"):
        assert fix.refused([("M", weakened)]), weakened


def test_guard_sees_a_test_renamed_away_and_paths_with_spaces(repo: Path, capsys) -> None:
    (repo / "generated").mkdir()
    sh("git", "mv", "test_app.py", "kept app.py", cwd=repo)  # staged, so git reports a rename
    assert ("D", "test_app.py") in fix.changed() and ("A", "kept app.py") in fix.changed()
    assert fix.main(["guard"]) == 1 and "test_app.py: a deleted test" in capsys.readouterr().out


def test_deny_turns_the_protected_paths_into_claude_code_rules(capsys) -> None:
    assert fix.main(["deny"]) == 0
    rules = capsys.readouterr().out.splitlines()
    for rule in ("Edit(./.github/**)", "Write(./tools/ci.py*)", "Edit(./frontend/tsconfig*)", "Write(./.venv/**)",
                 "Edit(./frontend/node_modules/**)", "Write(./.git/**)"):
        assert rule in rules
    assert len(rules) == 2 * len(fix.PROTECTED + fix.INSTALLED)


def test_the_comment_says_what_was_pushed_and_carries_the_agents_summary(repo: Path, capsys) -> None:
    fix.main(["comment", "--round", "1"])
    assert capsys.readouterr().out == "**CI fix, round 1 of 2:** no change pushed.\n\nThe agent wrote no summary.\n\n"
    fix.WORK.mkdir(parents=True)
    (fix.WORK / "summary.md").write_text("A test expected the old price. Ask @someone.\n")
    fix.main(["comment", "--round", "2", "--pushed", "abcdef1234567"])
    assert capsys.readouterr().out.startswith("**CI fix, round 2 of 2:** pushed abcdef1 and started CI again.\n\n"
                                              "A test expected the old price. Ask @\u200bsomeone.")


def workflow(name: str) -> dict:
    data = yaml.safe_load((ROOT / ".github" / "workflows" / name).read_text())
    data["on"] = data.pop(True, data.get("on"))  # YAML 1.1 reads the key `on` as true
    return data


def test_ci_runs_the_same_script_as_a_person_and_keeps_what_passed() -> None:
    ci = workflow("ci.yml")
    assert set(ci["on"]) == {"pull_request", "push", "workflow_dispatch"}  # dispatch: how ci-fix starts it again
    assert ci["permissions"] == {"contents": "read"}
    steps = ci["jobs"]["ci"]["steps"]
    runs = " ".join(s.get("run", "") for s in steps)
    assert "tools/ci.py --list --coverage --since" in runs and "tools/ci.py --coverage --report --since" in runs
    cache = [s for s in steps if s.get("uses", "").startswith("actions/cache/")]
    assert [s["with"]["path"] for s in cache] == ["generated/ci-cache"] * 2 and cache[1]["if"] == "always()"


def test_root_points_the_default_branchs_copy_at_another_checkout(repo: Path, tmp_path: Path, monkeypatch, capsys) -> None:
    monkeypatch.setattr(fix, "ROOT", tmp_path / "elsewhere")  # as if this file came from another checkout
    (repo / "generated" / "ci-fix").mkdir(parents=True)
    (repo / "generated" / "ci-fix" / "summary.md").write_text("Fixed the import.")
    assert fix.main(["--root", str(repo), "comment", "--round", "1"]) == 0
    assert "Fixed the import." in capsys.readouterr().out
    (repo / ".github" / "workflows" / "ci.yml").write_text("name: weaker\n")
    assert fix.main(["--root", str(repo), "guard"]) == 1


def test_the_fixing_agent_is_opt_in_same_repository_capped_and_never_beside_a_write_token() -> None:
    wf = workflow("ci-fix.yml")
    assert wf["on"] == {"workflow_run": {"workflows": ["ci"], "types": ["completed"]}}
    assert wf["permissions"] == {}  # each job asks for its own
    jobs = wf["jobs"]
    for rule in ("vars.CI_FIX_AGENT == 'on'", "conclusion == 'failure'",
                 "head_repository.full_name == github.repository", "head_branch != github.event.repository.default_branch"):
        assert rule in jobs["check"]["if"]
    for name in ("check", "fix"):  # read-only tokens where branch or agent code runs
        assert set(jobs[name]["permissions"].values()) == {"read"}, name
    assert jobs["publish"]["permissions"]["contents"] == "write"
    for job in jobs.values():
        for step in job["steps"]:
            if step.get("uses", "").startswith("actions/checkout"):
                assert step["with"]["persist-credentials"] is False

    fix_steps = {s.get("name", s.get("uses")): s for s in jobs["fix"]["steps"]}
    agent = fix_steps["The agent fixes it"]["run"]
    assert "--permission-mode dontAsk" in agent and "--max-budget-usd" in agent
    assert "tools/ci_fix.py deny" in agent and '--disallowedTools "${deny[@]}"' in agent
    assert '"Bash(git diff)"' in agent and "Bash(git diff*)" not in agent  # no --output to write files with
    assert "git push" not in agent
    assert "git diff --cached --binary HEAD" in fix_steps["Keep the change as a patch"]["run"]

    publish = {s.get("name", s.get("uses")): s for s in jobs["publish"]["steps"]}["Check, commit and push"]["run"]
    assert 'git show "origin/$DEFAULT_BRANCH:tools/ci_fix.py"' in publish  # the checker comes from main, not the patch
    assert publish.index("git apply --index") < publish.index("fixpy guard") < publish.index("git push")
    assert "python3 -I" in publish and "core.hooksPath=/dev/null" in publish
    assert "--force" not in publish and f'--trailer "{fix.TRAILER}: $round"' in publish
    assert "gh workflow run ci.yml" in publish
