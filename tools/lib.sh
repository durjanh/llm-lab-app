# Shared by the tool scripts (sourced, not run). Run from the repo root.

# Prints the calling script's header comment, so its help is always the comment at its top, however long.
usage() {
  awk 'NR == 1 { next } /^#/ { sub(/^# ?/, ""); print; next } { exit }' "$0"
}

# Stops with the next step when the lab's Python environment is missing.
need_venv() {
  [ -x .venv/bin/python ] || {
    echo "No .venv here. Set it up first: python3 -m venv .venv && .venv/bin/pip install -r backend/requirements.txt" >&2
    exit 1
  }
}

# Stops with the next step when Docker is not running.
need_docker() {
  docker info >/dev/null 2>&1 || {
    echo "Docker is not running. Open Docker Desktop, wait until it says it is running, then run this again." >&2
    exit 1
  }
}

# Prints a setting: the process environment first, else the last NAME= line in .env, else the default (second argument).
env_value() {
  local value="${!1:-}"
  [ -n "$value" ] || value=$(sed -n "s/^$1=//p" .env 2>/dev/null | tail -1 || true)
  printf '%s' "${value:-${2:-}}"
}
