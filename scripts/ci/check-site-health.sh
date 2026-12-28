#!/usr/bin/env bash
# Exits non-zero when the live site does not answer, its database is down, or
# the server asks for the owner. See .github/workflows/uptime-check.yml.
set -euo pipefail

: "${SITE_URL:?Set the SITE_URL repository variable (siteUrl output)}"
readonly ATTEMPTS="${ATTEMPTS:-5}"
readonly WAIT_SECONDS="${WAIT_SECONDS:-30}"

# A release restarts the API, so one failed answer is not an outage.
for ((attempt = 1; attempt <= ATTEMPTS; attempt++)); do
  if answer="$(curl --fail --silent --show-error --max-time 15 "${SITE_URL}/api/health")" &&
    jq -e '.status == "ok"' >/dev/null 2>&1 <<<"$answer"; then
    if jq -e '.attention == true' >/dev/null <<<"$answer"; then
      echo "ERROR: The site works, but the owner should look at the server. See infra/DEPLOYMENT.md §7." >&2
      exit 1
    fi
    echo "site=healthy"
    exit 0
  fi
  echo "attempt=${attempt} site=not-healthy" >&2
  ((attempt == ATTEMPTS)) || sleep "$WAIT_SECONDS"
done

echo "ERROR: The site did not answer as healthy after ${ATTEMPTS} attempts." >&2
exit 1
