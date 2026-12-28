#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "$0")/../.." && pwd)"
sandbox="$(mktemp -d)"
trap 'rm -rf "$sandbox"' EXIT
mkdir -p "$sandbox/bin" "$sandbox/app" "$sandbox/tmp"

fail() {
  printf 'FAIL: %s\n' "$1" >&2
  exit 1
}

cat > "$sandbox/bin/docker" <<'STUB'
#!/usr/bin/env bash
echo "docker $*" >> "$CALLS"
case "$*" in
  "compose exec -T "*) ;;           # without -T a terminal corrupts the dump
  "compose exec "*) exit 98 ;;
  *) exit 0 ;;
esac
case "$*" in
  *pg_dump*)
    [[ "${EXPECT_UMASK:-}" == "" || "$(umask)" == "$EXPECT_UMASK" ]] || exit 97
    printf 'dump-bytes'
    exit "${DUMP_EXIT:-0}"
    ;;
  *--file=/dev/null*)
    cat >/dev/null
    exit "${READ_BACK_EXIT:-0}"
    ;;
  *--list*)
    cat >/dev/null
    printf '%s\n' "${DUMP_CONTENTS-1; 0 1 TABLE DATA public sales postgres}"
    ;;
  *) exit 99 ;;
esac
STUB
cat > "$sandbox/bin/aws" <<'STUB'
#!/usr/bin/env bash
echo "aws $*" >> "$CALLS"
case "$1 $2" in
  "s3api list-objects-v2")
    [[ "$*" == *"--prefix nightly/ "* ]] || exit 96
    printf '%b\n' "$KEYS"
    ;;
  "s3 cp")
    [[ "${UPLOAD_EXIT:-0}" == 0 ]] || exit "$UPLOAD_EXIT"
    printf '%s\n' "$4" >> "$UPLOADS"
    ;;
esac
STUB
chmod +x "$sandbox/bin/docker" "$sandbox/bin/aws"

export PATH="$sandbox/bin:$PATH"
export APP_DIR="$sandbox/app" BACKUP_TMPDIR="$sandbox/tmp" UPLOADS="$sandbox/uploads"
export CALLS="$sandbox/calls" EXPECT_UMASK=0077

backup() {
  : > "$UPLOADS"
  bash "$repo_root/deploy/backup-db.sh" "$@" >"$sandbox/out" 2>&1
}

expect_no_upload() {
  local reason="$1"
  shift
  if backup "$@"; then fail "$reason must exit non-zero"; fi
  [[ ! -s "$UPLOADS" ]] || fail "$reason must not upload anything"
  [[ -z "$(ls -A "$sandbox/tmp")" ]] || fail "$reason must not leave the dump on disk"
}

backup test-backups nightly || fail "a good nightly backup must succeed"
grep -Eq '^s3://test-backups/nightly/[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{6}Z[.]dump$' "$UPLOADS" ||
  fail "a nightly backup must upload under a dated nightly key"
[[ -z "$(ls -A "$sandbox/tmp")" ]] || fail "a good backup must not leave the dump on disk"

DUMP_CONTENTS="" backup test-backups pre-deploy ||
  fail "the first deploy must be able to back up an empty database"
grep -q '^s3://test-backups/pre-deploy/' "$UPLOADS" || fail "pre-deploy backups need their own prefix"

DUMP_EXIT=1 expect_no_upload "a failed pg_dump" test-backups nightly
READ_BACK_EXIT=1 expect_no_upload "an unreadable dump" test-backups nightly
DUMP_CONTENTS="" expect_no_upload "a nightly dump without sales" test-backups nightly
UPLOAD_EXIT=1 expect_no_upload "a failed upload" test-backups nightly
expect_no_upload "an unknown backup kind" test-backups weekly
expect_no_upload "an invalid bucket" "Bad Bucket" nightly
expect_no_upload "a missing bucket"

# --- freshness check ---------------------------------------------------------

check() {
  KEYS="$1" BACKUPS_BUCKET="${2-test-backups}" \
    bash "$repo_root/scripts/ci/check-latest-backup.sh" >"$sandbox/out" 2>&1
}

key_hours_ago() {
  python3 -c 'import datetime,sys
t=datetime.datetime.now(datetime.timezone.utc)-datetime.timedelta(hours=int(sys.argv[1]))
print(t.strftime("nightly/%Y-%m-%dT%H%M%SZ.dump"))' "$1"
}

check "$(key_hours_ago 51)\n$(key_hours_ago 3)\n$(key_hours_ago 27)" ||
  fail "a three-hour-old backup must pass, whatever the order of the list"
if check "$(key_hours_ago 51)\n$(key_hours_ago 27)"; then fail "a 27-hour-old backup must fail the check"; fi
if check "None"; then fail "an empty bucket must fail the check"; fi
if check "$(key_hours_ago 3)" ""; then fail "a missing bucket variable must fail the check"; fi

# --- wiring the stubs cannot reach -------------------------------------------

grep -qxF 'ExecStart=/opt/coffee-shop-pos/deploy/backup-db.sh ${BACKUPS_BUCKET} nightly' \
  "$repo_root/deploy/coffee-shop-pos-backup.service" || fail "the service must take nightly backups"
echo "Database backup tests passed"
