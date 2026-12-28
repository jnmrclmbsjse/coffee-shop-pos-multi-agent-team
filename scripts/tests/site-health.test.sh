#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "$0")/../.." && pwd)"
sandbox="$(mktemp -d)"
trap 'rm -rf "$sandbox"' EXIT

fail() {
  printf 'FAIL: %s\n' "$1" >&2
  exit 1
}

# Each call takes the next line of $ANSWERS. "down" is a failed request.
cat > "$sandbox/curl" <<'STUB'
#!/usr/bin/env bash
echo "$*" >> "$CALLS"
answer="$(sed -n "$(wc -l < "$CALLS" | tr -d ' ')p" "$ANSWERS")"
[[ "$answer" != "down" ]] || exit 22
printf '%s' "$answer"
STUB
chmod +x "$sandbox/curl"
export PATH="$sandbox:$PATH" CALLS="$sandbox/calls" ANSWERS="$sandbox/answers"

check() {
  : > "$CALLS"
  printf '%s\n' "$@" > "$ANSWERS"
  ATTEMPTS=3 WAIT_SECONDS=0 SITE_URL="${SITE_URL-https://shop.example}" \
    bash "$repo_root/scripts/ci/check-site-health.sh" >"$sandbox/out" 2>&1
}

healthy='{"status":"ok","attention":false}'

check "$healthy" || fail "a healthy site must pass"
grep -q 'https://shop.example/api/health$' "$CALLS" || fail "the check must use the uncached API address"
check '{"status":"ok"}' || fail "a release without the attention field must pass"
check down '<html>' "$healthy" || fail "a site that recovers must pass"
if check down down down "$healthy"; then fail "a site that stays down must fail"; fi
if check '<html>' '<html>' '<html>'; then fail "a page that is not the health answer must fail"; fi
if check '{"status":"ok","attention":true}'; then fail "a server that asks for the owner must fail"; fi
if grep -qi 'disk' "$sandbox/out"; then fail "the public log must not say why"; fi
if SITE_URL="" check "$healthy"; then fail "a missing site address must fail"; fi

echo "Site health tests passed"
