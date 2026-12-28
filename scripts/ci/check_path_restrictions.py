#!/usr/bin/env python3
"""
Fails if a PR author with a restricted entry in .github/agent-access.json
touches any file outside their allowed path prefixes.

Usage: check_path_restrictions.py <pr-author-login> <base-sha> <head-sha>
Environment: TARGET_BRANCH and DEFAULT_BRANCH, the branch the PR targets and the
one its files are compared with. A restricted author may only target the default.
Exit 0 = pass (or role unrestricted), 1 = violation found, 2 = cannot check.

The workflow runs this file, with the config beside it, from the default branch.
"""
import json
import os
import subprocess
import sys
import pathlib

CONFIG_PATH = pathlib.Path(__file__).resolve().parents[2] / ".github" / "agent-access.json"


def main() -> int:
    if len(sys.argv) != 4:
        print("Usage: check_path_restrictions.py <pr-author-login> <base-sha> <head-sha>")
        return 2

    actor, base_sha, head_sha = sys.argv[1], sys.argv[2], sys.argv[3]

    if not CONFIG_PATH.exists():
        print(f"ERROR: No config at {CONFIG_PATH}, so nothing can be checked.")
        return 2

    config = json.loads(CONFIG_PATH.read_text())
    allowed_prefixes = config.get(actor)

    if allowed_prefixes is None:
        print(f"'{actor}' has no entry in agent-access.json — unrestricted, passing.")
        return 0

    target, default = os.environ.get("TARGET_BRANCH"), os.environ.get("DEFAULT_BRANCH")

    if not target or not default:
        print("ERROR: Set TARGET_BRANCH and DEFAULT_BRANCH, so the target can be checked.")
        return 2

    if target != default:
        print(f"BLOCKED: '{actor}' may only open pull requests to {default}, not to {target}.")
        return 1

    diff = subprocess.run(
        # Without --no-renames a moved file shows only its new path.
        ["git", "diff", "--name-only", "--no-renames", f"{base_sha}...{head_sha}"],
        capture_output=True, text=True, check=True,
    ).stdout.splitlines()

    violations = [
        f for f in diff
        if not any(f.startswith(prefix) for prefix in allowed_prefixes)
    ]

    if violations:
        print(f"BLOCKED: '{actor}' is restricted to {allowed_prefixes} but this PR touches:")
        for v in violations:
            print(f"  - {v}")
        return 1

    print(f"OK: all {len(diff)} changed file(s) fall within {actor}'s allowed paths {allowed_prefixes}.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
