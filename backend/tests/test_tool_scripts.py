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


def deploy_scaffold(tmp_path: Path, scripts: dict[str, str], args: tuple[str, ...] = ()) -> subprocess.CompletedProcess:
    """Copies deploy-frontend.sh into tmp_path with a built dist, writes the stand-in commands (name -> script body)
    into a bin folder and runs the script there with only that bin on the PATH."""
    (tmp_path / "tools").mkdir(exist_ok=True)
    for name in ("deploy-frontend.sh", "lib.sh"):
        shutil.copy(TOOLS / name, tmp_path / "tools" / name)
    (tmp_path / "frontend" / "dist").mkdir(parents=True)
    (tmp_path / "frontend" / "dist" / "index.html").write_text("<!doctype html>")
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    for name, body in scripts.items():
        (bin_dir / name).write_text(body)
        (bin_dir / name).chmod(0o755)
    return subprocess.run(["bash", str(tmp_path / "tools" / "deploy-frontend.sh"), *args], capture_output=True,
                          text=True, env={"PATH": f"{bin_dir}:/usr/bin:/bin", "HOME": str(tmp_path)}, timeout=60)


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
    bin_dir, log = tmp_path / "bin", tmp_path / "calls.log"
    reply = f'{{"version": "v{live}"}}' if live else ""
    r = deploy_scaffold(tmp_path, {
        "az": f"""#!/bin/sh
echo "az $*" >> "{log}"
case "$*" in
  *"secrets list"*) echo secret-token ;;
  *"account show"*) echo "Lab subscription" ;;
  *"hostname list"*) echo "{domain}" ;;
  *"staticwebapp show"*) echo green-island.example.net ;;
esac
""",
        "curl": f"#!/bin/sh\necho \"curl $*\" >> \"{log}\"\n[ -n '{reply}' ] && echo '{reply}' || exit 22\n",
        "npm": f'#!/bin/sh\necho "npm $* VITE_LAB_VERSION=$VITE_LAB_VERSION" >> "{log}"\n'
               'mkdir -p dist && echo "<!doctype html>" > dist/index.html\n',
        "npx": f'#!/bin/sh\necho "npx $* token=$SWA_CLI_DEPLOYMENT_TOKEN" >> "{log}"\n'
               'echo "Using token $SWA_CLI_DEPLOYMENT_TOKEN"\necho "Deployed"\n',
    }, args)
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
    r = deploy_scaffold(tmp_path, {
        "az": '#!/bin/sh\ncase "$*" in *"secrets list"*) echo tok-123 ;; *show*) echo site.example ;; esac\n',
        "npx": '#!/bin/sh\necho "The deployment token tok-123 has expired"\nexit 1\n',
    }, ("--no-build",))
    assert r.returncode == 1 and "The deploy failed" in r.stderr
    assert "The deployment token *** has expired" in r.stdout and "tok-123" not in r.stdout + r.stderr


def lib_value(tmp_path: Path, name: str, default: str = "", env: dict[str, str] | None = None) -> str:
    """Runs lib.sh's env_value in tmp_path, whose .env the test writes first."""
    (tmp_path / "tools").mkdir(exist_ok=True)
    shutil.copy(TOOLS / "lib.sh", tmp_path / "tools" / "lib.sh")
    r = subprocess.run(["bash", "-c", f'. tools/lib.sh; env_value {name} {default}'], capture_output=True, text=True,
                       env={"PATH": "/usr/bin:/bin", **(env or {})}, timeout=60, cwd=tmp_path)
    assert r.returncode == 0, r.stderr
    return r.stdout


def test_env_value_prefers_the_process_then_the_last_env_line_then_the_default(tmp_path):
    assert lib_value(tmp_path, "SOME_SETTING", "fallback") == "fallback"  # no .env at all
    (tmp_path / ".env").write_text("SOME_SETTING=first\nOTHER=x\nSOME_SETTING=last\n")
    assert lib_value(tmp_path, "SOME_SETTING", "fallback") == "last"
    assert lib_value(tmp_path, "SOME_SETTING", "fallback", {"SOME_SETTING": "process"}) == "process"
    assert lib_value(tmp_path, "MISSING", "fallback") == "fallback"
    assert lib_value(tmp_path, "MISSING") == ""


