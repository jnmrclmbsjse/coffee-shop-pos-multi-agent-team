#!/usr/bin/env bash
# Runs deploy/remote-deploy.sh against a copy whose absolute paths point into a
# sandbox, with stand-ins for Docker, AWS and the system tools.
set -euo pipefail

repo_root="$(cd "$(dirname "$0")/../.." && pwd)"
sandbox="$(mktemp -d)"
trap 'rm -rf "$sandbox"' EXIT
mkdir -p "$sandbox/bin" "$sandbox/tmp"

fail() {
  printf 'FAIL: %s\n' "$1" >&2
  [[ ! -s "$sandbox/out" ]] || sed 's/^/  out: /' "$sandbox/out" >&2
  exit 1
}

stub() {
  { printf '#!/usr/bin/env bash\n'; cat; } > "$sandbox/bin/$1"
  chmod +x "$sandbox/bin/$1"
}

stub docker <<'STUB'
echo "docker $*" >> "$CALLS"
if [[ "$1" == ps ]]; then
  [[ -z "${PREVIOUS_IMAGE:-}" ]] || echo "$PREVIOUS_IMAGE"
  exit 0
fi
echo "PRIVATE-OUTPUT"
case "$*" in
  "image inspect "*) exit "${INSPECT_EXIT:-0}" ;;
  "compose up "*" api")
    started="$(sed -n "s/^API_IMAGE='\(.*\)'$/\1/p" "$ROOT/opt/.env")"
    echo "start $started" >> "$CALLS"
    [[ " ${BROKEN_IMAGES:-} " != *" $started "* ]] || exit 1
    ;;
  "login "*) cat >/dev/null ;;
  *pg_dump*) printf 'dump-bytes'; exit "${DUMP_EXIT:-0}" ;;
  *"--file=/dev/null"*) cat >/dev/null; exit "${READ_BACK_EXIT:-0}" ;;
  *--list*) cat >/dev/null ;;
  "compose run "*" nginx -c "*"nginx -t") exit "${NGINX_TEST_EXIT:-0}" ;;
  *"npm run db:migrate:deploy") exit "${MIGRATE_EXIT:-0}" ;;
  "compose exec -T nginx nginx -s reload")
    grep -q 'default 1' "$ROOT/opt/deploy/nginx/origin-check.conf" && mode=enforce || mode=accept
    echo "reload $mode" >> "$CALLS"
    cp "$ROOT/opt/deploy/nginx/origin-check.conf" "$ROOT/loaded"
    ;;
