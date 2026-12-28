#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "$0")/../.." && pwd)"
sandbox="$(mktemp -d)"
trap 'rm -rf "$sandbox"' EXIT
mkdir -p "$sandbox/bin"

fail() {
  printf 'FAIL: %s\n' "$1" >&2
  [[ ! -s "$sandbox/out" ]] || sed 's/^/  out: /' "$sandbox/out" >&2
  exit 1
}
export PATH="$sandbox/bin:$PATH" CALLS="$sandbox/calls" ANSWERS="$sandbox/answers"
: > "$CALLS"

# --- which version a deploy releases -------------------------------------------------

# Answers one line of $ANSWERS per call, after the script's own filter ran.
cat > "$sandbox/bin/gh" <<'STUB'
#!/usr/bin/env bash
echo "gh $*" >> "$CALLS"
answer="$(sed -n "$(wc -l < "$CALLS" | tr -d ' ')p" "$ANSWERS")"
[[ "$answer" != "down" ]] || { echo '{"message":"Server Error"}'; exit 1; }
printf '%s' "$answer" | jq -r "${@: -1}"
STUB
chmod +x "$sandbox/bin/gh"

git init -q -b master "$sandbox/repo"
commit() {
  git -C "$sandbox/repo" -c user.name=t -c user.email=t@example.com -c commit.gpgsign=false \
    commit -q --allow-empty -m "$1"
  git -C "$sandbox/repo" rev-parse HEAD
}
before_scripts="$(commit "before the deploy scripts")"
mkdir -p "$sandbox/repo/scripts/ci"
echo x > "$sandbox/repo/scripts/ci/run-remote-deploy.sh"
git -C "$sandbox/repo" add -A
old="$(commit old)"
middle="$(commit middle)"
new="$(commit new)"
git -C "$sandbox/repo" checkout -q -b other "$old"
elsewhere="$(commit elsewhere)"
git -C "$sandbox/repo" checkout -q master

run() { printf '{"workflow_runs":[%s]}' "$1"; }
passed="$(run '{"run_number":1,"status":"completed","conclusion":"success"}')"
failed="$(run '{"run_number":1,"status":"completed","conclusion":"failure"}')"
running="$(run '{"run_number":1,"status":"in_progress","conclusion":null}')"
repeated="$(run '{"run_number":2,"status":"completed","conclusion":"success"},{"run_number":1,"status":"completed","conclusion":"failure"}')"
none="$(run '')"

resolve() {
  local version="$1"
  shift
  : > "$CALLS"
  printf '%s\n' "$@" > "$ANSWERS"
  (cd "$sandbox/repo" && GITHUB_SHA="$new" GITHUB_REF_NAME=master GITHUB_REPOSITORY=o/r \
    ATTEMPTS=4 WAIT_SECONDS=0 RETRY_SECONDS=0 bash "$repo_root/scripts/ci/resolve-release.sh" "$version") \
    >"$sandbox/sha" 2>"$sandbox/out"
}

resolve "" "$passed" || fail "the newest version must be released when CI passed"
[[ "$(cat "$sandbox/sha")" == "sha=$new"$'\n'"files_sha=$new" ]] || fail "an empty version must mean the newest commit"
grep -q "head_sha=$new&event=push&branch=master" "$CALLS" || fail "CI must be checked for the exact version"
# released <version> <commit of the deploy scripts>
released() { [[ "$(cat "$sandbox/sha")" == "sha=$1"$'\n'"files_sha=$2" ]]; }
green() {
  local commit runs=""
  for commit in "$@"; do runs+="${runs:+,}{\"head_sha\":\"$commit\"}"; done
  run "$runs"
}
resolve "$old" "$passed" "$(green "$new" "$middle" "$old")" || fail "an earlier version must be possible"
released "$old" "$new" || fail "an earlier version must use the newest deploy scripts that passed CI"
resolve "$old" "$passed" "$(green "$old" "$elsewhere" "$middle")" || fail "a broken newest commit must not stop going back"
released "$old" "$middle" || fail "deploy scripts that failed CI must not be used to go back"
resolve "$old" "$passed" "$(green)" || fail "a version with its own deploy scripts must be possible"
released "$old" "$old" || fail "without another tested commit the chosen version must bring its own scripts"
if resolve "$before_scripts" "$passed" "$(green "$before_scripts")"; then
  fail "deploy scripts that did not pass CI must never be used"
