"""The shell scripts in tools/, run for real against stand-in `docker` and `curl` commands that record what they were
asked and answer as Docker Model Runner would. Coverage cannot measure a shell script, so these are its tests."""
from __future__ import annotations

import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
TOOLS = ROOT / "tools"


@pytest.fixture
def fake_bin(tmp_path: Path) -> tuple[Path, Path]:
    """A bin folder whose `docker` logs its arguments and whose `curl` answers like the local server."""
    bin_dir, log = tmp_path / "bin", tmp_path / "calls.log"
    bin_dir.mkdir()
    (bin_dir / "docker").write_text(f'#!/bin/sh\necho "docker $*" >> "{log}"\nexit 0\n')
    reply = json.dumps({"content": [{"type": "text", "text": "Ready."}]})
    (bin_dir / "curl").write_text(f"#!/bin/sh\necho \"curl $*\" >> \"{log}\"\necho '{reply}'\n")
    for f in bin_dir.iterdir():
        f.chmod(0o755)
    return bin_dir, log


def run_script(name: str, *args: str, bin_dir: Path, env: dict[str, str] | None = None) -> subprocess.CompletedProcess:
    clean = {"PATH": f"{bin_dir}:/usr/bin:/bin", "HOME": os.environ.get("HOME", "/tmp"), **(env or {})}
    return subprocess.run(["bash", str(TOOLS / name), *args], capture_output=True, text=True, env=clean, timeout=60,
                          cwd=ROOT)


def test_every_tool_script_parses():
    for script in sorted(TOOLS.glob("*.sh")):
        assert subprocess.run(["bash", "-n", str(script)], capture_output=True).returncode == 0, script.name


def test_core_pulls_the_small_model_and_checks_it_answers(fake_bin):
    bin_dir, log = fake_bin
    r = run_script("local-model.sh", "--core", bin_dir=bin_dir, env={"LLM_LAB_CORE_MODEL": "ai/tiny-core"})
    assert r.returncode == 0, r.stderr
    assert "Model says: Ready." in r.stdout
    calls = log.read_text()
    assert "docker model pull ai/tiny-core" in calls
    assert '"model": "ai/tiny-core"' in calls  # it asked that model, not the default one


def test_the_context_comes_from_the_labs_own_setting(fake_bin):
    bin_dir, log = fake_bin
    r = run_script("local-model.sh", bin_dir=bin_dir, env={"LLM_LAB_LOCAL_MODEL": "ai/chat", "LLM_LAB_LOCAL_CONTEXT": "65536"})
    assert r.returncode == 0, r.stderr
    assert "docker model configure --context-size 65536 --keep-alive 30m ai/chat" in log.read_text()
    log.write_text("")
    r = run_script("local-model.sh", bin_dir=bin_dir, env={"LLM_LAB_LOCAL_MODEL": "ai/chat", "CONTEXT": "8192",
                                                          "LLM_LAB_LOCAL_CONTEXT": "65536"})
    assert "--context-size 8192 " in log.read_text()  # CONTEXT, given for one run, wins


def test_help_lists_the_options(fake_bin):
    bin_dir, _ = fake_bin
    r = run_script("local-model.sh", "--nope", bin_dir=bin_dir)
    assert r.returncode == 1 and "--core" in r.stdout and "--embed" in r.stdout
    for script, word in (("coverage.sh", "BASE=HEAD"), ("setup-local.sh", "--no-chat-model")):
        r = run_script(script, "--help", bin_dir=bin_dir)
        assert r.returncode == 0 and word in r.stdout, script


def test_local_model_works_on_a_fresh_clone_with_no_env_file(fake_bin, tmp_path):
    bin_dir, _ = fake_bin
    (tmp_path / "tools").mkdir()
    for name in ("local-model.sh", "lib.sh"):
        shutil.copy(TOOLS / name, tmp_path / "tools" / name)
    r = subprocess.run(["bash", str(tmp_path / "tools" / "local-model.sh"), "--nope"], capture_output=True, text=True,
                       env={"PATH": f"{bin_dir}:/usr/bin:/bin", "HOME": str(tmp_path)}, timeout=60, cwd=tmp_path)
    assert r.returncode == 1 and "--core" in r.stdout  # the help, not a silent exit on the missing .env


def test_setup_local_runs_the_core_step_and_says_when_docker_is_off(fake_bin, tmp_path):
    bin_dir, log = fake_bin
    assert "local-model.sh --core" in (TOOLS / "setup-local.sh").read_text()
    (bin_dir / "docker").write_text("#!/bin/sh\nexit 1\n")  # Docker Desktop is not running
    r = run_script("setup-local.sh", bin_dir=bin_dir)
    assert r.returncode == 1 and "Open Docker Desktop" in r.stderr


def test_coverage_help_works_before_the_environment_exists():
    """Review finding: --help was checked after need_venv, so a fresh clone got a .venv error instead of the usage."""
    script = (TOOLS / "coverage.sh").read_text()
    assert script.index("-h|--help) usage") < script.index("\nneed_venv")


