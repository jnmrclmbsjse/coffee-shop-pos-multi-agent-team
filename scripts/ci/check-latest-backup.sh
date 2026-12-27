#!/usr/bin/env bash
# Exits non-zero unless the newest nightly backup is recent. See
# .github/workflows/backup-check.yml.
set -euo pipefail

: "${BACKUPS_BUCKET:?Set the BACKUPS_BUCKET repository variable (backupsBucketName output)}"
readonly MAX_AGE_HOURS=26

# Keys carry a UTC timestamp, so the last key in name order is the newest.
keys="$(
  aws s3api list-objects-v2 \
    --bucket "$BACKUPS_BUCKET" \
    --prefix "nightly/" \
    --query "Contents[].[Key]" \
    --output text \
    --no-cli-pager
)"
newest_key="$(sort <<<"$keys" | tail -1)"

if [[ ! "$newest_key" =~ ^nightly/([0-9]{4}-[0-9]{2}-[0-9]{2})T([0-9]{2})([0-9]{2})([0-9]{2})Z\.dump$ ]]; then
  echo "ERROR: No nightly backup was found." >&2
  exit 1
fi

age_hours="$(
  python3 - "${BASH_REMATCH[1]}T${BASH_REMATCH[2]}:${BASH_REMATCH[3]}:${BASH_REMATCH[4]}+00:00" <<'PY'
import datetime, sys
taken = datetime.datetime.fromisoformat(sys.argv[1])
now = datetime.datetime.now(datetime.timezone.utc)
print(int((now - taken).total_seconds() // 3600))
PY
)"

echo "newest_nightly_backup_age_hours=${age_hours}"

if ((age_hours >= MAX_AGE_HOURS)); then
  echo "ERROR: The newest nightly backup is older than ${MAX_AGE_HOURS} hours." >&2
  exit 1
fi