fi
[[ ! -s "$sandbox/sha" ]] || fail "a release that stops must not name a version"
resolve "$old" down "$passed" down down "$(green "$middle")" || fail "a failed question to GitHub must be repeated"
released "$old" "$middle" || fail "a repeated question must give the same answer"
if resolve "$old" "$passed" down down down; then fail "no answer from GitHub must stop the release"; fi
[[ ! -s "$sandbox/sha" ]] || fail "a release that stops must not name a version"
if resolve "$old" "$passed" 'not json' 'not json' 'not json'; then fail "an unreadable answer must stop the release"; fi
resolve "" "$running" "$passed" || fail "a deploy must wait for CI"
resolve "" "$repeated" || fail "a repeated CI run that passed must count"
if resolve "" "$failed"; then fail "a version that failed CI must not be released"; fi
if resolve "" "$running" "$running" "$running" "$running"; then fail "a deploy must not start before CI ends"; fi
if resolve "" "$none" "$none" "$none"; then fail "a version without CI must not be released"; fi
if resolve "$elsewhere" "$passed"; then fail "a version outside master must not be released"; fi
if resolve "${old:0:12}" "$passed"; then fail "a short version must be refused"; fi
if resolve 'master; echo' "$passed"; then fail "a version that is not a commit must be refused"; fi

# --- the server's answer -----------------------------------------------------------------

cat > "$sandbox/bin/aws" <<'STUB'
#!/usr/bin/env bash
case "$*" in
  *send-command*)
    [[ "$*" == *"--timeout-seconds 120 "* ]] || exit 98
    while [[ "$1" != "--parameters" ]]; do shift; done
    printf '%s' "$2" > "$PARAMETERS"
    echo command-1
    ;;
  *"--query Status "*) echo "$SSM_STATUS" ;;
  *"--query StandardOutputContent "*) printf '%b\n' "$SSM_OUTPUT" ;;
  *) exit 99 ;;
esac
STUB
chmod +x "$sandbox/bin/aws"

server() {
  : > "$sandbox/github-output"
  SSM_STATUS="$1" SSM_OUTPUT="$2" PARAMETERS="$sandbox/parameters" ATTEMPTS=2 WAIT_SECONDS=0 \
    API_IMAGE="registry/api:$new" SPA_BUCKET="spa bucket" BACKUPS_BUCKET=backups EC2_INSTANCE_ID=i-1 \
    GITHUB_OUTPUT="$sandbox/github-output" \
    bash "$repo_root/scripts/ci/run-remote-deploy.sh" >"$sandbox/out" 2>&1
}

server Success 'deploy_step=verify\nremote_deployment=passed\ncustomer 0917 secret' ||
  fail "a good server deploy must pass"
grep -qx 'deploy_step=verify' "$sandbox/out" || fail "progress must be shown"
if grep -q '0917' "$sandbox/out"; then fail "other server output must stay out of the public log"; fi
jq -e --arg image "registry/api:$new" '.commands | last ==
  ("/opt/coffee-shop-pos/deploy/remote-deploy.sh \u0027spa bucket\u0027 \u0027" + $image + "\u0027 \u0027backups\u0027")' \
  "$sandbox/parameters" >/dev/null || fail "the server must get the buckets and the image"
