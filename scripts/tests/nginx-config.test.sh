#!/usr/bin/env bash
# Runs the real nginx from docker-compose.yml with the settings of a deploy.
# Without Docker or the image it skips, except in CI, where Docker fetches it.
set -euo pipefail

repo_root="$(cd "$(dirname "$0")/../.." && pwd)"
sandbox="$(mktemp -d)"
container=""
cleanup() {
  [[ -z "$container" ]] || docker rm -f "$container" >/dev/null
  rm -rf "$sandbox"
}
trap cleanup EXIT

fail() {
  printf 'FAIL: %s\n' "$1" >&2
  exit 1
}

# --- fixed versions and limits ------------------------------------------------------

compose="$repo_root/docker-compose.yml"
images="$(grep -E '^    image: ' "$compose" | grep -v 'API_IMAGE')"
[[ "$(wc -l <<<"$images" | tr -d ' ')" == 2 ]] || fail "the database and nginx images must be listed"
if grep -vE ':[0-9]+\.[0-9]+[0-9.a-z-]*@sha256:[0-9a-f]{64}$' <<<"$images"; then
  fail "database and nginx images must have a fixed version and digest"
fi
[[ "$(grep -cE '^    mem_limit: ' "$compose")" == 3 ]] || fail "every service needs a memory limit"
[[ "$(grep -cF '    logging: *logging' "$compose")" == 3 ]] || fail "every service needs log rotation"

image="${NGINX_TEST_IMAGE:-$(sed -n 's/^    image: \(nginx:.*\)/\1/p' "$compose")}"
if ! docker info >/dev/null 2>&1; then
  [[ -z "${CI:-}" ]] || fail "CI needs Docker for this test"
  echo "nginx configuration tests SKIPPED: Docker is not running"
  exit 0
fi
if [[ -z "${CI:-}" ]] && ! docker image inspect "$image" >/dev/null 2>&1; then
  echo "nginx configuration tests SKIPPED: $image is not on this computer"
  exit 0
fi

# --- a real nginx --------------------------------------------------------------------

NGINX_DIR="$sandbox/conf"
ORIGIN_SECRET="$(printf 'aB3%.0s' {1..22})"
ORIGIN_PROBE="$(printf '0f%.0s' {1..16})"
eval "$(sed -n -e '/^origin_check_settings() {/,/^}/p' -e '/^write_origin_check() {/,/^}/p' -e '/^write_origin_probe() {/,/^}/p' "$repo_root/deploy/remote-deploy.sh")"

mkdir -p "$NGINX_DIR" "$sandbox/spa/assets"
cp "$repo_root/deploy/nginx.conf" "$NGINX_DIR/default.conf"
cp "$repo_root/deploy/nginx-security-headers.inc" "$NGINX_DIR/security-headers.inc"
echo "the page" > "$sandbox/spa/index.html"
echo "the script" > "$sandbox/spa/assets/app.js"
echo "the theme" > "$sandbox/spa/theme.js"
# Stands in for the API, and shows what reaches it.
cat > "$NGINX_DIR/api.conf" <<'CONF'
server {
    listen 3000;
    location / { return 200 "api uri=$uri secret=[$http_x_origin_verify] probe=[$http_x_origin_probe]"; }
}
CONF
write_origin_check off
write_origin_probe
chmod -R a+rX "$sandbox"

# As in a deploy, where no API container may exist yet.
eval "$(grep '^readonly NGINX_TEST=' "$repo_root/deploy/remote-deploy.sh" || true)"
[[ -n "${NGINX_TEST:-}" ]] || fail "the deploy must test the settings"
docker run --rm --entrypoint sh -v "$NGINX_DIR:/etc/nginx/conf.d:ro" "$image" -c "$NGINX_TEST" 2>"$sandbox/test" ||
  { cat "$sandbox/test" >&2; fail "the deploy must be able to test good settings"; }
echo "nonsense;" > "$NGINX_DIR/bad.conf"
if docker run --rm --entrypoint sh -v "$NGINX_DIR:/etc/nginx/conf.d:ro" "$image" -c "$NGINX_TEST" 2>/dev/null; then
  fail "the deploy must refuse bad settings"
fi
rm "$NGINX_DIR/bad.conf"

