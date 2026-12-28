#!/usr/bin/env bash

set -Eeuo pipefail

readonly APP_DIR="/opt/coffee-shop-pos"
readonly DEPLOY_DIR="${APP_DIR}/deploy"
readonly NGINX_DIR="${DEPLOY_DIR}/nginx"
readonly LOG_DIR="${APP_DIR}/logs"
readonly SPA_DIR="/var/www/spa"

readonly COMPOSE_ENV_FILE="${APP_DIR}/.env"
readonly API_ENV_FILE="${DEPLOY_DIR}/api.env"

readonly SSM_PATH="/coffee-shop-pos/prod"

readonly SWAP_FILE="/swapfile"
readonly FSTAB="/etc/fstab"
readonly SWAP_MB=1024

# nginx only accepts its settings when it can find the API by name, and before
# the first deploy there is no API container yet.
readonly NGINX_TEST='echo "127.0.0.1 api" >> /etc/hosts && nginx -t'

readonly SPA_BUCKET="${1:?Usage: remote-deploy.sh <spa-bucket> <api-image> <backups-bucket>}"
readonly API_IMAGE="${2:?Usage: remote-deploy.sh <spa-bucket> <api-image> <backups-bucket>}"
readonly BACKUPS_BUCKET="${3:?Usage: remote-deploy.sh <spa-bucket> <api-image> <backups-bucket>}"

if [[ "$(id -u)" -ne 0 ]]; then
  echo "ERROR: This deployment script must run as root." >&2
  exit 1
fi

if [[ ! "$SPA_BUCKET" =~ ^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$ ]]; then
  echo "ERROR: Invalid S3 bucket name." >&2
  exit 1
fi

if [[ ! "$BACKUPS_BUCKET" =~ ^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$ ]]; then
  echo "ERROR: Invalid backups bucket name." >&2
  exit 1
fi

if [[ ! "$API_IMAGE" =~ ^([0-9]{12})\.dkr\.ecr\.([a-z0-9-]+)\.amazonaws\.com/[A-Za-z0-9._/-]+:[0-9a-f]{40}$ ]]; then
  echo "ERROR: API image must be an immutable private ECR SHA tag." >&2
  exit 1
fi

readonly ECR_REGISTRY="${BASH_REMATCH[1]}.dkr.ecr.${BASH_REMATCH[2]}.amazonaws.com"
readonly ECR_REGION="${BASH_REMATCH[2]}"
readonly RELEASE="${API_IMAGE##*:}"

mkdir -p "$APP_DIR" "$LOG_DIR"

# GitHub stops waiting before this script has to finish, so a second deploy
# could otherwise start beside it.
exec 9>"${APP_DIR}/deploy.lock"
if ! flock --nonblock 9; then
  echo "deploy_failed_step=another-deploy-is-running"
  echo "ERROR: Another deploy is still running on this server." >&2
  exit 1
fi

# The caller prints this script's output in a public log. Only report() writes
# there; everything else goes to a file that only root can read.
umask 077
find "$LOG_DIR" -name 'deploy-*.log' -mtime +90 -delete
LOG_FILE="${LOG_DIR}/deploy-$(date -u +%Y%m%dT%H%M%SZ).log"
readonly LOG_FILE
exec 3>&1
exec >"$LOG_FILE" 2>&1

CURRENT_STEP="start"

report() {
  printf '%s\n' "$1"
  printf '%s\n' "$1" >&3
}

# The public log only says that there is a warning, once, at the end.
WARNED=""
warn() {
  echo "WARNING: $1"
  WARNED=yes
}

step() {
  CURRENT_STEP="$1"
  echo
  report "deploy_step=$1"
}

TEMP_COMPOSE_ENV="$(mktemp)"
readonly TEMP_COMPOSE_ENV

TEMP_API_ENV="$(mktemp)"
readonly TEMP_API_ENV

TEMP_COMPOSE="$(mktemp)"
readonly TEMP_COMPOSE

TEMP_CONFIG_DIR="$(mktemp -d)"
readonly TEMP_CONFIG_DIR