if server Failed 'deploy_failed_step=migrate'; then fail "a failed server deploy must fail"; fi
grep -qx 'deploy_failed_step=migrate' "$sandbox/out" || fail "the failed step must be shown"
if server Success 'deploy_step=migrate'; then fail "a deploy that did not report success must fail"; fi
if server InProgress ''; then fail "a deploy that never ends must fail"; fi
grep -q 'remote_deployment=passed or deploy_failed_step=' "$sandbox/out" || fail "the log must say how to see that the server is done"
if server Failed "running_version=$old\ndeploy_failed_step=start-api"; then fail "an old version that runs again is a failed deploy"; fi
grep -q "Version $old is running again" "$sandbox/out" || fail "the log must say which version runs"
if grep -q 'down now' "$sandbox/out"; then fail "a shop that works must not be called down"; fi
if server Failed 'running_version=none\ndeploy_failed_step=start-api'; then fail "a shop that is down is a failed deploy"; fi
grep -q 'The shop is down now.*DEPLOYMENT.md §7' "$sandbox/out" || fail "the log must say that the shop is down, and what to do"
if server TimedOut ''; then fail "a command that never reached the server must fail"; fi
server Success 'deploy_warning=read-server-log\norigin_check=report\nremote_deployment=passed' || fail "a warning is not a failure"
grep -qx 'needs_attention=true' "$sandbox/github-output" || fail "the workflow must hear about the warning"
if grep -q 'origin' "$sandbox/out"; then fail "the state of the origin check must stay on the server"; fi

# --- the workflow file --------------------------------------------------------------------

deploy="$repo_root/.github/workflows/deploy.yml"
job() { awk -v name="  $1:" '$0 == name { on = 1; print; next } on && /^  [a-z]/ { exit } on' "$deploy"; }

# ci.yml has no access to AWS and is maintained separately.
unpinned="$(grep -HnE '^ *(- )?uses:' "$repo_root"/.github/workflows/*.yml | grep -v '/ci\.yml:' |
  grep -vE '@[0-9a-f]{40} # v[0-9]' || true)"
[[ -z "$unpinned" ]] || fail "actions must be pinned to a commit: $unpinned"

# The first job stops when a setting that a later job uses is missing.
first="$(job check-settings)"
settings="$(grep -oE '(vars|secrets)\.[A-Z0-9_]+' "$deploy" | sed 's/.*\.//' | sort -u)"
sed -n '/run: |/,$p' <<<"$first" | sed -e 1d -e 's/^          //' > "$sandbox/check-settings.sh"
grep -q 'missing' "$sandbox/check-settings.sh" || fail "the workflow needs a check-settings job"
check_settings() { (for name in $settings; do export "$name=x"; done; export "$@"; bash "$sandbox/check-settings.sh") >"$sandbox/out" 2>&1; }
check_settings NONE= || fail "a deploy with every setting must go on"
for name in $settings; do
  grep -q "^          $name: " <<<"$first" || fail "the first job must read $name"
  if check_settings "$name="; then fail "a deploy without $name must stop in the first job"; fi
  grep -q " $name" "$sandbox/out" || fail "the first job must name $name"
done
[[ "$(awk '/^jobs:/ { on = 1; next } on && /^  [a-z-]+:$/' "$deploy" | head -1)" == "  check-settings:" ]] ||
  fail "the settings must be checked first"
grep -q '^    needs: check-settings$' <<<"$(job resolve-version)" || fail "every other job must wait for the settings"

if sed '/^jobs:/,$d' "$deploy" | grep -q 'id-token'; then fail "jobs must ask for AWS access one by one"; fi
for name in build-api-image build-spa; do
  body="$(job "$name")"
  [[ -n "$body" ]] || fail "the workflow needs a $name job"
  if grep -qE 'id-token|aws' <<<"$(sed 's/api-image//g' <<<"$body")"; then fail "$name must have no access to AWS"; fi
  grep -qF 'ref: ${{ needs.resolve-version.outputs.sha }}' <<<"$body" || fail "$name must build the chosen version"