def test_medical_pulls_medgemma_and_checks_it_answers(fake_bin):
    bin_dir, log = fake_bin
    r = run_script("local-model.sh", "--medical", bin_dir=bin_dir, env={"LLM_LAB_MEDICAL_MODEL": "ai/med-test"})
    assert r.returncode == 0, r.stderr
    calls = log.read_text()
    assert "docker model pull ai/med-test" in calls and '"model": "ai/med-test"' in calls
    assert "local-model.sh --medical" in (TOOLS / "setup-local.sh").read_text()
    assert "--medical" in run_script("local-model.sh", "--nope", bin_dir=bin_dir).stdout


@pytest.mark.parametrize("args, domain, live, shown", [
    ((), "llm-lab.app", "TODAY.2", "https://llm-lab.app (vTODAY.3)"),  # the third deploy today
    ((), "llm-lab.app", "20200101.4", "https://llm-lab.app (vTODAY.1)"),  # the first today
    (("--no-build",), "", "", "https://green-island.example.net"),  # an existing build keeps its version
])
def test_deploy_frontend_versions_the_build_and_names_the_live_address(tmp_path, args, domain, live, shown):
    """The version counts today's deploys from the live site's version.json; the deploy token goes to the CLI in its
    environment, never as an argument or in the output; the address shown is the custom domain once Azure has
    validated one, otherwise Azure's own."""
    import time

    today = time.strftime("%Y%m%d", time.gmtime())
    live, shown = live.replace("TODAY", today), shown.replace("TODAY", today)
    for name in ("deploy-frontend.sh", "lib.sh"):
        (tmp_path / "tools").mkdir(exist_ok=True)
        shutil.copy(TOOLS / name, tmp_path / "tools" / name)
    (tmp_path / "frontend" / "dist").mkdir(parents=True)
    (tmp_path / "frontend" / "dist" / "index.html").write_text("<!doctype html>")
    bin_dir, log = tmp_path / "bin", tmp_path / "calls.log"
    bin_dir.mkdir()
    (bin_dir / "az").write_text(f"""#!/bin/sh
echo "az $*" >> "{log}"
case "$*" in
  *"secrets list"*) echo secret-token ;;
  *"account show"*) echo "Lab subscription" ;;
  *"hostname list"*) echo "{domain}" ;;
  *"staticwebapp show"*) echo green-island.example.net ;;
esac
""")
    reply = f'{{"version": "v{live}"}}' if live else ""
    (bin_dir / "curl").write_text(f"#!/bin/sh\necho \"curl $*\" >> \"{log}\"\n[ -n '{reply}' ] && echo '{reply}' || exit 22\n")
    (bin_dir / "npm").write_text(f'#!/bin/sh\necho "npm $* VITE_LAB_VERSION=$VITE_LAB_VERSION" >> "{log}"\n'
                                 'mkdir -p dist && echo "<!doctype html>" > dist/index.html\n')
    (bin_dir / "npx").write_text(f'#!/bin/sh\necho "npx $* token=$SWA_CLI_DEPLOYMENT_TOKEN" >> "{log}"\n'
                                 'echo "Using token $SWA_CLI_DEPLOYMENT_TOKEN"\necho "Deployed"\n')
    for f in bin_dir.iterdir():
        f.chmod(0o755)
    r = subprocess.run(["bash", str(tmp_path / "tools" / "deploy-frontend.sh"), *args], capture_output=True,
                       text=True, env={"PATH": f"{bin_dir}:/usr/bin:/bin", "HOME": str(tmp_path)}, timeout=60)
    assert r.returncode == 0, r.stderr
    assert r.stdout.strip().endswith(f"Live: {shown}") and "secret-token" not in r.stdout
    assert "Using token ***" in r.stdout  # the CLI's line about the token shows, its value does not
    calls = log.read_text()
    assert "deploy ./frontend/dist --env production" in calls and "token=secret-token" in calls
    assert "secret-token" not in calls.split("token=")[0]  # never on a command line
    version = tmp_path / "frontend" / "dist" / "version.json"
    if args:
        assert "npm" not in calls and "curl" not in calls and not version.exists()
    else:
        built = shown.split("(")[1].rstrip(")")
        assert f"npm run build VITE_LAB_VERSION={built}" in calls
        assert version.read_text() == f'{{"version": "{built}"}}\n'


def test_deploy_frontend_says_when_the_deploy_fails(tmp_path):
    for name in ("deploy-frontend.sh", "lib.sh"):
        (tmp_path / "tools").mkdir(exist_ok=True)
        shutil.copy(TOOLS / name, tmp_path / "tools" / name)
    (tmp_path / "frontend" / "dist").mkdir(parents=True)
    (tmp_path / "frontend" / "dist" / "index.html").write_text("<!doctype html>")
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    (bin_dir / "az").write_text('#!/bin/sh\ncase "$*" in *"secrets list"*) echo tok-123 ;; *show*) echo site.example ;; esac\n')
    (bin_dir / "npx").write_text('#!/bin/sh\necho "The deployment token tok-123 has expired"\nexit 1\n')
    for f in bin_dir.iterdir():
        f.chmod(0o755)
    r = subprocess.run(["bash", str(tmp_path / "tools" / "deploy-frontend.sh"), "--no-build"], capture_output=True,
                       text=True, env={"PATH": f"{bin_dir}:/usr/bin:/bin", "HOME": str(tmp_path)}, timeout=60)
    assert r.returncode == 1 and "The deploy failed" in r.stderr
    assert "The deployment token *** has expired" in r.stdout and "tok-123" not in r.stdout + r.stderr