def test_the_scripts_say_when_docker_is_off(fake_bin):
    bin_dir, _ = fake_bin
    (bin_dir / "docker").write_text("#!/bin/sh\nexit 1\n")  # Docker Desktop is not running
    for script, args in (("vector-db.sh", ()), ("sandbox.sh", ()), ("sandbox.sh", ("--stop",)),
                         ("local-model.sh", ("--core",)), ("local-model.sh", ("--stop",))):
        r = run_script(script, *args, bin_dir=bin_dir)
        assert r.returncode == 1 and "Open Docker Desktop" in r.stderr, (script, args)


def test_help_prints_the_whole_header_of_the_docker_scripts(fake_bin):
    bin_dir, _ = fake_bin
    for script, first, last in (("vector-db.sh", "Runs PostgreSQL", "holds only what you put"),
                                ("sandbox.sh", "Runs the sandbox image", "needs no rebuild"),
                                ("local-model.sh", "Runs an open model", "same namespace")):
        r = run_script(script, "--help", bin_dir=bin_dir)
        assert r.returncode == 0 and first in r.stdout and last in r.stdout, script
        r = run_script(script, "--nope", bin_dir=bin_dir)
        assert r.returncode == 1 and last in r.stdout, script


# ---------- the site's deploy workflow and its identity ----------

SITE_AZ = """#!/bin/sh
# A stand-in Azure CLI that keeps what it made as files in $STATE, so a second run finds it.
echo "az $*" >> "$STATE/calls.log"
case "$*" in
  "account show -o none") [ -f "$STATE/signed-out" ] && exit 1; exit 0 ;;
  *"account show --query id"*) echo sub-1 ;;
  *"account show"*"tenantId"*) echo tenant-1 ;;
  *"staticwebapp show"*) [ -f "$STATE/no-site" ] || echo /subscriptions/sub-1/resourceGroups/rg/providers/Microsoft.Web/staticSites/site ;;
  *"ad app list"*) cat "$STATE/app" 2>/dev/null || true ;;
  *"ad app create"*) echo app-1 > "$STATE/app"; echo app-1 ;;
  *"ad app delete"*) rm -f "$STATE/app" ;;
  *"ad sp show"*"--query id"*) [ -f "$STATE/sp" ] && echo sp-1 || exit 1 ;;
  *"ad sp show"*) [ -f "$STATE/sp" ] || exit 1 ;;
  *"ad sp create"*) touch "$STATE/sp" ;;
  *"federated-credential list"*) cat "$STATE/fic" 2>/dev/null || true ;;
  *"federated-credential create"*) echo github-main > "$STATE/fic" ;;
  *"role assignment list"*) cat "$STATE/role" 2>/dev/null || true ;;
  *"role assignment create"*) echo role-1 > "$STATE/role" ;;
  *"role assignment delete"*) rm -f "$STATE/role" ;;
esac
"""
SITE_GH = """#!/bin/sh
echo "gh $*" >> "$STATE/calls.log"
case "$*" in
  "repo view"*) echo owner/llm-lab ;;
esac
"""


def site_pipeline(tmp_path: Path, *args: str) -> tuple[subprocess.CompletedProcess, list[str]]:
    """Runs tools/site-pipeline.sh against the stand-ins; returns the result and the calls of this run only."""
    state, bin_dir = tmp_path / "state", tmp_path / "bin"
    state.mkdir(exist_ok=True)
    bin_dir.mkdir(exist_ok=True)
    for name, body in (("az", SITE_AZ), ("gh", SITE_GH)):
        (bin_dir / name).write_text(body)
        (bin_dir / name).chmod(0o755)
    (state / "calls.log").write_text("")
    r = subprocess.run(["bash", str(TOOLS / "site-pipeline.sh"), *args], capture_output=True, text=True, timeout=60,
                       env={"PATH": f"{bin_dir}:/usr/bin:/bin", "HOME": str(tmp_path), "STATE": str(state)})
    return r, (state / "calls.log").read_text().splitlines()