done
release="$(job release)"
grep -qF 'ref: ${{ needs.resolve-version.outputs.files_sha }}' <<<"$release" || fail "the release must use tested deploy scripts"
[[ "$(grep -n '> "$RUNNER_TEMP/release-version"' <<<"$release" | cut -d: -f1)" -gt \
  "$(grep -n 'spa/index.html" \\$' <<<"$release" | tail -1 | cut -d: -f1)" ]] ||
  fail "the website must get its version only after the upload"
grep -qE 'needs: \[.*build-api-image, build-spa\]' <<<"$release" || fail "website and API must be released by one job"
if grep -qE 'pnpm|npm |docker build|build-push' <<<"$release"; then fail "the release job must not build"; fi
for file in "$repo_root"/deploy/*; do
  grep -qF "deploy/${file##*/}" <<<"$release" || fail "the release must upload deploy/${file##*/}"
done
if grep -nE '^\s+(run: .*|[^#]*)\$\{\{ *inputs\.' <(grep -v 'run-name' "$deploy" | grep -v 'VERSION: '); then
  fail "the chosen version must reach scripts through the environment only"
fi

# Logs are public, and GitHub drops a job output that contains a secret.
for name in AWS_DEPLOY_ROLE_ARN AWS_INFRA_ROLE_ARN EC2_INSTANCE_ID SPA_BUCKET BACKUPS_BUCKET API_REPOSITORY_URL \
  CLOUDFRONT_DISTRIBUTION_ID; do
  uses="$(grep -hF "vars.$name" "$repo_root"/.github/workflows/*.yml | grep -vF "secrets.$name || vars.$name" || true)"
  [[ -z "$uses" ]] || fail "$name must come from a secret first: $uses"
done
for workflow in "$repo_root"/.github/workflows/*.yml; do
  [[ "$(grep -c 'uses: aws-actions/configure-aws-credentials@' "$workflow")" == \
    "$(grep -c 'mask-aws-account-id: true' "$workflow")" ]] || fail "${workflow##*/} must hide the account number"
done
outputs="$(grep -E '^      [a-z_]+: \$\{\{ steps\.' "$deploy" | sed 's/:.*//' | tr -d ' ' | sort | paste -sd' ' -)"
[[ "$outputs" == "exists files_sha sha" ]] || fail "jobs may only pass the version to each other, not: $outputs"

infra="$repo_root/.github/workflows/infra.yml"
[[ "$(grep -c 'command: \${{ inputs.action }}' "$infra")" == "$(grep -c 'suppress-outputs: true' "$infra")" ]] ||
  fail "the Infra log must not list the stack outputs"
for name in AWS_DEPLOY_ROLE_ARN AWS_INFRA_ROLE_ARN EC2_INSTANCE_ID SPA_BUCKET BACKUPS_BUCKET API_REPOSITORY_URL \
  CLOUDFRONT_DISTRIBUTION_ID; do
  sed -n '/HIDDEN_IN_THE_LOG/,/steps:/p' "$infra" | grep -qF "\${{ secrets.$name }}" ||
    fail "the Infra job must load $name, so that GitHub hides it"
done

# --- what the deploy agent is told ----------------------------------------------------------

prompt="$repo_root/prompts/deploy.md"
grep -qF '/api/health"' "$prompt" || fail "the deploy agent must check the uncached health page"
if grep -qE 'SITE_URL[^`]*[^i]/health' "$prompt"; then fail "the deploy agent must not check the cached health page"; fi
while IFS= read -r line; do
  grep -qE -- '--status success|--event workflow_dispatch' <<<"$line" ||
    fail "a list of deploys must not mix in failed or unrelated runs: $line"
done < <(grep -E '^ *gh run list|`gh run list' "$prompt")
grep -qF -- '--json status,conclusion' "$prompt" || fail "the deploy agent must read the result of its own run"

echo "Release workflow tests passed"
