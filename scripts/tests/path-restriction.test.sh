#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "$0")/../.." && pwd)"
sandbox="$(mktemp -d)"
trap 'rm -rf "$sandbox"' EXIT

fail() {
  printf 'FAIL: %s\n' "$1" >&2
  exit 1
}

bot="jnmrclmbsjse-dev-bot"
repo="$sandbox/repo"
git init -q -b master "$repo"
in_repo() { git -C "$repo" -c user.name=t -c user.email=t@example.com -c commit.gpgsign=false "$@"; }

mkdir -p "$repo/apps" "$repo/infra" "$repo/.github" "$repo/scripts/ci"
cp "$repo_root/.github/agent-access.json" "$repo/.github/"
cp "$repo_root/scripts/ci/check_path_restrictions.py" "$repo/scripts/ci/"
seq 50 > "$repo/infra/server.ts"
echo app > "$repo/apps/app.ts"
in_repo add -A
in_repo commit -qm base
base="$(in_repo rev-parse HEAD)"

# change <command>: commits what the command does in the repo, on its own branch.
change() {
  in_repo checkout -q -B change "$base"
  (cd "$repo" && eval "$1")
  in_repo add -A
  in_repo commit -qm change
  head="$(in_repo rev-parse HEAD)"
  # As in the workflow: the checker runs from the default branch.
  in_repo checkout -q "$base"
}
check() {
  (cd "$repo" && TARGET_BRANCH="${2-master}" DEFAULT_BRANCH=master \
    python3 scripts/ci/check_path_restrictions.py "$1" "$base" "$head") >/dev/null
}

change 'echo more >> apps/app.ts'
check "$bot" || fail "the bot may change the app"
if check "$bot" other; then fail "the bot may only target the default branch"; fi
if check "$bot" ""; then fail "an unknown target must not pass"; fi
check jnmrclmbsjse other || fail "the owner may stack pull requests"

change 'mkdir -p apps/api && echo {} > apps/api/package.json'
check "$bot" || fail "the bot may add a package to the app"

for path in infra/server.ts deploy/nginx.conf docker-compose.yml .github/workflows/deploy.yml \
  .github/agent-access.json package.json scripts/poll.sh scripts/ci/check_path_restrictions.py prompts/deploy.md; do
  change "mkdir -p \$(dirname $path) && echo more >> $path"
  if check "$bot"; then fail "the bot must not change $path"; fi
  check jnmrclmbsjse || fail "the owner may change $path"
done

change 'git mv infra/server.ts apps/server.ts'
if check "$bot"; then fail "the bot must not move a file out of infra/"; fi

rm "$repo/.github/agent-access.json"
if check "$bot"; then fail "a missing rule file must not pass"; fi

for name in path-restriction path-restriction-trusted; do
  workflow="$repo_root/.github/workflows/$name.yml"
  grep -qF 'ref: ${{ github.event.repository.default_branch }}' "$workflow" ||
    fail "$name must run the checker from the default branch"
  grep -qE '^    types: \[.*\bedited\b.*\]$' "$workflow" || fail "$name must run again for a new target branch"
  for setting in 'TARGET_BRANCH: ${{ github.event.pull_request.base.ref }}' \
    'DEFAULT_BRANCH: ${{ github.event.repository.default_branch }}'; do
    grep -qF "$setting" "$workflow" || fail "$name must pass $setting"
  done
  [[ "$(grep -c 'uses: actions/checkout@' "$workflow")" == 1 ]] || fail "$name must check out only the default branch"
done
grep -q '^  pull_request_target:' "$repo_root/.github/workflows/path-restriction-trusted.yml" ||
  fail "the trusted check must take its workflow from the default branch"

echo "Path restriction tests passed"
