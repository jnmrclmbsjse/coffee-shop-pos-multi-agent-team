#!/usr/bin/env bash
# Decides which version a deploy releases, and stops unless that exact version
# is on this branch and passed CI. An empty version means the newest commit.
# See infra/DEPLOYMENT.md §7. Prints for GITHUB_OUTPUT:
#   sha        the version to release
#   files_sha  the commit whose deploy scripts and server settings to use
set -euo pipefail

readonly VERSION="${1:-${GITHUB_SHA:?}}"
readonly ATTEMPTS="${ATTEMPTS:-40}"
readonly WAIT_SECONDS="${WAIT_SECONDS:-30}"
readonly RETRY_SECONDS="${RETRY_SECONDS:-5}"
readonly RELEASE_SCRIPT="scripts/ci/run-remote-deploy.sh"

if [[ ! "$VERSION" =~ ^[0-9a-f]{40}$ ]]; then
  echo "ERROR: The version must be a full commit SHA (40 characters)." >&2
  exit 1
fi

if ! git merge-base --is-ancestor "$VERSION" "$GITHUB_SHA" 2>/dev/null; then
  echo "ERROR: ${VERSION} is not a commit on ${GITHUB_REF_NAME:?}." >&2
  exit 1
fi

# ci_runs <query> <jq filter>: asks GitHub up to three times.
ci_runs() {
  local try answer
  for try in 1 2 3; do
    # A failed call can print an error text, which must not mix with the next answer.
    if answer="$(gh api "repos/${GITHUB_REPOSITORY:?}/actions/workflows/ci.yml/runs?$1&event=push&branch=${GITHUB_REF_NAME:?}" --jq "$2")"; then
      printf '%s\n' "$answer"
      return 0
    fi
    ((try == 3)) || sleep "$RETRY_SECONDS"
  done
  echo "ERROR: GitHub did not list the CI runs. Try again in a few minutes." >&2
  return 1
}

has_release_script() { git cat-file -e "$1:${RELEASE_SCRIPT}" 2>/dev/null; }

# The newest commit that passed CI, because an earlier version is often released
# when the newest one is broken. Files that did not pass CI are never used.
files_commit() {
  local passed commit

  if [[ "$VERSION" == "$GITHUB_SHA" ]]; then
    echo "$VERSION"
    return
  fi

  passed="$(ci_runs "status=success&per_page=100" '.workflow_runs[].head_sha')" || return 1

  while IFS= read -r commit; do
    if grep -qxF "$commit" <<<"$passed" && has_release_script "$commit"; then
      echo "$commit"
      return
    fi
  done < <(git rev-list --first-parent --max-count=1000 "$GITHUB_SHA")

  # The chosen version passed CI too.
  if has_release_script "$VERSION"; then
    echo "$VERSION"
    return
  fi

  echo "ERROR: No commit with the deploy scripts passed CI. Repeat or repair the CI run of the newest commit first." >&2
  return 1
}

# The newest run counts, so a failed run can be repeated.
for ((attempt = 1; attempt <= ATTEMPTS; attempt++)); do
  result="$(
    ci_runs "head_sha=${VERSION}" \
      '.workflow_runs | max_by(.run_number) | if . == null then "missing" elif .status != "completed" then "running" else .conclusion end'
  )"

  case "$result" in
    success)
      echo "ci=passed version=${VERSION}" >&2
      files="$(files_commit)"
      echo "sha=${VERSION}"
      echo "files_sha=${files}"
      exit 0
      ;;
    running | missing)
      # GitHub can take a moment to list the run of a fresh merge.
      if [[ "$result" == "missing" ]] && ((attempt >= 3)); then
        echo "ERROR: CI never ran for ${VERSION}. Choose a commit that was the newest after a merge." >&2
        exit 1
      fi
      echo "attempt=${attempt} ci=${result}" >&2
      ((attempt == ATTEMPTS)) || sleep "$WAIT_SECONDS"
      ;;
    *)
      echo "ERROR: CI ended with '${result}' for ${VERSION}." >&2
      exit 1
      ;;
  esac
done

echo "ERROR: CI is still running for ${VERSION}. Deploy again when it has finished." >&2
exit 1
