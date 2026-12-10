#!/usr/bin/env bash
# Builds the frontend and deploys it to the lab's Azure Static Web App (Free plan). Only the pages go there: the
# backend is not hosted, so anything that calls a model, a database or Azure needs the lab running locally.
#
#   ./tools/deploy-frontend.sh              build frontend/dist and deploy it to production
#   ./tools/deploy-frontend.sh --no-build   deploy the frontend/dist that is already built (it keeps its version)
#
# Each build gets a version, shown in the footer: the date and which deploy of that day it is (v20261209.1, then .2).
# The count comes from the live site's version.json, so it is right whichever machine deploys, and a deploy that
# failed takes no number.
#
# It signs in with your Azure CLI login (az login) and fetches the site's deployment token for this one run; the
# token is never printed or saved. Set SWA_NAME, SWA_GROUP or SWA_SUBSCRIPTION to deploy somewhere else; without
# SWA_SUBSCRIPTION it uses the subscription az is set to. Routing (every page path serves index.html, /api/* does
# not) comes from frontend/public/staticwebapp.config.json.
#
# .github/workflows/deploy-frontend.yml runs this same script on a push to main. The repository is public and so are
# its run logs, so there (GITHUB_ACTIONS=true) it also asks GitHub to mask the token and the site's own Azure address,
# and leaves out the subscription's name. On your machine nothing changes.
set -euo pipefail
cd "$(dirname "$0")/.."
. tools/lib.sh

NAME="${SWA_NAME:-swa-llm-lab}"
GROUP="${SWA_GROUP:-rg-llm-lab}"
SUB_ARGS=()
[ -n "${SWA_SUBSCRIPTION:-}" ] && SUB_ARGS=(--subscription "$SWA_SUBSCRIPTION")

case "${1:-}" in
  -h|--help) usage; exit 0 ;;
  --no-build|"") ;;
  *) usage; exit 1 ;;
esac

# The site's address: its custom domain once Azure has validated it (the shortest, so llm-lab.app before www), else
# Azure's own.
host=$(az staticwebapp hostname list -n "$NAME" -g "$GROUP" ${SUB_ARGS[@]+"${SUB_ARGS[@]}"} \
  --query "sort_by([?status=='Ready'], &length(name))[0].name" -o tsv 2>/dev/null || true)
if [ -z "$host" ] || [ "${GITHUB_ACTIONS:-}" = "true" ]; then
  default_host=$(az staticwebapp show -n "$NAME" -g "$GROUP" ${SUB_ARGS[@]+"${SUB_ARGS[@]}"} --query defaultHostname -o tsv)
  [ "${GITHUB_ACTIONS:-}" != "true" ] || echo "::add-mask::$default_host" # public logs show *** in its place
  [ -n "$host" ] || host=$default_host
fi

if [ -z "${1:-}" ]; then
  today=$(date -u +%Y%m%d) # UTC, so two machines in different time zones agree on the day
  live=$(curl -fsS --max-time 10 "https://$host/version.json?at=$(date +%s)" 2>/dev/null \
    | sed -n 's/.*"version": *"v\([0-9]*\.[0-9]*\)".*/\1/p' || true)
  if [ "${live%%.*}" = "$today" ]; then n=$((${live#*.} + 1)); else n=1; fi
  VERSION="v$today.$n"
  echo "Building $VERSION (the live site is ${live:+v}${live:-not versioned yet})..."
  (cd frontend && VITE_LAB_VERSION="$VERSION" npm run build)
  printf '{"version": "%s"}\n' "$VERSION" > frontend/dist/version.json
fi
[ -f frontend/dist/index.html ] || { echo "No frontend/dist yet: run it without --no-build." >&2; exit 1; }

where="$NAME in $GROUP"
[ "${GITHUB_ACTIONS:-}" = "true" ] || where="$where ($(az account show ${SUB_ARGS[@]+"${SUB_ARGS[@]}"} --query name -o tsv))"
echo "Deploying frontend/dist ($(du -sh frontend/dist | cut -f1)) to $where..."
token=$(az staticwebapp secrets list -n "$NAME" -g "$GROUP" ${SUB_ARGS[@]+"${SUB_ARGS[@]}"} --query properties.apiKey -o tsv) || {
  echo "Could not read the site's deployment token. Run az login, and check the subscription (SWA_SUBSCRIPTION)." >&2
  exit 1
}
[ "${GITHUB_ACTIONS:-}" != "true" ] || echo "::add-mask::$token"
# The CLI's output, with the token's value masked: its own lines about the token (expired, invalid) still show.
if ! SWA_CLI_DEPLOYMENT_TOKEN="$token" npx --yes @azure/static-web-apps-cli@2.0.2 deploy ./frontend/dist \
  --env production --no-use-keychain 2>&1 | while IFS= read -r line; do printf '%s\n' "${line//"$token"/***}"; done; then
  echo "The deploy failed: see the lines above. Nothing changed on the site." >&2
  exit 1
fi
echo "Live: https://$host${VERSION:+ ($VERSION)}"
