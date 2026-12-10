#!/usr/bin/env bash
# Lets GitHub Actions deploy the public site (.github/workflows/deploy-frontend.yml) whenever a push to main changes
# the frontend, with the same tools/deploy-frontend.sh you run. It signs in with OpenID Connect: GitHub vouches for
# the run, Entra trusts that, and no secret is stored.
#
#   ./tools/site-pipeline.sh            make (or bring up to date) the workflow's identity and its secrets
#   ./tools/site-pipeline.sh --delete   remove them; the workflow then skips its deploy
#
# It makes the app registration llm-lab-site-deploy, trusts tokens for this repository's main branch only (not other
# branches, not pull requests), lets it change the one Static Web App and nothing else (Contributor on that site,
# which can read the site's deployment token), and stores what the workflow reads as repository secrets: the
# repository and its run logs are public, and GitHub masks a secret's value wherever it appears. None of them is a
# credential (signing in needs GitHub's token for main), but the ids and names stay out of public logs. Safe to run
# again. Needs az login (as someone who may create app registrations and grant roles on the site) and gh auth login.
# Deploying from your machine (tools/deploy-frontend.sh with your az login) does not need any of this.
# SWA_NAME, SWA_GROUP and SWA_SUBSCRIPTION name the site, as for deploy-frontend.sh.
set -euo pipefail
cd "$(dirname "$0")/.."
. tools/lib.sh

APP_NAME="llm-lab-site-deploy"
SECRETS=(SITE_CLIENT_ID SITE_TENANT_ID SITE_SUBSCRIPTION_ID SITE_NAME SITE_GROUP)

case "${1:-}" in
  -h|--help) usage; exit 0 ;;
  --delete|"") ;;
  *) usage; exit 1 ;;
esac

az account show -o none 2>/dev/null || { echo "Sign the Azure CLI in first: az login" >&2; exit 1; }
REPO=$(gh repo view --json nameWithOwner -q .nameWithOwner 2>/dev/null || true)
[ -n "$REPO" ] || { echo "Sign the GitHub CLI in first (gh auth login), from inside this repository." >&2; exit 1; }
APP_ID=$(az ad app list --display-name "$APP_NAME" --query "[0].appId" -o tsv)

if [ "${1:-}" = "--delete" ]; then
  if [ -n "$APP_ID" ]; then
    SP=$(az ad sp show --id "$APP_ID" --query id -o tsv 2>/dev/null || true)
    if [ -n "$SP" ]; then
      ids=$(az role assignment list --assignee "$SP" --all --query "[].id" -o tsv)
      [ -z "$ids" ] || az role assignment delete --ids $ids
    fi
    az ad app delete --id "$APP_ID"
    echo "Deleted the app registration $APP_NAME ($APP_ID) and its role." >&2
  fi
  for v in "${SECRETS[@]}"; do gh secret delete "$v" --repo "$REPO" 2>/dev/null || true; done
  echo "Removed the workflow's secrets from $REPO: it now skips its deploy." >&2
  exit 0
fi

NAME="${SWA_NAME:-swa-llm-lab}"
GROUP="${SWA_GROUP:-rg-llm-lab}"
SUB="${SWA_SUBSCRIPTION:-$(az account show --query id -o tsv)}"
SITE=$(az staticwebapp show -n "$NAME" -g "$GROUP" --subscription "$SUB" --query id -o tsv 2>/dev/null || true)
[ -n "$SITE" ] || { echo "No Static Web App $NAME in $GROUP: set SWA_NAME, SWA_GROUP or SWA_SUBSCRIPTION." >&2; exit 1; }
TENANT=$(az account show --subscription "$SUB" --query tenantId -o tsv)

# 1. The workflow's identity: an app registration and its service principal.
if [ -z "$APP_ID" ]; then
  APP_ID=$(az ad app create --display-name "$APP_NAME" --sign-in-audience AzureADMyOrg --query appId -o tsv)
  echo "Made the app registration $APP_NAME ($APP_ID)." >&2
fi
az ad sp show --id "$APP_ID" -o none 2>/dev/null || az ad sp create --id "$APP_ID" -o none
SP=$(az ad sp show --id "$APP_ID" --query id -o tsv)

# 2. Trust GitHub's token for runs on main, and nothing else.
SUBJECT="repo:$REPO:ref:refs/heads/main"
if [ -z "$(az ad app federated-credential list --id "$APP_ID" --query "[?subject=='$SUBJECT'].name | [0]" -o tsv)" ]; then
  az ad app federated-credential create --id "$APP_ID" -o none --parameters "{\"name\": \"github-main\",
    \"issuer\": \"https://token.actions.githubusercontent.com\", \"subject\": \"$SUBJECT\",
    \"audiences\": [\"api://AzureADTokenExchange\"]}"
fi

# 3. Contributor on the site alone: enough to read its deployment token and deploy, nothing else in the subscription.
if [ -z "$(az role assignment list --assignee "$SP" --role Contributor --scope "$SITE" --query "[0].id" -o tsv)" ]; then
  az role assignment create --assignee-object-id "$SP" --assignee-principal-type ServicePrincipal \
    --role Contributor --scope "$SITE" -o none
fi

# 4. The workflow's settings, as repository secrets, so a public run log shows *** in their place.
gh secret set SITE_CLIENT_ID --body "$APP_ID" --repo "$REPO"
gh secret set SITE_TENANT_ID --body "$TENANT" --repo "$REPO"
gh secret set SITE_SUBSCRIPTION_ID --body "$SUB" --repo "$REPO"
gh secret set SITE_NAME --body "$NAME" --repo "$REPO"
gh secret set SITE_GROUP --body "$GROUP" --repo "$REPO"
echo "Done. A push to main that changes the frontend now deploys it; run the workflow by hand to deploy now." >&2
