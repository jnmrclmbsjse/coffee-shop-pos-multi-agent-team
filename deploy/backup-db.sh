#!/usr/bin/env bash
#
# Dumps the production database and uploads it to the backups bucket.
# Runs nightly from coffee-shop-pos-backup.timer and from remote-deploy.sh
# before every migration. Exits non-zero unless a dump that reads back in full
# was uploaded. Restore steps: infra/DEPLOYMENT.md §7.

set -Eeuo pipefail

readonly USAGE="Usage: backup-db.sh <backups-bucket> <nightly|pre-deploy>"
readonly BACKUPS_BUCKET="${1:?$USAGE}"
readonly BACKUP_KIND="${2:?$USAGE}"
readonly APP_DIR="${APP_DIR:-/opt/coffee-shop-pos}"

if [[ ! "$BACKUPS_BUCKET" =~ ^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$ ]]; then
  echo "ERROR: Invalid backups bucket name." >&2
  exit 1
fi

case "$BACKUP_KIND" in
  nightly | pre-deploy) ;;
  *)
    echo "ERROR: $USAGE" >&2
    exit 1
    ;;
esac

umask 077

# /var/tmp is on disk; /tmp is memory-backed on Amazon Linux 2023.
WORK_DIR="$(mktemp -d "${BACKUP_TMPDIR:-/var/tmp}/coffee-shop-pos-backup.XXXXXX")"
readonly WORK_DIR
trap 'rm -rf "$WORK_DIR"' EXIT

readonly DUMP_FILE="${WORK_DIR}/database.dump"
readonly CONTENTS_FILE="${WORK_DIR}/contents.txt"

cd "$APP_DIR"

if ! docker compose exec -T db sh -c \
  'pg_dump --format=custom --username="$POSTGRES_USER" --dbname="$POSTGRES_DB"' \
  > "$DUMP_FILE"; then
  echo "ERROR: pg_dump failed. Nothing was uploaded." >&2
  exit 1
fi

# Reading every table back catches a dump that was cut short.
if ! docker compose exec -T db pg_restore --file=/dev/null < "$DUMP_FILE"; then
  echo "ERROR: The dump cannot be read back. Nothing was uploaded." >&2
  exit 1
fi

docker compose exec -T db pg_restore --list < "$DUMP_FILE" > "$CONTENTS_FILE"

# Only the first deploy may find a database without tables.
if [[ "$BACKUP_KIND" == "nightly" ]] &&
  ! grep -q "TABLE DATA public sales " "$CONTENTS_FILE"; then
  echo "ERROR: The dump holds no sales table. Nothing was uploaded." >&2
  exit 1
fi

BACKUP_KEY="${BACKUP_KIND}/$(date -u +%Y-%m-%dT%H%M%SZ).dump"
readonly BACKUP_KEY

if ! aws s3 cp \
  "$DUMP_FILE" \
  "s3://${BACKUPS_BUCKET}/${BACKUP_KEY}" \
  --only-show-errors \
  --no-cli-pager; then
  echo "ERROR: The backup upload failed." >&2
  exit 1
fi

echo "database_backup=${BACKUP_KEY}"
echo "database_backup_bytes=$(wc -c < "$DUMP_FILE" | tr -d ' ')"