def test_site_pipeline_makes_an_identity_for_main_only_with_a_role_on_the_site_alone(tmp_path):
    """The first run makes the app registration, trusts main's token and nothing else, grants Contributor on the one
    site and stores the workflow's settings as secrets; a second run makes nothing new and stores the same again."""
    r, calls = site_pipeline(tmp_path)
    assert r.returncode == 0, r.stderr
    made = [c for c in calls if " create" in c]
    assert len(made) == 4  # the app, its service principal, the federated credential, the role
    log = "\n".join(calls)  # the credential's JSON spans lines
    assert log.count("federated-credential create") == 1
    assert '"subject": "repo:owner/llm-lab:ref:refs/heads/main"' in log
    role = next(c for c in calls if "role assignment create" in c)
    assert "--role Contributor --scope /subscriptions/sub-1/resourceGroups/rg/providers/Microsoft.Web/staticSites/site" in role
    stored = {c.split()[3]: c.split()[5] for c in calls if c.startswith("gh secret set")}
    assert not [c for c in calls if c.startswith("gh variable")]  # public logs would show a variable
    assert stored == {"SITE_CLIENT_ID": "app-1", "SITE_TENANT_ID": "tenant-1", "SITE_SUBSCRIPTION_ID": "sub-1",
                         "SITE_NAME": "swa-llm-lab", "SITE_GROUP": "rg-llm-lab"}

    again, calls = site_pipeline(tmp_path)
    assert again.returncode == 0, again.stderr
    assert not [c for c in calls if " create" in c]
    assert len([c for c in calls if c.startswith("gh secret set")]) == 5


def test_site_pipeline_delete_removes_the_identity_its_role_and_the_secrets(tmp_path):
    site_pipeline(tmp_path)
    r, calls = site_pipeline(tmp_path, "--delete")
    assert r.returncode == 0, r.stderr
    assert any("role assignment delete --ids role-1" in c for c in calls)
    assert any("ad app delete --id app-1" in c for c in calls)
    assert {c.split()[3] for c in calls if c.startswith("gh secret delete")} == {
        "SITE_CLIENT_ID", "SITE_TENANT_ID", "SITE_SUBSCRIPTION_ID", "SITE_NAME", "SITE_GROUP"}
    assert "skips its deploy" in r.stderr
    nothing, _ = site_pipeline(tmp_path, "--delete")  # nothing left to delete: still fine
    assert nothing.returncode == 0, nothing.stderr


def test_site_pipeline_says_what_is_missing(tmp_path):
    (tmp_path / "state").mkdir()
    (tmp_path / "state" / "signed-out").touch()
    r, _ = site_pipeline(tmp_path)
    assert r.returncode == 1 and "az login" in r.stderr
    (tmp_path / "state" / "signed-out").unlink()
    (tmp_path / "state" / "no-site").touch()
    r, calls = site_pipeline(tmp_path)
    assert r.returncode == 1 and "No Static Web App swa-llm-lab in rg-llm-lab" in r.stderr
    assert not [c for c in calls if " create" in c]
    help_ = subprocess.run(["bash", str(TOOLS / "site-pipeline.sh"), "--help"], capture_output=True, text=True)
    assert help_.returncode == 0 and "--delete" in help_.stdout and "OpenID Connect" in help_.stdout
    assert subprocess.run(["bash", str(TOOLS / "site-pipeline.sh"), "--nope"], capture_output=True).returncode == 1


