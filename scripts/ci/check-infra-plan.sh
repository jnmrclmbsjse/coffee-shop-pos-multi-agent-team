#!/usr/bin/env bash
# Reads `pulumi preview --json` and exits non-zero when the plan would delete or
# replace something that holds the shop's data or its address. The plan itself
# is not printed, except for the names of those resources.
set -euo pipefail

readonly PLAN="${1:?Usage: check-infra-plan.sh <preview.json>}"

# The operation names are in the Pulumi SDK as OpType. Anything that is not on
# this list counts as dangerous, so a new kind of operation stops the run.
summary="$(
  jq -r '
    ["same", "create", "update", "read", "refresh"] as $safe
    | ["aws:ec2/instance:Instance", "aws:ec2/eip:Eip", "aws:s3/bucketV2:BucketV2"] as $kept
    | if (.steps | type) != "array" or (.steps | length) == 0 then error("no steps") else .steps[] end
    | (.urn | split("::")) as $urn
    | ($urn[2] | split("$") | last) as $type
    | select($type as $t | $kept | index($t))
    | "\(if .op as $op | $safe | index($op) then "keep" else "STOP" end) \(.op) \($urn[3])"
  ' "$PLAN"
)" || {
  echo "ERROR: The plan could not be read." >&2
  exit 1
}

if grep '^STOP ' <<<"$summary" >&2; then
  echo "ERROR: This plan deletes or replaces a protected resource. Nothing was changed. See infra/DEPLOYMENT.md §7." >&2
  exit 1
fi

if ! grep -q ' app-instance$' <<<"$summary"; then
  echo "ERROR: The plan does not mention the server, so it cannot be trusted." >&2
  exit 1
fi

echo "infra_plan=keeps-server-and-data"
