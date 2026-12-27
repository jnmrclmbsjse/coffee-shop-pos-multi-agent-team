#!/usr/bin/env bash
# poll.sh [role ...] — watch the GitHub board and dispatch agents.
#
#   ./scripts/poll.sh dev                 # Dev only
#   ./scripts/poll.sh dev qa tech-lead    # everything
#   DRY_RUN=1 ./scripts/poll.sh dev       # show what WOULD dispatch
#
# GUARDS (all overridable by env):
#   POLL_INTERVAL=60        seconds between cycles
#   MAX_ATTEMPTS=2          consecutive failures for one issue before escalating
#   MAX_DISPATCHES=6        TOTAL dispatches for one issue before cycle-stop
#   DISPATCH_TIMEOUT=1800   seconds a single agent run may take (0 = no limit)
#   MAX_SESSION_HOURS=8     total poller runtime before graceful stop
#   MAX_PER_HOUR=20         dispatches per rolling hour across all roles
#
# KILL SWITCH: `touch .poll-stop` — stops after the current dispatch finishes.
#              Remove the file before starting again.
#              The scripts set it themselves when they find content on the board
#              from outside TRUSTED_GH_LOGINS (see _common.sh).
set -uo pipefail   # deliberately no -e: a failed dispatch must not kill the loop

cd "$(dirname "$0")/.." || exit 1
source "scripts/_common.sh"

POLL_INTERVAL="${POLL_INTERVAL:-60}"
MAX_ATTEMPTS="${MAX_ATTEMPTS:-2}"
MAX_DISPATCHES="${MAX_DISPATCHES:-6}"
DISPATCH_TIMEOUT="${DISPATCH_TIMEOUT:-3600}"
MAX_SESSION_HOURS="${MAX_SESSION_HOURS:-8}"
MAX_PER_HOUR="${MAX_PER_HOUR:-20}"
DISCOVERY_COOLDOWN="${DISCOVERY_COOLDOWN:-14400}"   # 4h between discovery runs
DRY_RUN="${DRY_RUN:-0}"

LOG_DIR="logs"; STATE_DIR=".poll-state"; STOP_FILE="$POLL_STOP_FILE"
export POLL_STOP_FILE   # nested scripts must set this poller's switch
mkdir -p "$LOG_DIR" "$STATE_DIR"
SESSION_START=$(date +%s)
RATE_LOG="$STATE_DIR/dispatch-times"

ROLES=("${@:-dev}")

# macOS ships no `timeout`; coreutils provides `gtimeout`.
TIMEOUT_BIN=""
command -v timeout  >/dev/null 2>&1 && TIMEOUT_BIN="timeout"
[[ -z "$TIMEOUT_BIN" ]] && command -v gtimeout >/dev/null 2>&1 && TIMEOUT_BIN="gtimeout"

label_for()  { case "$1" in dev) echo agent:dev;; qa) echo agent:qa;; tech-lead) echo agent:tech-lead;; po) echo agent:po;; deploy) echo agent:deploy;; esac; }
script_for() { case "$1" in dev) echo scripts/dev-pickup.sh;; qa) echo scripts/qa-test.sh;; tech-lead) echo scripts/techlead-review.sh;; prepare) echo scripts/po-prepare.sh;; po) echo scripts/po-clarify.sh;; deploy) echo scripts/deploy.sh;; esac; }
single_for() { case "$1" in dev|qa|prepare|deploy) echo 1;; tech-lead|po) echo 0;; esac; }

# ---------- atomic lock ----------
acquire_lock() {
  # split assignments — bash expands the whole `local` line before assigning
  local role="$1"
  local lockdir="$STATE_DIR/$role.lock"
  if mkdir "$lockdir" 2>/dev/null; then echo $$ > "$lockdir/pid"; return 0; fi
  local pid; pid="$(cat "$lockdir/pid" 2>/dev/null || echo "")"
  if [[ -n "$pid" ]] && ! kill -0 "$pid" 2>/dev/null; then
    echo "    [lock] clearing stale $role lock (pid $pid gone)"
    rm -rf "$lockdir"
    mkdir "$lockdir" 2>/dev/null && { echo $$ > "$lockdir/pid"; return 0; }
  fi
  return 1
}
release_lock() { rm -rf "$STATE_DIR/$1.lock"; }

