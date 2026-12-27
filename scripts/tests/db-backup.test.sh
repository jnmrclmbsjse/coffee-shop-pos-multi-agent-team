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
  "login "*) cat >/dev/null; exit 0 ;;  # unread input breaks the sender's pipe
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
  "ssm get-parameter") echo value ;;
  "ecr get-login-password") echo password ;;
  "s3 cp")
    if [[ "$4" == s3://* ]]; then
      [[ "${UPLOAD_EXIT:-0}" == 0 ]] || exit "$UPLOAD_EXIT"
      printf '%s\n' "$4" >> "$UPLOADS"
    else
      mkdir -p "$(dirname "$4")"
      source_file="$REPO_ROOT/deploy/$(basename "$3")"
      [[ -f "$source_file" ]] || source_file="$REPO_ROOT/docker-compose.yml"
      cp "$source_file" "$4"
    fi
    ;;
esac
STUB
chmod +x "$sandbox/bin/docker" "$sandbox/bin/aws"

export PATH="$sandbox/bin:$PATH"
export APP_DIR="$sandbox/app" BACKUP_TMPDIR="$sandbox/tmp" UPLOADS="$sandbox/uploads"
export CALLS="$sandbox/calls" REPO_ROOT="$repo_root" EXPECT_UMASK=0077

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

# --- deploy, run against a copy whose absolute paths point into the sandbox ----

root="$sandbox/root"
sed -e "s#/opt/coffee-shop-pos#$root/opt#g" -e "s#/var/www/spa#$root/spa#g" \
  -e "s#/etc/systemd/system/#$root/systemd/#g" \
  "$repo_root/deploy/remote-deploy.sh" > "$sandbox/remote-deploy.sh"

for command in curl df; do printf '#!/usr/bin/env bash\n' > "$sandbox/bin/$command"; done
printf '#!/usr/bin/env bash\necho 0\n' > "$sandbox/bin/id"
printf '#!/usr/bin/env bash\necho "systemctl $*" >> "$CALLS"\n' > "$sandbox/bin/systemctl"
cat > "$sandbox/bin/install" <<'STUB'
#!/usr/bin/env bash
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
chmod +x "$sandbox/bin/"*

image="123456789012.dkr.ecr.ap-southeast-1.amazonaws.com/api:$(printf 'a%.0s' {1..40})"
deploy() {
  rm -rf "$root"
  mkdir -p "$root/systemd"
  : > "$CALLS"
  : > "$UPLOADS"
  APP_DIR="$root/opt" bash "$sandbox/remote-deploy.sh" "$@" >"$sandbox/out" 2>&1
}
call_line() { grep -nF -- "$1" "$CALLS" | head -1 | cut -d: -f1; }

deploy spa-bucket "$image" test-backups || { cat "$sandbox/out" >&2; fail "a normal deploy must succeed"; }
db_line="$(call_line 'compose up -d --wait --wait-timeout 180 db')"
dump_line="$(call_line 'pg_dump')"
timer_line="$(call_line 'systemctl enable --now coffee-shop-pos-backup.timer')"
migrate_line="$(call_line 'npm run db:migrate:deploy')"
[[ -n "$db_line" && -n "$dump_line" && -n "$timer_line" && -n "$migrate_line" ]] ||
  fail "a deploy must start the database, back up, schedule backups, and migrate"
((db_line < dump_line && dump_line < migrate_line && timer_line < migrate_line)) ||
  fail "a deploy must back up and schedule backups before it migrates"
grep -q '^s3://test-backups/pre-deploy/' "$UPLOADS" || fail "a deploy must upload a pre-deploy backup"
grep -qx 'BACKUPS_BUCKET=test-backups' "$root/opt/deploy/backup.env" ||
  fail "a deploy must tell the nightly service which bucket to use"

for failure in DUMP_EXIT READ_BACK_EXIT UPLOAD_EXIT; do
  if (export "$failure=1"; deploy spa-bucket "$image" test-backups); then
    fail "a failed backup must stop the deploy ($failure)"
  fi
  [[ -z "$(call_line 'npm run db:migrate:deploy')" ]] ||
    fail "a failed backup must stop the deploy before it migrates ($failure)"
done
if deploy spa-bucket "$image"; then fail "a deploy without a backups bucket must stop"; fi

# --- wiring the stubs cannot reach -------------------------------------------

grep -qxF 'ExecStart=/opt/coffee-shop-pos/deploy/backup-db.sh ${BACKUPS_BUCKET} nightly' \
  "$repo_root/deploy/coffee-shop-pos-backup.service" || fail "the service must take nightly backups"
workflow="$repo_root/.github/workflows/deploy.yml"
grep -qF -- '--arg backups "${{ vars.BACKUPS_BUCKET }}"' "$workflow" &&
  grep -qF '+ ($backups | @sh)' "$workflow" || fail "deploy.yml must pass the backups bucket"
for file in backup-db.sh coffee-shop-pos-backup.service coffee-shop-pos-backup.timer; do
  grep -qF "$file" "$workflow" || fail "deploy.yml must upload $file"
done

echo "Database backup tests passed"
