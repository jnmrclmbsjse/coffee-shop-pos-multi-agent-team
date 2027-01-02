#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "$0")/../.." && pwd)"
sandbox="$(mktemp -d)"
trap 'rm -rf "$sandbox"' EXIT

fail() {
  printf 'FAIL: %s\n' "$1" >&2
  exit 1
}

step() { printf '{"op":"%s","urn":"urn:pulumi:prod::infra::%s::%s"}' "$1" "$2" "$3"; }
check() {
  local IFS=,
  printf '{"steps":[%s]}' "$*" > "$sandbox/plan.json"
  bash "$repo_root/scripts/ci/check-infra-plan.sh" "$sandbox/plan.json" >"$sandbox/out" 2>&1
}
server() { step "$1" aws:ec2/instance:Instance app-instance; }
policy() { step "$1" aws:iam/rolePolicy:RolePolicy github-deploy-policy; }

check "$(server same)" "$(policy update)" || fail "a plan that keeps the server must pass"
check "$(server update)" "$(policy replace)" "$(policy delete)" || fail "other resources may be replaced"
check "$(server same)" "$(step update aws:cloudfront/distribution:Distribution app-distribution)" ||
  fail "a plan that changes only CloudFront must pass"
for op in replace create-replacement delete-replaced delete discard-replaced something-new; do
  if check "$(server "$op")"; then fail "a plan with $op on the server must stop"; fi
done
grep -q 'app-instance' "$sandbox/out" || fail "a stopped plan must name the resource"
if check "$(server same)" "$(step delete aws:s3/bucketV2:BucketV2 db-backups)"; then
  fail "a plan that deletes the backups must stop"
fi
if check "$(server same)" "$(step replace aws:ec2/eip:Eip app-eip)"; then
  fail "a plan that replaces the address must stop"
fi
if check "$(policy same)"; then fail "a plan without the server must stop"; fi
if check; then fail "an empty plan must stop"; fi
echo 'not json' > "$sandbox/plan.json"
if bash "$repo_root/scripts/ci/check-infra-plan.sh" "$sandbox/plan.json" 2>/dev/null; then
  fail "a plan that cannot be read must stop"
fi

workflow="$repo_root/.github/workflows/infra.yml"
guard="$(grep -n 'check-infra-plan.sh' "$workflow" | head -1 | cut -d: -f1 || true)"
apply="$(grep -n 'command: \${{ inputs.action }}' "$workflow" | head -1 | cut -d: -f1 || true)"
[[ -n "$guard" && -n "$apply" ]] && ((guard < apply)) || fail "infra.yml must check the plan before it applies it"

account_check="$repo_root/scripts/ci/check-infra-account.sh"
first="arn:aws:iam::111111111111:role/infra-a"
second="arn:aws:iam::222222222222:role/infra-b"
bash "$account_check" "$first" "$first" >"$sandbox/out" 2>&1 || fail "the stack's own role must pass"
if bash "$account_check" "$first" "$second" >"$sandbox/out" 2>&1; then
  fail "a role from another account must stop"
fi
if grep -qE '[0-9]{12}' "$sandbox/out"; then fail "the log must not show an account number"; fi
if bash "$account_check" "" "$first" 2>/dev/null; then fail "a stack without a role must stop"; fi
if bash "$account_check" "$first" "" 2>/dev/null; then fail "a missing role must stop"; fi
account="$(grep -n 'check-infra-account.sh' "$workflow" | head -1 | cut -d: -f1 || true)"
[[ -n "$account" ]] && ((account < guard)) || fail "infra.yml must check the account before it makes a plan"
if grep -qE '(--stack|stack-name:) *prod' "$workflow"; then fail "infra.yml must use the chosen stack everywhere"; fi

# Without this flag the plan leaves out what stays the same, also the server.
grep -qE '^ *pulumi preview .*--show-sames .*--json' "$workflow" || fail "the checked plan must list unchanged resources"
versions="$(grep -A6 'uses: pulumi/actions@' "$workflow" | sed -n 's/^ *pulumi-version: *//p')"
[[ "$(grep -c . <<<"$versions")" == "$(grep -c 'uses: pulumi/actions@' "$workflow")" &&
  "$(sort -u <<<"$versions")" =~ ^3\.[0-9]+\.[0-9]+$ ]] || fail "every step must use the same fixed Pulumi version"

echo "Infrastructure plan tests passed"