cleanup() { echo; echo "Stopping. Releasing locks…"; for r in "${ROLES[@]}"; do release_lock "$r"; done; exit 0; }
trap cleanup INT TERM

# ---------- counters (files, not arrays — macOS bash 3.2 has no `declare -A`) ----------
_get() { cat "$STATE_DIR/$1" 2>/dev/null || echo 0; }
_bump() { echo $(( $(_get "$1") + 1 )) > "$STATE_DIR/$1"; }

attempts_of()   { _get "attempts-$1"; }      # consecutive failures, reset on success
dispatches_of() { _get "dispatches-$1"; }    # TOTAL dispatches ever — cycle detection

# ---------- rate limit: dispatches in the last rolling hour ----------
rate_ok() {
  local now cutoff count
  now=$(date +%s); cutoff=$(( now - 3600 ))
  [[ -f "$RATE_LOG" ]] || return 0
  # keep only recent entries, then count
  awk -v c="$cutoff" '$1 > c' "$RATE_LOG" > "$RATE_LOG.tmp" 2>/dev/null && mv "$RATE_LOG.tmp" "$RATE_LOG"
  count=$(wc -l < "$RATE_LOG" | tr -d ' ')
  (( count < MAX_PER_HOUR ))
}
rate_record() { date +%s >> "$RATE_LOG"; }

# ---------- guards checked each cycle ----------
should_stop() {
  if [[ -f "$STOP_FILE" ]]; then
    echo "!! kill switch ($STOP_FILE) present — stopping."
    return 0
  fi
  local elapsed_h=$(( ( $(date +%s) - SESSION_START ) / 3600 ))
  if (( MAX_SESSION_HOURS > 0 && elapsed_h >= MAX_SESSION_HOURS )); then
    echo "!! session budget reached (${MAX_SESSION_HOURS}h) — stopping."
    return 0
  fi
  return 1
}

# ---------- failure classification ----------
# ENVIRONMENTAL: permissions, missing config, API rejections. Retrying cannot
#   help — and worse, an agent that hits a permission wall may hunt for other
#   credentials on the machine and route AROUND the boundary (observed once
#   already). These queue immediately, never retry.
# LOGIC: tests failed, review rejected, build broken. One retry with the failure
#   reason injected as an issue comment, then queue.
# Unrecognised failures default to ENVIRONMENTAL — the safer bias: a needless
# queue entry costs you one glance; a needless retry costs tokens and may
# trigger the route-around behaviour above.
classify_failure() {
  local log="$1"
  if grep -qiE 'not accessible|permission|unauthoriz|forbidden|\b40[13]\b|authentication|denied|not allowed for this repository|GraphQL: Resource|command not found|no such file|rate limit|could not resolve host|label .* not found|reserved value' "$log" 2>/dev/null; then
    echo environmental; return
  fi
  if grep -qiE 'test.*fail|failing test|assertion|build failed|compilation error|type error|lint error|changes requested' "$log" 2>/dev/null; then
    echo logic; return
  fi
  echo environmental
}

