#!/usr/bin/env bash
# Runs deploy/remote-deploy.sh on the server through SSM and waits for it.
#
# The log of this workflow is public, so only the known progress lines are
# printed. The full output stays on the server (infra/DEPLOYMENT.md §7).
set -euo pipefail

: "${API_IMAGE:?}" "${SPA_BUCKET:?}" "${BACKUPS_BUCKET:?}" "${EC2_INSTANCE_ID:?}"
readonly ATTEMPTS="${ATTEMPTS:-90}"
readonly WAIT_SECONDS="${WAIT_SECONDS:-10}"
# A server that is off must not start this release when it comes back later.
readonly DELIVERY_SECONDS=120
readonly PUBLIC_LINES='^(deploy_step|deploy_failed_step|deploy_warning|running_version|api_image|remote_deployment)=[A-Za-z0-9._-]+$'

parameters="$(
  jq -n \
    --arg bucket "$SPA_BUCKET" \
    --arg image "$API_IMAGE" \
    --arg backups "$BACKUPS_BUCKET" \
    '{
      commands: [
        "set -euo pipefail",
        "install -d -o root -g root -m 0755 /opt/coffee-shop-pos/deploy",
        (
          "aws s3 cp "
          + ("s3://" + $bucket + "/deploy-config/remote-deploy.sh" | @sh)
          + " /opt/coffee-shop-pos/deploy/remote-deploy.sh --only-show-errors --no-cli-pager"
        ),
        "chmod 0755 /opt/coffee-shop-pos/deploy/remote-deploy.sh",
        (
          "/opt/coffee-shop-pos/deploy/remote-deploy.sh "
          + ($bucket | @sh)
          + " "
          + ($image | @sh)
          + " "
          + ($backups | @sh)
        )
      ]
    }'
)"

command_id="$(
  aws ssm send-command \
    --instance-ids "$EC2_INSTANCE_ID" \
    --document-name "AWS-RunShellScript" \
    --timeout-seconds "$DELIVERY_SECONDS" \
    --comment "coffee-shop-pos deploy ${API_IMAGE##*:}" \
    --parameters "$parameters" \
    --query "Command.CommandId" \
    --output text \
    --no-cli-pager
)"
echo "ssm_command=${command_id}"

invocation() {
  aws ssm get-command-invocation \
    --command-id "$command_id" \
    --instance-id "$EC2_INSTANCE_ID" \
    --query "$1" \
    --output text \
    --no-cli-pager
}

status="Pending"
for ((attempt = 1; attempt <= ATTEMPTS; attempt++)); do
  status="$(invocation Status 2>/dev/null || echo Pending)"
  echo "attempt=${attempt} status=${status}"
  case "$status" in
    Pending | InProgress | Delayed) sleep "$WAIT_SECONDS" ;;
    *) break ;;
  esac
done

output="$(invocation StandardOutputContent || true)"
grep -E "$PUBLIC_LINES" <<<"$output" || true

while IFS= read -r warning; do
  echo "::warning::Server deploy: ${warning#deploy_warning=}"
done < <(grep -E '^deploy_warning=[A-Za-z0-9._-]+$' <<<"$output" || true)

if grep -qx 'deploy_warning=read-server-log' <<<"$output"; then
  echo "needs_attention=true" >> "${GITHUB_OUTPUT:-/dev/null}"
fi

case "$status" in
  Pending | InProgress | Delayed)
    echo "ERROR: The server is still deploying. Do not start another deploy until it ends." >&2
    echo "It has ended when the newest log on the server says remote_deployment=passed or deploy_failed_step=. How to read it: infra/DEPLOYMENT.md §7." >&2
    exit 1
    ;;
esac

if [[ "$status" != "Success" ]] || ! grep -qx 'remote_deployment=passed' <<<"$output"; then
  echo "ERROR: The server deploy ended with status ${status}." >&2
  running="$(sed -n 's/^running_version=\([a-z0-9]*\)$/\1/p' <<<"$output" | tail -1)"
  case "$running" in
    "") ;;
    none)
      echo "ERROR: The shop is down now: neither the new version nor the one before it starts. Go back to the last good version now: infra/DEPLOYMENT.md §7." >&2
      ;;
    *) echo "The new version did not start. Version ${running} is running again, with its own website and the settings and secrets from before this deploy." >&2 ;;
  esac
  echo "The full output is in the newest file in /opt/coffee-shop-pos/logs on the server." >&2
  exit 1
fi

echo "ssm_deployment=passed"