NGINX_BEFORE="$(mktemp -d)"
readonly NGINX_BEFORE
NGINX_NOT_YET_USED=""

SETTINGS_BEFORE="$(mktemp -d)"
readonly SETTINGS_BEFORE

SPA_NEXT="$(mktemp -d "${APP_DIR}/spa-next.XXXXXX")"
readonly SPA_NEXT

SSM_ERROR="$(mktemp)"
readonly SSM_ERROR

cleanup() {
  local status=$?

  if ((status != 0)); then
    report "deploy_failed_step=${CURRENT_STEP}"

    # A restart of the server must bring back the settings that worked.
    if [[ -n "$NGINX_NOT_YET_USED" ]]; then
      cp -Rp "${NGINX_BEFORE}/." "$NGINX_DIR/" || true
    fi
  fi

  docker logout "$ECR_REGISTRY" >/dev/null 2>&1 || true

  rm -f \
    "$TEMP_COMPOSE_ENV" \
    "$TEMP_API_ENV" \
    "$TEMP_COMPOSE" \
    "$SSM_ERROR"

  rm -rf "${TEMP_CONFIG_DIR:?}" "${NGINX_BEFORE:?}" "${SETTINGS_BEFORE:?}" "${SPA_NEXT:?}"
}

trap cleanup EXIT

# Every deploy pulls a new immutable SHA-tagged API image, and nothing else
# ever removes the old ones, so they accumulate until the 20 GB root volume
# fills mid-pull ("no space left on device", #467). Remove images no
# container uses. Images of running containers are kept, so the live stack
# is untouched; old API images remain in ECR for rollback. Never prune
# volumes here: the Postgres data lives in a named volume.
prune_unused_images() {
  docker container prune --force >/dev/null
  docker image prune --all --force
  df -h /var/lib/docker
}

# Prints an optional parameter, or nothing when it does not exist. Any other
# error stops the deploy, so a failed read never looks like "not set".
optional_ssm_parameter() {
  if aws ssm get-parameter \
    --name "${SSM_PATH}/$1" \
    --with-decryption \
    --query "Parameter.Value" \
    --output text \
    --no-cli-pager 2>"$SSM_ERROR"; then
    return 0
  fi

  if grep -q "ParameterNotFound" "$SSM_ERROR"; then
    return 0
  fi

  cat "$SSM_ERROR" >&2
  return 1
}

render_ssm_parameter() {
  local parameter_key="$1"
  local target_file="$2"
  local parameter_value
  local escaped_value

  if [[ ! "$parameter_key" =~ ^[A-Z][A-Z0-9_]*$ ]]; then
    echo "ERROR: Invalid environment key: $parameter_key" >&2
    return 1
  fi

  if ! parameter_value="$(
    aws ssm get-parameter \
      --name "${SSM_PATH}/${parameter_key}" \
      --with-decryption \
      --query "Parameter.Value" \
      --output text \
      --no-cli-pager
  )"; then
    echo "ERROR: Unable to retrieve ${SSM_PATH}/${parameter_key}." >&2
    return 1
  fi

  if [[ "$parameter_value" == *$'\n'* || "$parameter_value" == *$'\r'* ]]; then
    echo "ERROR: ${parameter_key} must be a single-line value." >&2
    return 1
  fi

  # Compose treats single-quoted values literally. Escape any embedded
  # single quote using the Compose-supported \' representation.
  escaped_value="${parameter_value//\'/\\\'}"

  printf "%s='%s'\n" \
    "$parameter_key" \
    "$escaped_value" \
    >> "$target_file"
}

readonly COMPOSE_PARAMETERS=(
  POSTGRES_USER
  POSTGRES_PASSWORD
  POSTGRES_DB
)

readonly API_PARAMETERS=(
  DATABASE_URL
  API_PORT
  WEB_ORIGIN
  JWT_SECRET
  AUTH_COOKIE_SAME_SITE
  AUTH_THROTTLE_MAX_FAILURES
  AUTH_THROTTLE_COOLDOWN_SECONDS
)

