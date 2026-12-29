#!/usr/bin/env bash
# Runs the branch protection script with a stand-in for gh, so nothing is sent.
set -euo pipefail

repo_root="$(cd "$(dirname "$0")/../.." && pwd)"
workflow="$repo_root/.github/workflows/ci.yml"
sandbox="$(mktemp -d)"
trap 'rm -rf "$sandbox"' EXIT

fail() {
  printf 'FAIL: %s\n' "$1" >&2
  exit 1
}

cat > "$sandbox/gh" <<'GH'
#!/usr/bin/env bash
cat > "$SENT"
GH
chmod +x "$sandbox/gh"
export SENT="$sandbox/sent.json"

# required [check-names-csv]: the checks that would be required, one per line.
required() {
  PATH="$sandbox:$PATH" bash "$repo_root/scripts/setup/02-branch-protection.sh" owner/repo master "$@" >/dev/null
  jq -r '.required_status_checks.contexts[]' "$SENT"
}

[[ "$(required)" == "path-restriction-check
check
Browser checks (chromium)
Browser checks (webkit)" ]] || fail "the default checks must arrive whole, spaces and brackets included"

[[ "$(required 'one,Two words (three)')" == "one
Two words (three)" ]] || fail "given check names must replace the default ones"

# A required check that no job reports stops every merge.
grep -qF 'name: Browser checks (${{ matrix.browser }})' "$workflow" &&
  grep -qF 'browser: [chromium, webkit]' "$workflow" ||
  fail "ci.yml must report the browser checks under the required names"

echo "branch protection tests passed"
