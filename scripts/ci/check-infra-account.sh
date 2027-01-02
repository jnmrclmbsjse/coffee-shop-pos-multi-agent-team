#!/usr/bin/env bash
# Exits non-zero unless the Infra role that the workflow signs in with is the one
# that the chosen stack created. Otherwise a run could build one account's stack
# in the other account. It prints neither role: the log is public.
set -euo pipefail

readonly USAGE="Usage: check-infra-account.sh <role-of-the-stack> <role-in-use>"
readonly ROLE_OF_STACK="${1:?$USAGE}"
readonly ROLE_IN_USE="${2:?$USAGE}"

if [[ "$ROLE_OF_STACK" != "$ROLE_IN_USE" ]]; then
  echo "ERROR: AWS_INFRA_ROLE_ARN belongs to another AWS account than this stack. Nothing was changed. Choose the other stack, or correct the secret." >&2
  exit 1
fi

echo "infra_account=matches-the-stack"