# Swap keeps a short memory peak from stopping a container.
ensure_swap() {
  local active free_mb
  active="$(swapon --show=NAME --noheadings)" || return 1

  if grep -qxF "$SWAP_FILE" <<<"$active"; then
    return 0
  fi

  if [[ ! -f "$SWAP_FILE" ]]; then
    free_mb="$(df --output=avail --block-size=1M / | tail -1 | tr -d ' ')" || return 1

    if ((free_mb < SWAP_MB * 4)); then
      echo "Not enough free disk space for swap: ${free_mb} MB." >&2
      return 1
    fi

    dd if=/dev/zero of="${SWAP_FILE}.new" bs=1M count="$SWAP_MB" status=none &&
      chmod 0600 "${SWAP_FILE}.new" &&
      mkswap "${SWAP_FILE}.new" &&
      mv "${SWAP_FILE}.new" "$SWAP_FILE" || return 1
  fi

  swapon "$SWAP_FILE" || return 1
  grep -qF "$SWAP_FILE none swap" "$FSTAB" ||
    echo "$SWAP_FILE none swap defaults,nofail 0 0" >> "$FSTAB"
}

# Modes: off (accept every request), report (accept, and note whether the secret
# matched) and enforce (refuse without the secret).
origin_check_settings() {
  local result='map "" $origin_check_result { default ""; }'
  local refuse='map "" $origin_check_refuse { default 0; }'

  if [[ "$1" != "off" ]]; then
    # A regular expression, because a plain map value ignores upper and lower case.
    result="map \$http_x_origin_verify \$origin_check_result { default fail; \"~^${ORIGIN_SECRET}\$\" pass; }"
  fi

  if [[ "$1" == "enforce" ]]; then
    refuse='map $origin_check_result $origin_check_refuse { default 1; pass 0; }'
  fi

  printf '%s\n%s\n' "$result" "$refuse"
}

# Only a request with the random value of this run gets to see the result.
write_origin_probe() {
  printf 'map $http_x_origin_probe $origin_check_shown { default ""; "%s" $origin_check_result; }\n' \
    "$ORIGIN_PROBE" > "${NGINX_DIR}/origin-probe.conf"
}

write_origin_check() {
  origin_check_settings "$1" > "${NGINX_DIR}/origin-check.conf"
}

# Tests the new settings, then applies them without dropping requests.
reload_nginx() {
  docker compose exec -T nginx nginx -t || return 1
  docker compose exec -T nginx nginx -s reload
}

# nginx keeps the address of an API container until it reloads, and cannot find
# a container that has only just started.
reload_nginx_for_new_api() {
  local attempt
  for attempt in {1..10}; do
    if reload_nginx; then
      return 0
    fi
    sleep 1
  done
  return 1
}

# Starts the API that ran before this deploy, with the settings from before it.
# Migrations only add, so it also works with the new database structure.
start_previous_api() {
  [[ -n "$PREVIOUS_IMAGE" ]] || return 1
  docker image inspect "$PREVIOUS_IMAGE" >/dev/null || return 1

  # The old .env can name an image that never ran, after a deploy that failed.
  { grep -v '^API_IMAGE=' "${SETTINGS_BEFORE}/.env" &&
    printf "API_IMAGE='%s'\n" "$PREVIOUS_IMAGE"; } > "$COMPOSE_ENV_FILE" || return 1
  cp -p "${SETTINGS_BEFORE}/api.env" "$API_ENV_FILE" || return 1
  cp -p "${SETTINGS_BEFORE}/docker-compose.yml" "${APP_DIR}/docker-compose.yml" || return 1
  cp -Rp "${NGINX_BEFORE}/." "$NGINX_DIR/" || return 1

  docker compose up -d --no-deps --wait --wait-timeout 180 api || return 1
  reload_nginx_for_new_api || return 1
  curl --fail --silent --show-error --max-time 15 --retry 5 --retry-delay 3 --retry-all-errors \
    --output /dev/null "http://127.0.0.1/health"
}

# Prints the secret that nginx uses now. During a change it is not yet the one
# in the parameter store.
origin_secret_in_use() {
  sed -n 's/^map \$http_x_origin_verify .*"~^\([A-Za-z0-9]*\)\$" pass; }$/\1/p' "${NGINX_DIR}/origin-check.conf"
}