# ---------- morning queue: one digest issue per day ----------
queue_issue_number() {
  local title="Escalations — $(date +%Y-%m-%d)" num
  num="$(gh issue list --state open --label escalation-digest --limit 20 \
        --json number,title -q "[.[] | select(.title==\"$title\") | .number] | first" 2>/dev/null)"
  if [[ -z "$num" || "$num" == "null" ]]; then
    gh label create escalation-digest --color ededed \
      --description "Daily digest of overnight escalations" --force >/dev/null 2>&1
    num="$(gh issue create --title "$title" --label escalation-digest \
      --body "Escalations for $(date +%Y-%m-%d). Each entry links the issue and its log." \
      2>/dev/null | grep -oE '[0-9]+$')"
  fi
  echo "$num"
}

queue_escalation() {
  local issue="$1" why="$2" log="$3" kind="$4" digest
  digest="$(queue_issue_number)"
  [[ -z "$digest" ]] && { echo "    !! could not create/find digest issue"; return; }
  gh issue comment "$digest" --body "**#${issue}** — \`${kind}\`
${why}
Log: \`${log}\`" >/dev/null 2>&1
  echo "    → queued on digest #$digest"
}

escalate() {
  local issue="$1" why="$2" log="${3:-}" kind="${4:-unclassified}"
  echo "    !! escalating #$issue — $why"
  gh issue edit "$issue" --add-label agent:human >/dev/null 2>&1
  gh issue comment "$issue" --body "Poller escalation (\`$kind\`): $why. Needs a human." >/dev/null 2>&1
  [[ -n "$log" ]] && queue_escalation "$issue" "$why" "$log" "$kind"
  rm -f "$STATE_DIR/attempts-$issue"
}

# ---------- dependency gate (dev lane) ----------
# A dev task carries a "Blocked By" issue-form section in its body, written by
# po-prepare. The poller has NO dependency gate of its own: poll_role filters
# only the `blocked` LABEL, which nothing applies automatically. So a dev task
# whose prerequisite has not merged yet is still dispatched — the dev agent
# correctly refuses and exits 0, but each no-op pickup counts toward
# MAX_DISPATCHES, and after 6 cycles the cycle-detector escalates it to
# agent:human as a false "loop". The prerequisite then merges minutes later and
# the task is stuck forever, because agent:human is filtered out. This is
# exactly how #130 died: 5 no-op pickups while blocked by #128, escalated as a
# loop at 03:05, then #128 merged (PR #136) at 03:17 — 12 minutes too late.
#
# Fix: resolve the "Blocked By" section live and skip the task entirely while ANY
# referenced issue is still OPEN — no dispatch, no counter bump, no escalation.
# When the blocker closes, the task flows on its own next cycle. Only the
# issue-form section (or the legacy inline `Blocked By:` form) is read, not
# unrelated prose #refs. Echoes the still-open blockers (empty when clear or
# when the body has no Blocked By section).
open_blockers() {
  local issue="$1" body refs n out=""
  body="$(gh issue view "$issue" --json body -q .body 2>/dev/null)" || return 0
  refs="$(blocked_by_issue_numbers "$body")"
  [[ -z "$refs" ]] && return 0
  for n in $refs; do
    [[ "$(gh issue view "$n" --json state -q .state 2>/dev/null)" == "OPEN" ]] \
      && out="$out #$n"
  done
  printf '%s' "${out# }"
}

dispatch() {
  local role="$1" issue="$2"
  # Honor the kill switch mid-cycle. It may have been set manually, or by the
  # AUTH_EXPIRED branch below on a prior issue this same cycle — without this a
  # single dead-OAuth session would fail every remaining Claude dispatch in the
  # cycle before the top-of-loop should_stop check ever runs.
  [[ -f "$STOP_FILE" ]] && return 0
  local script ts log
  script="$(script_for "$role")"
  ts="$(date +%Y%m%d-%H%M%S)"
  log="$LOG_DIR/${role}-${issue}-${ts}.log"

  if [[ "$DRY_RUN" == "1" ]]; then
    echo "    [dry-run] would run: $script $issue"
    return 0
  fi

  _bump "dispatches-$issue"
  rate_record
  echo "    → $script $issue  (log: $log)"

  local rc
  if [[ -n "$TIMEOUT_BIN" && "$DISPATCH_TIMEOUT" != "0" ]]; then
    "$TIMEOUT_BIN" "$DISPATCH_TIMEOUT" "$script" "$issue" >"$log" 2>&1; rc=$?
  else
    "$script" "$issue" >"$log" 2>&1; rc=$?
  fi

  if (( rc == 0 )); then
    echo "    ✓ #$issue completed"
    rm -f "$STATE_DIR/attempts-$issue"
  elif (( rc == 124 )); then
    echo "    ✗ #$issue TIMED OUT after ${DISPATCH_TIMEOUT}s"
    escalate "$issue" "agent run exceeded ${DISPATCH_TIMEOUT}s" "$log" "timeout"
  elif (( rc == UNTRUSTED_BOARD_RC )); then
    # Outside content on the board, not this issue's fault. Undo the dispatch
    # count; the wrapper has already set the kill switch.
    echo "    ‼ #$issue: UNTRUSTED_BOARD: refused to start. See $log"
    echo "$(( $(dispatches_of "$issue") - 1 ))" > "$STATE_DIR/dispatches-$issue"
  elif (( rc == 3 )) || grep -qiE 'AUTH_EXPIRED|Failed to authenticate|OAuth session expired' "$log" 2>/dev/null; then
    # MACHINE-LEVEL auth failure (dead Claude OAuth) — NOT this issue's fault.
    # require_claude_auth (rc 3) catches an already-dead session before the run;
    # the grep also catches a session that expires mid-run. Every Claude
    # dispatch will fail identically, so do NOT escalate or label the issue.
    # Roll back this issue's dispatch counter (it was bumped pre-run above) and
    # halt the whole poller with a loud banner; a human must /login and clear
    # the kill switch before resuming.
    echo "    ‼ #$issue — AUTH_EXPIRED: Claude Code OAuth session is dead (not an issue defect)."
    echo "$(( $(dispatches_of "$issue") - 1 ))" > "$STATE_DIR/dispatches-$issue"
    echo "    ‼ HALTING poller. Fix: run 'claude' → /login, then 'rm -f $STOP_FILE' and restart."
    touch "$STOP_FILE"
  else
    local kind; kind="$(classify_failure "$log")"
    if [[ "$kind" == "environmental" ]]; then
      echo "    ✗ #$issue failed (environmental) — not retrying"
      escalate "$issue" "environmental failure — retrying cannot fix this" "$log" "environmental"
    else
      _bump "attempts-$issue"
      local n; n="$(attempts_of "$issue")"
      echo "    ✗ #$issue failed (logic, attempt $n/$MAX_ATTEMPTS) — see $log"
      if (( n >= MAX_ATTEMPTS )); then
        escalate "$issue" "failed $n times after retry" "$log" "logic"
      else
        # feed the failure back so the retry has context (agents read issue comments)
        gh issue comment "$issue" --body "Automated retry context — the previous run failed. Last 25 lines:

\`\`\`
$(tail -25 "$log" 2>/dev/null)
\`\`\`
Address this specifically rather than repeating the same approach." >/dev/null 2>&1
        echo "    ↻ failure context posted to #$issue; will retry next cycle"
      fi
    fi
  fi
}

# ---------- prepare lane ----------
# Bridges intake -> convergence. Without this, a story created by po-intake (or
# by the discovery agent calling it) sits forever: no agent:* label means no
# other lane claims it, and backlog_empty() correctly reports "not empty", so
# discovery stops too. The pipeline deadlocks at exactly this seam.
story_prepared() {
  # A story is CONVERGED only when po-prepare has finished ALL of Step 1-4 and
  # flipped the gate. Key on the TERMINAL marker `prepared:done`, which po-prepare
  # writes as the very last action of Step 4 (see prompts/po-prepare.md) — after
  # dev tasks are labeled agent:dev. Do NOT key on any per-step marker:
  #   - feasibility:done proves only Step 1 ran; a story that dies at Step 3
  #     (design) carries it yet is not prepared (was the #108 strand).
  #   - design:done proves only Step 3 ran; a story whose Step 4 crashes after
  #     design (e.g. dispatch timeout mid-gate-flip) carries all three step
  #     markers but its dev tasks were never labeled — dev never picks it up.
  # Only prepared:done means "gate flipped, dev tasks ready". Keying on it makes
  # the poller's notion of done EQUAL po-prepare's, closing the whole class.
  #
  # Match the REAL marker only — the `<!-- ... -->` HTML comment — never a prose
  # mention. An OD-PREPARE:error comment can quote a marker name in backticks;
  # requiring the opening delimiter stops a backtick-quoted mention from
  # false-positiving (see memory: poller-marker-false-positive).
  gh issue view "$1" --json comments -q '[.comments[].body] | join(" ")' 2>/dev/null \
    | grep -q '<!-- OD-PREPARE:prepared:done'
}

poll_prepare() {
  local candidates story
  # open stories that are not already escalated, ADR-blocked, or mid-clarification
  candidates="$(gh issue list --state open --label type:story --limit 50 \
      --json number,labels \
      -q '[ .[] | select( (.labels|map(.name)) as $l
              | ($l|index("agent:human")|not)
              and ($l|index("blocked-on-adr")|not)
              and ($l|index("needs-clarification")|not) )
            | .number ] | .[]' 2>/dev/null)"
  [[ -z "$candidates" ]] && return 0

  while read -r story; do
    [[ -z "$story" ]] && continue
    story_prepared "$story" && continue          # already converged
    (( $(attempts_of "$story") >= MAX_ATTEMPTS )) && continue
    if (( $(dispatches_of "$story") >= MAX_DISPATCHES )); then
      escalate "$story" "prepared $(dispatches_of "$story") times without converging — likely a loop" "" "prepare"
      rm -f "$STATE_DIR/dispatches-$story"
      continue
    fi
    rate_ok || { echo "  [prepare] rate limit reached — pausing"; return 0; }

    # single-instance: po-prepare spawns sub-agents and is expensive
    if acquire_lock prepare; then
      echo "  [prepare] claimed story #$story"
      dispatch prepare "$story"
      release_lock prepare
      return 0
    else
      echo "  [prepare] busy — #$story waits"; return 0
    fi
  done <<< "$candidates"
}

# ---------- ADR lane ----------
# Stories blocked on an ADR carry `blocked-on-adr` and a marker:
#   <!-- OD-PREPARE:adr-pr:<n> -->
# There is no event mechanism locally, so the PR's own state is the trigger:
#   - merged            -> unblock the story and resume po-prepare
#   - closed unmerged   -> escalate (direction rejected)
#   - `adr-changes-requested` LABEL on the PR -> dispatch a Tech Lead revision.
# The label (not GitHub's reviewDecision) carries "please revise": ADR PRs are
# authored by the operator's own account, and GitHub forbids requesting changes
# on your own PR, so reviewDecision can never read CHANGES_REQUESTED here. The
# operator adds the label after leaving comments; the revise agent removes it
# when done, so the label's presence is also the freshness signal.
poll_adr() {
  local stories story pr state merged flag
  stories="$(gh issue list --state open --label blocked-on-adr --limit 50 \
             --json number -q '.[].number' 2>/dev/null)"
  [[ -z "$stories" ]] && return 0

  while read -r story; do
    [[ -z "$story" ]] && continue
    # The story before this one may have run for an hour; do not act on a marker
    # written since then.
    board_is_trusted || return 0
    pr="$(gh issue view "$story" --json comments \
          -q '[.comments[].body] | join(" ")' 2>/dev/null \
          | grep -oE 'OD-PREPARE:adr-pr:[0-9]+' | tail -1 | grep -oE '[0-9]+$')"
    if [[ -z "$pr" ]]; then
      echo "  [adr] #$story is blocked-on-adr but has no adr-pr marker"
      escalate "$story" "blocked-on-adr with no ADR PR marker — cannot track" "" "adr"
      gh issue edit "$story" --remove-label blocked-on-adr >/dev/null 2>&1
      continue
    fi

    state="$(gh pr view "$pr" --json state -q .state 2>/dev/null)"
    merged="$(gh pr view "$pr" --json mergedAt -q .mergedAt 2>/dev/null)"

    if [[ -n "$merged" && "$merged" != "null" ]]; then
      echo "  [adr] ADR PR #$pr merged — unblocking story #$story"
      [[ "$DRY_RUN" == "1" ]] && { echo "    [dry-run] would re-run po-prepare $story"; continue; }
      gh issue edit "$story" --remove-label blocked-on-adr >/dev/null 2>&1
      local ts log; ts="$(date +%Y%m%d-%H%M%S)"; log="$LOG_DIR/po-prepare-${story}-${ts}.log"
      echo "    → scripts/po-prepare.sh $story  (log: $log)"
      local rc1; scripts/po-prepare.sh "$story" >"$log" 2>&1; rc1=$?
      if (( rc1 == UNTRUSTED_BOARD_RC )); then
        # Put the label back, or this lane never picks the story up again.
        gh issue edit "$story" --add-label blocked-on-adr >/dev/null 2>&1
        echo "    ‼ #$story: UNTRUSTED_BOARD: refused to start. See $log"
        return 0
      fi
      (( rc1 == 0 )) && echo "    ✓ po-prepare resumed" || echo "    ✗ po-prepare failed: see $log"
      continue
    fi

    if [[ "$state" == "CLOSED" ]]; then
      echo "  [adr] ADR PR #$pr closed unmerged — story #$story needs a human"
      gh issue edit "$story" --remove-label blocked-on-adr >/dev/null 2>&1
      escalate "$story" "ADR PR #$pr was closed without merging — architecture direction rejected" "" "adr"
      continue
    fi

    # The `adr-changes-requested` label on the PR — not reviewDecision — is the
    # revise trigger (see lane comment above). The revise agent removes it when
    # done, so its presence means the Tech Lead has not yet responded; no
    # timestamp freshness check is needed.
    flag="$(gh pr view "$pr" --json labels -q '[.labels[].name] | index("adr-changes-requested")' 2>/dev/null)"
    if [[ -n "$flag" && "$flag" != "null" ]]; then
      # SAFETY CAP: this lane runs synchronously (no double-dispatch), but a
      # revise agent that keeps failing leaves the label in place and would
      # retry every cycle. Cap it like the other lanes.
      if (( $(attempts_of "$story") >= MAX_ATTEMPTS )); then
        local n; n="$(attempts_of "$story")"
        echo "  [adr] revision failed $n times on PR #$pr — escalating story #$story"
        [[ "$DRY_RUN" == "1" ]] && { echo "    [dry-run] would escalate #$story and drop the label"; continue; }
        escalate "$story" "ADR revision failed $n times — needs a human" "" "adr"
        # escalate resets the attempt counter, so drop the label too or the next
        # cycle would re-trigger from zero.
        gh pr edit "$pr" --remove-label adr-changes-requested >/dev/null 2>&1
        continue
      fi
      echo "  [adr] changes requested on PR #$pr — dispatching revision"
      [[ "$DRY_RUN" == "1" ]] && { echo "    [dry-run] would run: scripts/techlead-adr-revise.sh $story"; continue; }
      local ts2 log2 rc2; ts2="$(date +%Y%m%d-%H%M%S)"; log2="$LOG_DIR/adr-revise-${story}-${ts2}.log"
      echo "    → scripts/techlead-adr-revise.sh $story  (log: $log2)"
      scripts/techlead-adr-revise.sh "$story" >"$log2" 2>&1; rc2=$?
      if (( rc2 == 0 )); then
        echo "    ✓ revision pushed"
        rm -f "$STATE_DIR/attempts-$story"   # agent has cleared the label itself
      elif (( rc2 == UNTRUSTED_BOARD_RC )); then
        echo "    ‼ #$story: UNTRUSTED_BOARD: refused to start. See $log2"
        return 0
      elif (( rc2 == 3 )) || grep -qiE 'AUTH_EXPIRED|Failed to authenticate|OAuth session expired' "$log2" 2>/dev/null; then
        # MACHINE-LEVEL auth failure (dead Claude OAuth) — NOT this story's fault.
        # Do NOT bump the cap or escalate the innocent story; halt like dispatch()
        # does so a human can /login before anything gets misclassified.
        echo "    ‼ #$story — AUTH_EXPIRED: Claude Code OAuth session is dead (not an ADR defect)."
        echo "    ‼ HALTING poller. Fix: run 'claude' → /login, then 'rm -f $STOP_FILE' and restart."
        touch "$STOP_FILE"
        continue
      else
        _bump "attempts-$story"
        echo "    ✗ revision failed (attempt $(attempts_of "$story")/$MAX_ATTEMPTS) — see $log2"
      fi
    else
      echo "  [adr] PR #$pr awaiting human review"
    fi
  done <<< "$stories"
}

# ---------- discovery lane ----------
# Fires only when the team has genuinely run out of work.
# PREDICATE (adjust if this doesn't match your intent): no open dev/qa/bug
# tasks, and no story mid-flight (labeled agent:* or still In Preparation).
# Epics are excluded deliberately — they are permanent containers that never
# close, so counting them would mean the backlog is never "empty".
# Design tasks are excluded too: they are created and closed inside po-prepare
# and never sit waiting for pickup.
backlog_empty() {
  local tasks stories
  tasks="$(gh issue list --state open --limit 100 --json number,labels \
    -q '[ .[] | select( (.labels|map(.name)) as $l
            | ($l|index("type:dev-task")) or ($l|index("type:qa-task")) or ($l|index("type:bug")) )
          ] | length' 2>/dev/null)"
  [[ "${tasks:-0}" != "0" ]] && return 1

  stories="$(gh issue list --state open --limit 100 --label type:story --json number,labels \
    -q '[ .[] | select( (.labels|map(.name)) as $l
            | ($l|map(startswith("agent:"))|any) or ($l|index("needs-clarification")) )
          ] | length' 2>/dev/null)"
  [[ "${stories:-0}" != "0" ]] && return 1

  # UNPREPARED STORIES also count as backlog. Since story templates no longer
  # apply an agent:* label, a story created by po-intake but never po-prepare'd
  # is indistinguishable by labels from a finished one. Without this check,
  # discovery would keep filing new stories on top of unstarted ones.
  # A converged story carries the terminal prepared:done marker — see
  # story_prepared() for why the per-step markers are NOT sufficient proof.
  local s
  for s in $(gh issue list --state open --limit 100 --label type:story \
             --json number -q '.[].number' 2>/dev/null); do
    if ! gh issue view "$s" --json comments \
         -q '[.comments[].body] | join(" ")' 2>/dev/null \
         | grep -q '<!-- OD-PREPARE:prepared:done'; then   # real marker only; see story_prepared()
      return 1        # at least one story still needs preparing
    fi
  done
  return 0
}

poll_discovery() {
  local last now
  last="$(_get discovery-last)"
  now=$(date +%s)
  if (( now - last < DISCOVERY_COOLDOWN )); then return 0; fi
  if ! backlog_empty; then return 0; fi

  echo "  [discovery] backlog empty — exploring v1"

  if [[ "$DRY_RUN" == "1" ]]; then
    echo "    [dry-run] would run: scripts/discovery.sh"
    return 0                      # do NOT consume the cooldown on a dry run
  fi
  echo "$now" > "$STATE_DIR/discovery-last"
  local ts log; ts="$(date +%Y%m%d-%H%M%S)"; log="$LOG_DIR/discovery-${ts}.log"
  echo "    → scripts/discovery.sh  (log: $log)"
  if [[ -n "$TIMEOUT_BIN" && "$DISPATCH_TIMEOUT" != "0" ]]; then
    "$TIMEOUT_BIN" "$DISPATCH_TIMEOUT" scripts/discovery.sh >"$log" 2>&1
  else
    scripts/discovery.sh >"$log" 2>&1
  fi
  local rc=$?
  if (( rc == UNTRUSTED_BOARD_RC )); then
    echo "$last" > "$STATE_DIR/discovery-last"   # nothing ran; keep the cooldown
    echo "    ‼ discovery: UNTRUSTED_BOARD: refused to start. See $log"
    return 0
  fi
  (( rc == 0 )) && echo "    ✓ discovery completed" || echo "    ✗ discovery failed (rc=$rc) — see $log"
}

# NOTE: poll_role's filter excludes only `blocked` and `agent:human`. Issues in
# the `po` lane always carry `needs-clarification` as well — that is deliberate
# and must NOT be filtered out here, or clarification questions would never be
# answered.
poll_role() {
  local role="$1" label candidates single
  label="$(label_for "$role")"
  # A role missing from label_for/script_for is a WIRING BUG, not an empty lane.
  # Left unguarded, an empty label makes `gh issue list --label ""` return EVERY
  # open issue, and an empty script makes dispatch run `timeout N "" <issue>`,
  # whose "No such file" output classify_failure reads as `environmental` — so
  # every open issue gets escalated to agent:human in one cycle. Fail loudly.
  if [[ -z "$label" || -z "$(script_for "$role")" ]]; then
    echo "  [$role] NOT WIRED — missing label_for/script_for entry; skipping lane" >&2
    return 0
  fi
  candidates="$(gh issue list --state open --label "$label" \
      --json number,labels --limit 100 \
      -q '[ .[] | select( (.labels|map(.name)) as $l
              | ($l|index("blocked")|not) and ($l|index("agent:human")|not) )
            | .number ] | .[]' 2>/dev/null)"
  [[ -z "$candidates" ]] && return 0
  single="$(single_for "$role")"

  while read -r issue; do
    [[ -z "$issue" ]] && continue

    # Dependency gate: never dispatch a dev task whose "Blocked By" prerequisites
    # are still open. Checked BEFORE the cycle/attempt guards so a blocked task
    # stays completely inert — no dispatch, no counter bump, no false-loop
    # escalation (see open_blockers). QA/bug lanes are excluded: a QA task is
    # blocked by its parent story, which stays OPEN through QA by design, so
    # gating it on that would wrongly block QA forever.
    if [[ "$role" == "dev" ]]; then
      local blk; blk="$(open_blockers "$issue")"
      if [[ -n "$blk" ]]; then
        echo "  [$role] #$issue waiting on open blocker(s):$blk — skipping (no dispatch)"
        continue
      fi
    fi

    (( $(attempts_of "$issue") >= MAX_ATTEMPTS )) && continue

    # cycle detection: an issue dispatched many times is ping-ponging between roles
    if (( $(dispatches_of "$issue") >= MAX_DISPATCHES )); then
      escalate "$issue" "dispatched $(dispatches_of "$issue") times without resolving — likely a loop"
      rm -f "$STATE_DIR/dispatches-$issue"
      continue
    fi

    if ! rate_ok; then
      echo "  [$role] rate limit ($MAX_PER_HOUR/hr) reached — pausing dispatches"
      return 0
    fi

    if [[ "$single" == "1" ]]; then
      if acquire_lock "$role"; then
        echo "  [$role] claimed #$issue"
        dispatch "$role" "$issue"
        release_lock "$role"
        return 0                       # one at a time; re-poll fresh next cycle
      else
        echo "  [$role] busy — #$issue waits"; return 0
      fi
    else
      echo "  [$role] #$issue"
      dispatch "$role" "$issue"
    fi
  done <<< "$candidates"
}

# ---------- orphan detector ----------
# Every lane queries `gh issue list --state open`. An issue that is CLOSED but
# still carries an `agent:*` label is therefore invisible to the poller while
# looking, to a human reading the labels, exactly like queued work. Nothing
# errors; the lane simply reports nothing to do and the task sits forever.
#
# #327 was lost this way: the dev agent opened its PR, correctly relabelled the
# task `agent:tech-lead`, then also closed it. The review was never dispatched
# and the PR sat unreviewed with no failure recorded anywhere.
#
# This is a WARNING only — it never relabels, reopens, or dispatches. Deciding
# whether a closed task should be reopened or its label dropped needs a human.
# One `gh` call per cycle over recently-closed issues; a task orphaned this way
# is always a recent close, so the window does not need to be large.
warn_orphaned_labels() {
  local orphans
  orphans="$(gh issue list --state closed --limit 40 \
      --json number,labels,title \
      -q '[ .[] | select( (.labels|map(.name)) as $l
              | ($l | map(select(startswith("agent:"))) | length) > 0 )
            | "#\(.number) [\((.labels|map(.name)|map(select(startswith("agent:")))|join(",")))] \(.title[0:52])" ] | .[]' \
      2>/dev/null)"
  [[ -z "$orphans" ]] && return 0
  echo "  ‼ CLOSED issues still carrying an agent:* label — invisible to every lane:"
  while read -r line; do
    [[ -z "$line" ]] && continue
    echo "      $line"
  done <<< "$orphans"
  echo "      → reopen it, or remove the label if the task is genuinely finished."
}

echo "poll.sh watching: ${ROLES[*]}"
echo "  interval=${POLL_INTERVAL}s  attempts=${MAX_ATTEMPTS}  max-dispatches/issue=${MAX_DISPATCHES}"
echo "  dispatch-timeout=${DISPATCH_TIMEOUT}s  session=${MAX_SESSION_HOURS}h  rate=${MAX_PER_HOUR}/hr"
echo "  dry-run=${DRY_RUN}  timeout-bin=${TIMEOUT_BIN:-none (no per-run timeout!)}"
echo "  discovery-cooldown=$(( DISCOVERY_COOLDOWN / 3600 ))h (only when backlog empty)"
echo "  logs → $LOG_DIR/   state → $STATE_DIR/   kill switch → touch $STOP_FILE"
echo

CYCLE=0
while true; do
  should_stop && cleanup
  echo "[$(date +%H:%M:%S)] polling…"
  # Throttled: an orphan persists until a human acts, so warning every cycle
  # would just bury the rest of the output. Once at startup, then every 10th.
  (( CYCLE % 10 == 0 )) && warn_orphaned_labels
  CYCLE=$(( CYCLE + 1 ))
  for role in "${ROLES[@]}"; do
    should_stop && cleanup
    # Lanes act on comment markers and labels before any wrapper runs its own
    # check, and the lane before this one may have run for an hour.
    board_is_trusted || cleanup
    case "$role" in
      discovery) poll_discovery ;;
      adr)       poll_adr ;;
      prepare)   poll_prepare ;;
      *)         poll_role "$role" ;;
    esac
  done
  sleep "$POLL_INTERVAL"
done