esac
STUB
stub aws <<'STUB'
echo "aws $*" >> "$CALLS"
case "$1 $2" in
  "ssm get-parameter")
    name="${4##*/}"
    case "$name" in
      ORIGIN_VERIFY_*)
        [[ -z "${SSM_DENIED:-}" ]] || { echo "AccessDeniedException" >&2; exit 254; }
        value="${!name:-}"
        [[ -n "$value" ]] || { echo "(ParameterNotFound)" >&2; exit 254; }
        echo "$value"
        ;;
      WEB_ORIGIN) echo "https://shop.example,https://other.example" ;;
      *) echo value ;;
    esac
    ;;
  "ecr get-login-password") echo password ;;
  "s3 sync")
    [[ "${SPA_EXIT:-0}" == 0 ]] || exit "$SPA_EXIT"
    mkdir -p "$4/assets"
    echo "new index" > "$4/index.html"
    echo "new script" > "$4/assets/new.js"
    [[ "$WEBSITE_VERSION" == none ]] || echo "$WEBSITE_VERSION" > "$4/release-version"
    ;;
  "s3 cp")
    if [[ "$4" == s3://* ]]; then
      exit "${UPLOAD_EXIT:-0}"
    fi
    source_file="$REPO_ROOT/deploy/$(basename "$3")"
    [[ -f "$source_file" ]] || source_file="$REPO_ROOT/$(basename "$3")"
    cp "$source_file" "$4"
    ;;
esac
STUB
# Answers as CloudFront and nginx do together: CLOUDFRONT_SENDS is the secret,
# and with SITE_BREAKS the site stops whenever requests can be refused.
stub curl <<'STUB'
echo "curl $*" >> "$CALLS"
if [[ "$*" == *" http://127.0.0.1/" ]] && grep -q 'default 1' "$ROOT/loaded"; then
  while [[ $# -gt 0 && "$1" != "--header" ]]; do shift; done
  [[ "${2:-}" == @* ]] || exit 22
  sent="$(sed -n 's/^X-Origin-Verify: //p' "${2#@}")"
  [[ -n "$sent" ]] && grep -qF "~^$sent\$" "$ROOT/loaded" || exit 22
fi
[[ "$*" != *" http://127.0.0.1/health" ]] || exit "${LOCAL_HEALTH_EXIT:-0}"
[[ "$*" == *"https://shop.example/api/health"* ]] || exit 0
grep -qF "~^$CLOUDFRONT_SENDS\$" "$ROOT/loaded" && result=pass || result=fail
if grep -q 'default 1' "$ROOT/loaded"; then
  [[ "$result" == pass && -z "${SITE_BREAKS:-}" ]] || exit 22
fi
printf 'HTTP/2 200\r\n'
probe="$(sed -n 's/.*; "\([0-9a-f]\{32\}\)" \$origin_check_result; }$/\1/p' "$ROOT/opt/deploy/nginx/origin-probe.conf")"
[[ -z "$probe" || "$*" != *"X-Origin-Probe: $probe "* ]] || printf 'x-origin-check: %s\r\n' "$result"
STUB
stub install <<'STUB'
files=()
while (($#)); do
  case "$1" in
    -o | -g) shift 2 ;;
    -m) mode="$2"; shift 2 ;;
    *) files+=("$1"); shift ;;
  esac
done
cp "${files[@]}"
[[ -d "${files[${#files[@]} - 1]}" ]] || chmod "$mode" "${files[${#files[@]} - 1]}"
STUB
stub swapon <<'STUB'
echo "swapon $*" >> "$CALLS"
[[ "$1" != --show* ]] || cat "$ROOT/active-swap" 2>/dev/null || true
STUB
stub dd <<'STUB'
echo "dd $*" >> "$CALLS"
for argument in "$@"; do [[ "$argument" != of=* ]] || echo swap > "${argument#of=}"; done
STUB
stub df <<<'printf "Avail\n%s\n" "${FREE_MB:-9000}"'
stub flock <<<'exit "${FLOCK_EXIT:-0}"'
stub mkswap <<<'exit 0'
stub sleep <<<'exit 0'
stub id <<<'echo 0'
stub systemctl <<<'echo "systemctl $*" >> "$CALLS"'

root="$sandbox/root"
sed -e "s#/opt/coffee-shop-pos#$root/opt#g" -e "s#/var/www/spa#$root/spa#g" \
  -e "s#/etc/systemd/system/#$root/systemd/#g" -e "s#/swapfile#$root/swapfile#g" \
  -e "s#/etc/fstab#$root/fstab#g" \
  "$repo_root/deploy/remote-deploy.sh" > "$sandbox/remote-deploy.sh"

export PATH="$sandbox/bin:$PATH" CALLS="$sandbox/calls" REPO_ROOT="$repo_root" ROOT="$root"
export APP_DIR="$root/opt" BACKUP_TMPDIR="$sandbox/tmp"
export ORIGIN_VERIFY_SECRET="" ORIGIN_VERIFY_ENFORCE=""

sha="$(printf 'a%.0s' {1..40})"
secret="$(printf 'aB3%.0s' {1..12})"
export WEBSITE_VERSION="$sha" CLOUDFRONT_SENDS="$secret"
image="123456789012.dkr.ecr.ap-southeast-1.amazonaws.com/api:$sha"
old_sha="$(printf 'c%.0s' {1..40})"
old_image="${image%:*}:$old_sha"

# Every deploy starts on a server that shows an older website, with $NGINX_IN_USE
# as its origin check.
deploy() {
  rm -rf "$root"
  mkdir -p "$root/systemd" "$root/spa/assets" "$root/opt/deploy/nginx"
  echo "old settings" > "$root/opt/deploy/nginx/default.conf"
  echo "${NGINX_IN_USE:-}" > "$root/opt/deploy/nginx/origin-check.conf"
  printf "OLD='yes'\nAPI_IMAGE='never-ran'\n" > "$root/opt/.env"
  echo "old api settings" > "$root/opt/deploy/api.env"
  echo "old compose file" > "$root/opt/docker-compose.yml"
  : > "$root/fstab"
  echo "old index" > "$root/spa/index.html"
  echo "old script" > "$root/spa/assets/old.js"
  : > "$CALLS"
  bash "$sandbox/remote-deploy.sh" "$@" >"$sandbox/out" 2>&1
}
good_deploy() { deploy spa-bucket "$image" test-backups; }
line_of() { grep -nF -- "$1" "$CALLS" | head -1 | cut -d: -f1 || true; }
said() { grep -qxF -- "$1" "$sandbox/out"; }
logged() { grep -rqxF -- "$1" "$root/opt/logs"; }
before() {
  local first second
  first="$(line_of "$1")" second="$(line_of "$2")"
  [[ -n "$first" && -n "$second" ]] && ((first < second)) || fail "$3"
}

# --- order, backups and what the public log shows ------------------------------

good_deploy || fail "a normal deploy must succeed"
before 'wait-timeout 180 db' 'pg_dump' "a deploy must start the database before the backup"
before 'pg_dump' 'npm run db:migrate:deploy' "a deploy must back up before it migrates"
before 'systemctl enable --now coffee-shop-pos-backup.timer' 'npm run db:migrate:deploy' \
  "a deploy must schedule backups before it migrates"
grep -q 'test-backups/pre-deploy/' "$CALLS" || fail "a deploy must upload a pre-deploy backup"
grep -qx 'BACKUPS_BUCKET=test-backups' "$root/opt/deploy/backup.env" ||
  fail "a deploy must tell the nightly service which bucket to use"
said "remote_deployment=passed" || fail "a good deploy must say so"
said "api_image=$sha" || fail "a deploy must name the released version"

for failure in DUMP_EXIT READ_BACK_EXIT UPLOAD_EXIT; do
  if (export "$failure=1"; good_deploy); then fail "a failed backup must stop the deploy ($failure)"; fi
  [[ -z "$(line_of 'npm run db:migrate:deploy')" ]] ||
    fail "a failed backup must stop the deploy before it migrates ($failure)"
  said "deploy_failed_step=backup" || fail "a failed deploy must name the step ($failure)"
done
if deploy spa-bucket "$image"; then fail "a deploy without a backups bucket must stop"; fi

if MIGRATE_EXIT=1 good_deploy; then fail "a failed migration must stop the deploy"; fi
said "deploy_failed_step=migrate" || fail "a failed migration must be named"
if grep -vE '^[a-z_]+=[A-Za-z0-9._-]+$' "$sandbox/out"; then
  fail "only progress lines may leave the server"
fi
grep -rq 'PRIVATE-OUTPUT' "$root/opt/logs" || fail "the full output must be kept on the server"
[[ -z "$(find "$root/opt/logs" -type f -perm +077 2>/dev/null || find "$root/opt/logs" -type f -perm /077)" ]] ||
  fail "only root may read the full output"

if FLOCK_EXIT=1 good_deploy; then fail "a second deploy at the same time must stop"; fi
[[ ! -s "$CALLS" ]] || fail "a second deploy must stop before it does anything"

# --- website and API change together --------------------------------------------

if SPA_EXIT=1 good_deploy; then fail "a failed website download must stop the deploy"; fi
[[ -z "$(line_of 'docker compose')" ]] || fail "a failed website download must stop before the API changes"
[[ "$(cat "$root/spa/index.html")" == "old index" ]] || fail "a failed deploy must keep the old website"

for version in none "$(printf 'b%.0s' {1..40})"; do
  if WEBSITE_VERSION="$version" good_deploy; then fail "the website of another release must stop the deploy"; fi
  said "deploy_failed_step=download" || fail "the website of another release must stop the download"
  [[ -z "$(line_of 'docker compose')" ]] || fail "the website of another release must stop before the backup"
done

if MIGRATE_EXIT=1 good_deploy; then fail "unreachable"; fi
[[ "$(cat "$root/spa/index.html")" == "old index" && -f "$root/spa/assets/old.js" ]] ||
  fail "a failed migration must keep the old website"

good_deploy
[[ "$(cat "$root/spa/index.html")" == "new index" && -f "$root/spa/assets/new.js" ]] ||
  fail "a deploy must publish the new website"
[[ ! -e "$root/spa/release-version" ]] || fail "the version file is not part of the website"
[[ ! -e "$root/spa/assets/old.js" ]] || fail "a deploy must remove files of the old website"
[[ -z "$(find "$root/opt" -name 'spa-next.*')" ]] || fail "a deploy must remove its download"

# --- nginx picks up new settings --------------------------------------------------

before 'wait-timeout 180 db api' 'nginx -s reload' "nginx must reload after the new API starts"
before 'docker compose pull' '&& nginx -t' "new settings must be tested with the new nginx image"
before '&& nginx -t' 'pg_dump' "new settings must be tested before the backup, which can restart the database"
before '&& nginx -t' 'npm run db:migrate:deploy' "new settings must be tested before the database changes"
grep -q 'proxy_pass' "$root/opt/deploy/nginx/default.conf" || fail "a deploy must install the new settings"
if NGINX_TEST_EXIT=1 good_deploy; then fail "bad nginx settings must stop the deploy"; fi
said "deploy_failed_step=test-web-server" || fail "bad nginx settings must be named"
[[ -z "$(line_of 'nginx -s reload')" ]] || fail "bad nginx settings must not reach the running server"
for failure in NGINX_TEST_EXIT DUMP_EXIT MIGRATE_EXIT; do
  if (export "$failure=1"; good_deploy); then fail "unreachable"; fi
  [[ "$(cat "$root/opt/deploy/nginx/default.conf")" == "old settings" ]] ||
    fail "a failed deploy must leave the settings that worked ($failure)"
done

# --- a new API that does not start -----------------------------------------------

if PREVIOUS_IMAGE="$old_image" BROKEN_IMAGES="$image" good_deploy; then
  fail "a new API that does not start must fail the deploy"
fi
said "running_version=$old_sha" || fail "the log must say that the old version runs again"
said "deploy_failed_step=start-api" || fail "an API that does not start must be named"
before "start $image" "start $old_image" "the old API must start after the new one failed"
before "start $old_image" 'nginx -s reload' "nginx must find the old API again"
grep -qx "OLD='yes'" "$root/opt/.env" && grep -qx "API_IMAGE='$old_image'" "$root/opt/.env" &&
  [[ "$(grep -c API_IMAGE "$root/opt/.env")" == 1 && "$(cat "$root/opt/deploy/api.env")" == "old api settings" &&
    "$(cat "$root/opt/docker-compose.yml")" == "old compose file" &&
    "$(cat "$root/opt/deploy/nginx/default.conf")" == "old settings" ]] ||
  fail "the old API must start with the settings that worked"
grep -q 'compose up .*--no-deps .*api' "$CALLS" || fail "starting the old API must leave the database alone"
[[ "$(cat "$root/spa/index.html")" == "old index" && -f "$root/spa/assets/old.js" ]] ||
  fail "the old API must keep the old website"

down() {
  said "running_version=none" || fail "the log must say that nothing runs: $1"
  [[ "$(cat "$root/spa/index.html")" == "old index" ]] || fail "a failed start must keep the old website: $1"
}
if PREVIOUS_IMAGE="$old_image" BROKEN_IMAGES="$image $old_image" good_deploy; then fail "unreachable"; fi
down "the old API does not start either"
if PREVIOUS_IMAGE="$old_image" BROKEN_IMAGES="$image" LOCAL_HEALTH_EXIT=22 good_deploy; then fail "unreachable"; fi
down "the old API starts but does not answer"
if PREVIOUS_IMAGE="$old_image" BROKEN_IMAGES="$image" INSPECT_EXIT=1 good_deploy; then fail "unreachable"; fi
down "the old image is gone"
if [[ -n "$(line_of "start $old_image")" ]]; then fail "an image that is gone must not be started"; fi
if BROKEN_IMAGES="$image" good_deploy; then fail "unreachable"; fi
down "there was no old API"

# --- swap ------------------------------------------------------------------------------

good_deploy
grep -q 'swapfile none swap' "$root/fstab" || fail "swap must come back after a restart"
[[ -n "$(line_of "swapon $root/swapfile")" ]] || fail "swap must be turned on"
if FREE_MB=2000 good_deploy; then :; else fail "too little disk for swap must not stop a deploy"; fi
said "deploy_warning=read-server-log" || fail "missing swap must be reported"
logged "WARNING: The server has no swap." || fail "the log on the server must name the warning"
if grep -q 'no-swap' "$sandbox/out"; then fail "the public log must not name the warning"; fi
[[ -z "$(line_of 'dd ')" ]] || fail "swap must not fill a small disk"

# --- origin check -----------------------------------------------------------------------

config="$root/opt/deploy/nginx/origin-check.conf"

good_deploy
logged "origin_check=off" || fail "the check must be off until the secret exists"
if grep -q 'http_x_origin_verify' "$config"; then fail "the check must not look at the header while it is off"; fi

ORIGIN_VERIFY_SECRET="$secret" good_deploy
logged "origin_check=report" || fail "the secret alone must not refuse anyone"
logged "origin_secret=matches" || fail "the owner must see in the log what CloudFront sends"
probe="$(cat "$root/opt/deploy/nginx/origin-probe.conf")"
CLOUDFRONT_SENDS=other ORIGIN_VERIFY_SECRET="$secret" good_deploy
logged "origin_secret=does-not-match" || fail "the owner must see in the log what CloudFront does not send"
[[ "$(cat "$root/opt/deploy/nginx/origin-probe.conf")" != "$probe" ]] || fail "every deploy needs its own random value"
ORIGIN_VERIFY_SECRET="$secret" good_deploy
grep -q "~^$secret\\$" "$config" || fail "nginx must know the secret"
if grep -q 'default 1' "$config"; then fail "the secret alone must not refuse anyone"; fi

export ORIGIN_VERIFY_SECRET="$secret" ORIGIN_VERIFY_ENFORCE=on
good_deploy
logged "origin_check=enforce" || fail "the check must be on when both parameters say so"
grep -q 'default 1' "$config" || fail "an enforced check must refuse by default"
if grep -rqF "$secret" "$sandbox/out" "$root/opt/logs"; then fail "the secret must not be logged"; fi
if grep -qi 'origin' "$sandbox/out"; then fail "the public log must not say what the check does"; fi
enforced="$(cat "$config")"

CLOUDFRONT_SENDS=other good_deploy ||
  fail "a header that CloudFront does not send must not stop the release"
said "deploy_warning=read-server-log" || fail "a check that could not start must be reported"
if grep -qi 'origin' "$sandbox/out"; then fail "the public log must not name the check that failed"; fi
if grep -q 'reload enforce' "$CALLS"; then fail "the check must not start before CloudFront sends the header"; fi

SITE_BREAKS=1 good_deploy || fail "a check that breaks the site must not stop the release"
said "deploy_warning=read-server-log" || fail "a check that was undone must be reported"
if grep -q 'default 1' "$root/loaded"; then fail "a check that breaks the site must be undone"; fi

# A check that is on stays on, also when the deploy fails.
export NGINX_IN_USE="$enforced"
good_deploy || fail "the deploy must reach its own server while the check is on"
if grep -qF "$secret" "$CALLS"; then fail "the secret must not be on a command line"; fi
logged "origin_check=enforce" || fail "a check that is on must stay on"
if grep -q 'reload accept' "$CALLS"; then fail "a deploy must not pause a check that is on"; fi
if MIGRATE_EXIT=1 good_deploy; then fail "unreachable"; fi
[[ "$(cat "$config")" == "$enforced" ]] || fail "a failed deploy must keep a check that is on"
SITE_BREAKS=1 good_deploy || fail "a site that does not answer must not stop the release"
if grep -q 'default 1' "$root/loaded"; then fail "a check that breaks the site must be undone"; fi

new_secret="$(printf 'xY7%.0s' {1..12})"
ORIGIN_VERIFY_SECRET="$new_secret" CLOUDFRONT_SENDS="$new_secret" good_deploy ||
  fail "the deploy must reach its own server while the secret changes"
logged "origin_check=enforce" && grep -qF "$new_secret" "$root/loaded" || fail "a new secret must replace the old one"
ORIGIN_VERIFY_SECRET="$new_secret" good_deploy || fail "a new secret that CloudFront does not send must not stop the release"
said "deploy_warning=read-server-log" || fail "a new secret that does not work must be reported"
[[ "$(cat "$root/loaded")" == "$enforced" ]] || fail "the old secret must stay until the new one works"

ORIGIN_VERIFY_ENFORCE=off good_deploy
logged "origin_check=report" || fail "the owner must be able to turn the check off"
unset NGINX_IN_USE ORIGIN_VERIFY_SECRET ORIGIN_VERIFY_ENFORCE

if ORIGIN_VERIFY_ENFORCE=on good_deploy; then fail "enforcing without a secret must stop"; fi
[[ -z "$(line_of 'docker compose')" ]] || fail "enforcing without a secret must stop before anything changes"
if ORIGIN_VERIFY_SECRET='short"; }' good_deploy; then fail "an unsafe secret must be refused"; fi
if SSM_DENIED=1 good_deploy; then fail "a failed read must not look like a missing secret"; fi

echo "Remote deploy tests passed"