# Asks for the site the way a till does, through CloudFront.
public_health_headers() {
  curl \
    --fail \
    --silent \
    --show-error \
    --max-time 15 \
    --retry 5 \
    --retry-delay 3 \
    --retry-all-errors \
    --output /dev/null \
    --dump-header - \
    --header "X-Origin-Probe: ${ORIGIN_PROBE}" \
    "${PUBLIC_URL}/api/health"
}

cloudfront_sends_secret() {
  local headers
  headers="$(public_health_headers)" && grep -qi '^x-origin-check: pass' <<<"$headers"
}

use_origin_check() {
  printf '%s\n' "$1" > "${NGINX_DIR}/origin-check.conf"
  reload_nginx && sleep "${ORIGIN_CHECK_SETTLE_SECONDS:-3}"
}

# Refuses requests without the secret, but only after CloudFront is seen to send
# it. A setting that refused requests before stays until the new one works. If
# the site does not answer with either, every request is accepted.
enforce_origin_check() {
  local before wanted accept
  before="$(cat "${NGINX_DIR}/origin-check.conf")"
  wanted="$(origin_check_settings enforce)"
  accept="$(origin_check_settings report)"

  if [[ "$before" == "$wanted" ]]; then
    public_health_headers && return 0
  else
    use_origin_check "$accept" || return 1

    if cloudfront_sends_secret && use_origin_check "$wanted" && public_health_headers; then
      return 0
    fi

    if [[ "$before" != "$accept" ]] && use_origin_check "$before" && public_health_headers; then
      return 1
    fi
  fi

  use_origin_check "$accept"
  return 1
}

step "prepare"

mkdir -p \
  "$DEPLOY_DIR" \
  "$NGINX_DIR" \
  "$SPA_DIR"

# Empty on a new server, or when the owner stopped the API.
PREVIOUS_IMAGE="$(
  docker ps \
    --filter "label=com.docker.compose.project=coffee-shop-pos" \
    --filter "label=com.docker.compose.service=api" \
    --filter "label=com.docker.compose.oneoff=False" \
    --format '{{.Image}}' | head -1
)"
readonly PREVIOUS_IMAGE

for settings_file in "$COMPOSE_ENV_FILE" "$API_ENV_FILE" "${APP_DIR}/docker-compose.yml"; do
  if [[ -f "$settings_file" ]]; then
    cp -p "$settings_file" "$SETTINGS_BEFORE/"
  fi
done

ORIGIN_SECRET="$(optional_ssm_parameter ORIGIN_VERIFY_SECRET)"
readonly ORIGIN_SECRET
ORIGIN_ENFORCE="$(optional_ssm_parameter ORIGIN_VERIFY_ENFORCE)"
readonly ORIGIN_ENFORCE

ORIGIN_PROBE="$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')"
readonly ORIGIN_PROBE

if [[ -n "$ORIGIN_SECRET" && ! "$ORIGIN_SECRET" =~ ^[A-Za-z0-9]{32,128}$ ]]; then
  echo "ERROR: ORIGIN_VERIFY_SECRET must be 32 to 128 letters and digits." >&2
  exit 1
fi

if [[ ! "$ORIGIN_ENFORCE" =~ ^(on|off)?$ ]]; then
  echo "ERROR: ORIGIN_VERIFY_ENFORCE must be on or off." >&2
  exit 1
fi

if [[ "$ORIGIN_ENFORCE" == "on" && -z "$ORIGIN_SECRET" ]]; then
  echo "ERROR: ORIGIN_VERIFY_ENFORCE is on, but ORIGIN_VERIFY_SECRET does not exist." >&2
  exit 1
fi

step "download"

aws s3 cp \
  "s3://${SPA_BUCKET}/deploy-config/docker-compose.yml" \
  "$TEMP_COMPOSE" \
  --no-cli-pager