container="$(docker run -d --add-host api:127.0.0.1 -p 127.0.0.1::80 \
  -v "$NGINX_DIR:/etc/nginx/conf.d:ro" -v "$sandbox/spa:/usr/share/nginx/html:ro" "$image")"
address="http://$(docker port "$container" 80/tcp | head -1)"
curl -fsS --retry 20 --retry-delay 1 --retry-all-errors -o /dev/null "$address/health" 2>/dev/null ||
  { docker logs "$container" >&2; fail "nginx must start"; }

use() {
  write_origin_check "$1"
  chmod a+r "$NGINX_DIR/origin-check.conf"
  docker exec "$container" nginx -t 2>"$sandbox/test" || { cat "$sandbox/test" >&2; fail "nginx must accept mode $1"; }
  docker exec "$container" nginx -s reload 2>/dev/null
  sleep 1
}
# get <path> [secret] [probe]: the status, the headers and the body in $answer.
get() {
  local header=()
  [[ $# -lt 2 ]] || header=(-H "X-Origin-Verify: $2")
  [[ $# -lt 3 ]] || header+=(-H "X-Origin-Probe: $3")
  status="$(curl -sS -o "$sandbox/body" -D "$sandbox/headers" -w '%{http_code}' ${header[@]+"${header[@]}"} "$address$1")"
  answer="$(tr -d '\r' < "$sandbox/headers"; cat "$sandbox/body")"
}
has() { grep -qiF -- "$1" <<<"$answer"; }

for path in / /index.html /theme.js /pos/order /assets/app.js; do
  get "$path"
  [[ "$status" == 200 ]] || fail "$path must be served"
  for header in 'strict-transport-security: max-age=' 'x-content-type-options: nosniff' \
    'x-frame-options: DENY' 'referrer-policy: ' "content-security-policy: frame-ancestors 'none'"; do
    has "$header" || fail "$path must send $header"
  done
done
get /pos/order
has 'cache-control: no-cache' && has 'the page' || fail "a deep link must get the uncached page"
get /theme.js
has 'cache-control: no-cache' && has 'the theme' || fail "/theme.js must be served uncached"
get /assets/app.js
if has 'cache-control: no-cache'; then fail "assets must stay cacheable"; fi
get /api/orders
has 'api uri=/orders' || fail "/api must reach the API without its prefix"
if has 'x-frame-options'; then fail "the API sets its own headers, so nginx must not add them"; fi
get /api/orders "" "$ORIGIN_PROBE"
if has 'x-origin-check'; then fail "the check must be silent while it is off"; fi

get /health
has 'api uri=/health' || fail "/health must reach the API"
for path in /health/ /healthy /health/orders; do
  get "$path"
  has 'the page' || fail "only /health itself may reach the API, not $path"
done

use report
for probe in "" 0 "${ORIGIN_PROBE}0"; do
  get /api/orders "$ORIGIN_SECRET" "$probe"
  if has 'x-origin-check'; then fail "only the deploy script may see what the check found"; fi
done
get /api/orders "" "$ORIGIN_PROBE"
[[ "$status" == 200 ]] && has 'x-origin-check: fail' || fail "a missing secret must be reported, not refused"
get /api/orders "$ORIGIN_SECRET" "$ORIGIN_PROBE"
[[ "$status" == 200 ]] && has 'x-origin-check: pass' || fail "the right secret must be reported"
has 'secret=[] probe=[]' || fail "neither value may reach the API"

use enforce
for path in / /index.html /theme.js /pos/order /assets/app.js /api/orders; do
  get "$path"
  [[ "$status" == 403 ]] || fail "$path must be refused without the secret"
  get "$path" "$(tr 'aB' 'Ab' <<<"$ORIGIN_SECRET")"
  [[ "$status" == 403 ]] || fail "$path must be refused when upper and lower case differ"
  get "$path" "${ORIGIN_SECRET}x"
  [[ "$status" == 403 ]] || fail "$path must be refused with a longer value"
  get "$path" "$ORIGIN_SECRET"
  [[ "$status" == 200 ]] || fail "$path must be served with the secret"
done
get /api/orders "$ORIGIN_SECRET"
if has 'x-origin-check'; then fail "an enforced check must not show itself either"; fi
get /health
[[ "$status" == 200 ]] || fail "the server's own health check must work without the secret"

use off
get /api/orders
[[ "$status" == 200 ]] || fail "turning the check off must accept everyone again"

echo "nginx configuration tests passed"