def test_the_deploy_workflow_runs_the_same_script_on_main_with_the_identity_the_setup_makes():
    """No second copy of the deploy: the workflow runs deploy-frontend.sh after the frontend's tests, signs in with
    OpenID Connect, only on main, skips until site-pipeline.sh has stored its settings, and reads them as secrets
    (the repository's run logs are public), exactly the ones that script stores."""
    import re

    import yaml

    text = (ROOT / ".github" / "workflows" / "deploy-frontend.yml").read_text()
    wf = yaml.safe_load(text)
    on = wf.pop(True, wf.get("on"))  # YAML 1.1 reads the key `on` as true
    assert on["push"]["branches"] == ["main"] and "frontend/**" in on["push"]["paths"]
    assert "tools/deploy-frontend.sh" in on["push"]["paths"]
    # The agent frameworks page builds in the scripts, their notes and requirements, and the hosted results.
    built_in = {"examples/sdks/*/*.py", "examples/sdks/*/NOTES.md", "examples/sdks/*/requirements.txt",
                "examples/sdks/RESULTS.json"}
    assert built_in <= set(on["push"]["paths"])
    assert not any(p.startswith("examples/sdks/**") for p in on["push"]["paths"])
    assert wf["permissions"] == {"contents": "read", "id-token": "write"}
    job = wf["jobs"]["deploy"]
    assert "github.ref == 'refs/heads/main'" in job["if"]
    steps = job["steps"]
    assert steps[0]["id"] == "ready" and all(s.get("if") == "steps.ready.outputs.ok == 'true'" for s in steps[1:])
    runs = [s.get("run", "") for s in steps]
    assert runs.index("npm test") < runs.index("./tools/deploy-frontend.sh")
    assert "vars." not in text  # a variable's value would show in the public log
    script = (TOOLS / "site-pipeline.sh").read_text()
    used = set(re.findall(r"secrets\.(SITE_[A-Z_]+)", text))
    assert used == set(re.search(r"SECRETS=\(([^)]*)\)", script).group(1).split())


DEPLOY_AZ = """#!/bin/sh
echo "az $*" >> "{log}"
case "$*" in
  *"secrets list"*) echo secret-token ;;
  *"account show"*) echo "Personal subscription" ;;
  *"hostname list"*) echo llm-lab.app ;;
  *"staticwebapp show"*) echo purple-meadow-0a1b2c3d4.5.azurestaticapps.net ;;
esac
"""
DEPLOY_NPX = """#!/bin/sh
echo "deploying with $SWA_CLI_DEPLOYMENT_TOKEN"
"""


@pytest.mark.parametrize("ci", [False, True])
def test_deploy_frontend_masks_what_a_public_log_must_not_show_only_on_github(tmp_path, ci):
    """From your machine nothing changes: the subscription's name is shown and no mask lines are printed. On GitHub's
    runner, whose logs are public here, the token and the site's Azure address are masked and the name left out."""
    log = tmp_path / "calls.log"
    scripts = {"az": DEPLOY_AZ.format(log=log), "npx": DEPLOY_NPX, "curl": "#!/bin/sh\nexit 7\n"}
    (tmp_path / "tools").mkdir()
    for name in ("deploy-frontend.sh", "lib.sh"):
        shutil.copy(TOOLS / name, tmp_path / "tools" / name)
    (tmp_path / "frontend" / "dist").mkdir(parents=True)
    (tmp_path / "frontend" / "dist" / "index.html").write_text("<!doctype html>")
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    for name, body in scripts.items():
        (bin_dir / name).write_text(body)
        (bin_dir / name).chmod(0o755)
    env = {"PATH": f"{bin_dir}:/usr/bin:/bin", "HOME": str(tmp_path)}
    if ci:
        env["GITHUB_ACTIONS"] = "true"
    r = subprocess.run(["bash", str(tmp_path / "tools" / "deploy-frontend.sh"), "--no-build"], capture_output=True,
                       text=True, env=env, timeout=60)
    assert r.returncode == 0, r.stderr
    out = r.stdout + r.stderr
    assert "secret-token" not in out.replace("::add-mask::secret-token", "")
    assert "Live: https://llm-lab.app" in out
    calls = log.read_text()
    if ci:
        assert "::add-mask::secret-token" in out
        assert "::add-mask::purple-meadow-0a1b2c3d4.5.azurestaticapps.net" in out
        assert "Personal subscription" not in out and "account show" not in calls
    else:
        assert "::add-mask::" not in out
        assert "to swa-llm-lab in rg-llm-lab (Personal subscription)" in out
        assert "staticwebapp show" not in calls  # the custom domain is ready, so Azure's own address is not asked