for config_file in \
  nginx.conf \
  nginx-security-headers.inc \
  backup-db.sh \
  coffee-shop-pos-backup.service \
  coffee-shop-pos-backup.timer; do
  aws s3 cp \
    "s3://${SPA_BUCKET}/deploy-config/${config_file}" \
    "${TEMP_CONFIG_DIR}/${config_file}" \
    --no-cli-pager

  test -s "${TEMP_CONFIG_DIR}/${config_file}"
done

test -s "$TEMP_COMPOSE"

# The website is fetched before anything changes, so a failed download cannot
# leave a new API behind an old website.
aws s3 sync \
  "s3://${SPA_BUCKET}/spa/" \
  "$SPA_NEXT/" \
  --only-show-errors \
  --no-cli-pager

test -s "${SPA_NEXT}/index.html"

# A command that arrives late could find the website of another release.
if [[ "$(cat "${SPA_NEXT}/release-version")" != "$RELEASE" ]]; then
  echo "ERROR: The website in the bucket is not version ${RELEASE}. Deploy again." >&2
  exit 1
fi
rm -f "${SPA_NEXT:?}/release-version"

cp -Rp "${NGINX_DIR}/." "$NGINX_BEFORE/"
NGINX_NOT_YET_USED=yes

install \
  -o root \
  -g root \
  -m 0644 \
  "$TEMP_COMPOSE" \
  "${APP_DIR}/docker-compose.yml"

install \
  -o root \
  -g root \
  -m 0644 \
  "${TEMP_CONFIG_DIR}/nginx.conf" \
  "${NGINX_DIR}/default.conf"

install \
  -o root \
  -g root \
  -m 0644 \
  "${TEMP_CONFIG_DIR}/nginx-security-headers.inc" \
  "${NGINX_DIR}/security-headers.inc"

write_origin_probe

if [[ -z "$ORIGIN_SECRET" ]]; then
  write_origin_check off
elif [[ "$ORIGIN_ENFORCE" == "on" ]] && grep -qs 'default 1' "${NGINX_DIR}/origin-check.conf"; then
  echo "The origin check stays as it is until the last step."
else
  write_origin_check report
fi

install \
  -o root \
  -g root \
  -m 0755 \
  "${TEMP_CONFIG_DIR}/backup-db.sh" \
  "${DEPLOY_DIR}/backup-db.sh"

install \
  -o root \
  -g root \
  -m 0644 \
  "${TEMP_CONFIG_DIR}/coffee-shop-pos-backup.service" \
  "${TEMP_CONFIG_DIR}/coffee-shop-pos-backup.timer" \
  /etc/systemd/system/

printf "BACKUPS_BUCKET=%s\n" "$BACKUPS_BUCKET" > "${DEPLOY_DIR}/backup.env"

step "render-settings"

for parameter_key in "${COMPOSE_PARAMETERS[@]}"; do
  render_ssm_parameter \
    "$parameter_key" \
    "$TEMP_COMPOSE_ENV"
done

escaped_api_image="${API_IMAGE//\'/\\\'}"

printf "API_IMAGE='%s'\n" \
  "$escaped_api_image" \
  >> "$TEMP_COMPOSE_ENV"

for parameter_key in "${API_PARAMETERS[@]}"; do
  render_ssm_parameter \
    "$parameter_key" \
    "$TEMP_API_ENV"
done

install \
  -o root \
  -g root \
  -m 0600 \
  "$TEMP_COMPOSE_ENV" \
  "$COMPOSE_ENV_FILE"

install \
  -o root \
  -g root \
  -m 0600 \
  "$TEMP_API_ENV" \
  "$API_ENV_FILE"

echo "compose_environment=rendered"
echo "api_environment=rendered"
echo "ssm_parameter_count=$(( ${#COMPOSE_PARAMETERS[@]} + ${#API_PARAMETERS[@]} ))"

step "validate"

cd "$APP_DIR"

docker compose config --quiet

echo "compose_validation=passed"

step "pull-images"

aws ecr get-login-password \
  --region "$ECR_REGION" \
  --no-cli-pager |
docker login \
  --username AWS \
  --password-stdin \
  "$ECR_REGISTRY"

echo "ecr_authentication=passed"

prune_unused_images

docker compose pull --quiet

step "test-web-server"

# In a separate container, so a mistake never reaches the running one, and
# before the database changes.
docker compose run --rm --no-deps -T --entrypoint sh nginx -c "$NGINX_TEST"

step "swap"

ensure_swap || warn "The server has no swap."

step "backup"

# A failed backup stops the deploy here, before anything touches the schema.
docker compose up \
  -d \
  --wait \
  --wait-timeout 180 \
  db

"${DEPLOY_DIR}/backup-db.sh" "$BACKUPS_BUCKET" pre-deploy

step "schedule-backups"

systemctl daemon-reload
systemctl enable --now coffee-shop-pos-backup.timer
systemctl is-active coffee-shop-pos-backup.timer

step "migrate"

docker compose run \
  --rm \
  api \
  npm run db:migrate:deploy

step "start-api"

if ! docker compose up \
  -d \
  --remove-orphans \
  --wait \
  --wait-timeout 180 \
  db api; then
  docker compose logs --tail 200 api || true

  if start_previous_api; then
    report "running_version=${PREVIOUS_IMAGE##*:}"
  else
    report "running_version=none"
  fi

  exit 1
fi

step "start-web-server"

NGINX_NOT_YET_USED=""
docker compose up -d nginx

# Needed even without new settings.
reload_nginx_for_new_api

docker compose up \
  -d \
  --wait \
  --wait-timeout 180

step "publish-website"

# The restrictive umask above also applies to these files, and nginx must be
# able to read them.
find "$SPA_NEXT" -type d -exec chmod 0755 {} +
find "$SPA_NEXT" -type f -exec chmod 0644 {} +
chmod 0755 "$SPA_DIR"

# index.html goes last, so it never names a file that is not there yet.
mv "${SPA_NEXT}/index.html" "${SPA_DIR}/.index.html.next"
cp -Rp "${SPA_NEXT}/." "$SPA_DIR/"
mv -f "${SPA_DIR}/.index.html.next" "${SPA_DIR}/index.html"

(cd "$SPA_DIR" && find . -type f ! -path ./index.html) |
  while IFS= read -r file; do
    [[ -e "${SPA_NEXT}/${file}" ]] || rm -f "${SPA_DIR:?}/${file:?}"
  done

step "verify"

# In a file, because every user of the server can see a command line.
printf 'X-Origin-Verify: %s\n' "$(origin_secret_in_use)" > "${TEMP_CONFIG_DIR}/origin-header"

curl \
  --header "@${TEMP_CONFIG_DIR}/origin-header" \
  --fail \
  --silent \
  --show-error \
  --output /dev/null \
  "http://127.0.0.1/"

curl \
  --fail \
  --silent \
  --show-error \
  --retry 10 \
  --retry-delay 3 \
  --retry-all-errors \
  "http://127.0.0.1/health"

docker compose ps

# The previous API image is no longer referenced once the new stack is up.
# Best-effort: a failed cleanup must not fail an otherwise healthy deploy.
prune_unused_images || warn "Old images could not be removed."

step "finish"

# What the origin check does stays in the log on the server.
if [[ -n "$ORIGIN_SECRET" ]]; then
  WEB_ORIGINS="$(optional_ssm_parameter WEB_ORIGIN)"
  PUBLIC_URL="${WEB_ORIGINS%%,*}"
  PUBLIC_URL="${PUBLIC_URL%/}"
fi

if [[ -z "$ORIGIN_SECRET" ]]; then
  echo "origin_check=off"
elif [[ "$ORIGIN_ENFORCE" != "on" ]]; then
  echo "origin_check=report"
  if cloudfront_sends_secret; then
    echo "origin_secret=matches"
  else
    echo "origin_secret=does-not-match"
  fi
elif enforce_origin_check; then
  echo "origin_check=enforce"
else
  warn "The origin check could not use the current secret."
fi

# The release is already live. deploy.yml turns this into a failed run at the
# very end.
[[ -z "$WARNED" ]] || report "deploy_warning=read-server-log"

report "api_image=${RELEASE}"
report "remote_deployment=passed"
