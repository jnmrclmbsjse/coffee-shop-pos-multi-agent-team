#!/usr/bin/env bash
# trusted-board.test.sh: no agent may start while an outsider's text is on the
# board. `gh` and both agent CLIs are stubbed; nothing here touches the network.
set -uo pipefail
cd "$(dirname "$0")/../.." || exit 1

STUB_DIR="$(mktemp -d)"
trap 'rm -rf "$STUB_DIR"' EXIT
export AGENT_LOG="$STUB_DIR/agent-started" GH_WRITES="$STUB_DIR/gh-writes"
export POLL_STOP_FILE="$STUB_DIR/poll-stop" BOARD_RETRY_DELAY=0
export GH_TOKEN_DEV=stub GH_TOKEN_HUMAN=stub
unset TRUSTED_GH_LOGINS TRUSTED_GH_ITEMS

PASS=0; FAIL=0
ok()  { echo "  ok  : $1"; PASS=$(( PASS + 1 )); }
bad() { echo "  FAIL: $1"; FAIL=$(( FAIL + 1 )); }

# $GH_ISSUES, $GH_COMMENTS, $GH_PR_COMMENTS, $GH_COMMIT_COMMENTS, $GH_REVIEWS:
# "login<TAB>url" rows. $GH_BROKEN: path fragment whose request fails.
# $GH_LANE: which poller lane finds story 5 waiting.
cat > "$STUB_DIR/gh" <<'STUB'
#!/usr/bin/env bash
if [[ "$1" == "api" ]]; then
  [[ "$2" == "graphql" ]] && path=reviews || path="$3"
  if [[ -n "${GH_BROKEN:-}" && "$path" == *"$GH_BROKEN"* ]]; then
    echo x >> "$STUB_FAILS"
    # $GH_RECOVERS: the request works again after this many failures.
    (( $(wc -l < "$STUB_FAILS") > ${GH_RECOVERS:-99} )) || exit 1
  fi
  case "$path" in
    reviews)           printf '%s' "${GH_REVIEWS:-}" ;;
    *issues/comments*)
      printf '%s\n' "${GH_COMMENTS:-}"
      [[ -f "${GH_LATE:-/nonexistent}" ]] && printf 'stranger\thttps://example.test/6\n'
      ;;
    *issues\?*)        printf '%s' "${GH_ISSUES:-}" ;;
    *pulls/comments*)  printf '%s' "${GH_PR_COMMENTS:-}" ;;
    */comments\?*)     printf '%s' "${GH_COMMIT_COMMENTS:-}" ;;
  esac
  exit 0
fi
case "$*" in
  "issue edit"*|"issue comment"*|"pr edit"*|"pr merge"*) echo "$*" >> "$GH_WRITES" ;;
  "issue list"*blocked-on-adr*number*'.[].number'*) [[ "${GH_LANE:-}" == adr* ]] && echo "${GH_STORIES:-5}" ;;
  "issue list"*type:story*needs-clarification*) [[ "${GH_LANE:-}" == *prepare ]] && echo 5 ;;
  "issue view"*comments*) [[ "${GH_LANE:-}" == adr* ]] && echo '<!-- OD-PREPARE:adr-pr:9 -->' ;;
  "pr view"*mergedAt*) [[ "${GH_LANE:-}" == adr-merged* ]] && echo 2026-01-01 || echo null ;;
  "pr view"*state*) echo OPEN ;;
  "pr view"*labels*) echo 0 ;;
  "issue "*|"label "*) ;;
  *) echo '{}' ;;
esac
exit 0
STUB
export STUB_FAILS="$STUB_DIR/fails"
for cli in codex claude; do
  printf '#!/usr/bin/env bash\necho started >> "$AGENT_LOG"\necho OK\n' > "$STUB_DIR/$cli"
done
chmod +x "$STUB_DIR"/*
PATH="$STUB_DIR:$PATH"

OWNER=$'jnmrclmbsjse\thttps://example.test/1'
BOT=$'jnmrclmbsjse-dev-bot\thttps://example.test/2'
OUTSIDER=$'stranger\thttps://example.test/3'

# run <script>: sets RC and STARTED
run() {
  rm -f "$AGENT_LOG" "$POLL_STOP_FILE" "$STUB_FAILS"
  OUT="$("scripts/$1" 1 2>&1)"; RC=$?
  STARTED=no; [[ -f "$AGENT_LOG" ]] && STARTED=yes
}
refused() {
  if [[ "$RC" == 40 && "$STARTED" == no && "$OUT" == *UNTRUSTED_BOARD* && -f "$POLL_STOP_FILE" ]]; then ok "$1"
  else bad "$1 (rc=$RC started=$STARTED)"; fi
}

export GH_ISSUES="$OWNER" GH_COMMENTS="$BOT" GH_PR_COMMENTS="" GH_REVIEWS=""
run po-prepare.sh
[[ "$RC" == 0 && "$STARTED" == yes ]] && ok "trusted board starts the agent" \
  || bad "trusted board starts the agent (rc=$RC started=$STARTED)"

GH_ISSUES="$OWNER"$'\n'"$OUTSIDER" run po-prepare.sh;  refused "outsider issue"
GH_COMMENTS="$OUTSIDER"            run qa-test.sh;     refused "outsider comment"
GH_PR_COMMENTS="$OUTSIDER"         run techlead-review.sh; refused "outsider PR line comment"
GH_REVIEWS="$OUTSIDER"             run techlead-review.sh; refused "outsider PR review"
GH_ISSUES=$'ghost\thttps://example.test/4' run dev-pickup.sh; refused "deleted account"
GH_ISSUES=$'jnmrclmbsjse-dev\thttps://example.test/5' run dev-pickup.sh
refused "login that only starts like a trusted one"

GH_COMMIT_COMMENTS="$OUTSIDER"     run dev-pickup.sh;  refused "outsider commit comment"

for part in 'issues?' issues/comments pulls/comments '}/comments' reviews; do
  GH_BROKEN="$part" run po-prepare.sh; refused "fails closed when $part cannot be read"
done

export GH_ISSUES="$OUTSIDER"
for lane in po-prepare po-clarify dev-pickup qa-test qa-testability deploy uiux-mockup \
            techlead-review techlead-feasibility techlead-adr-revise discovery po-intake bootstrap; do
  run "$lane.sh"; refused "$lane refuses"
done

TRUSTED_GH_LOGINS="jnmrclmbsjse stranger" run po-prepare.sh
[[ "$RC" == 40 ]] && ok "override replaces the default list" || bad "override replaces the default list"
GH_COMMENTS="$OWNER" TRUSTED_GH_LOGINS="jnmrclmbsjse Stranger" run po-prepare.sh
[[ "$RC" == 0 ]] && ok "an added collaborator is trusted, any case" || bad "an added collaborator is trusted, any case"

for logins in "jnmrclmbsjse,stranger" $'jnmrclmbsjse\nstranger'; do
  GH_COMMENTS="$OWNER" TRUSTED_GH_LOGINS="$logins" run po-prepare.sh
  [[ "$RC" == 0 ]] && ok "commas and newlines separate accounts" || bad "commas and newlines separate accounts"
done
GH_COMMENTS="$OWNER" TRUSTED_GH_ITEMS="https://example.test/3" run po-prepare.sh
[[ "$RC" == 0 ]] && ok "an accepted item is allowed" || bad "an accepted item is allowed"
GH_COMMENTS=$'stranger\thttps://example.test/33' TRUSTED_GH_ITEMS="https://example.test/3" run po-prepare.sh
refused "accepting one item does not trust its author"
GH_COMMENTS=$'stranger\thttps://example.test/3@later' TRUSTED_GH_ITEMS="https://example.test/3@earlier" run po-prepare.sh
refused "an accepted item is refused again once edited"
GH_ISSUES="$OWNER" GH_COMMENTS=$'stranger\t' run po-prepare.sh; refused "an outsider row without a URL"
GH_ISSUES="$OWNER" GH_BROKEN=reviews GH_RECOVERS=2 run po-prepare.sh
[[ "$RC" == 0 ]] && ok "a brief GitHub error is retried" || bad "a brief GitHub error is retried"

run merge-and-advance.sh
[[ "$OUT" != *UNTRUSTED_BOARD* ]] && ok "merging starts no agent and is not refused" \
  || bad "merging starts no agent and is not refused"

# --- poll.sh, run in a copy so its state and logs stay out of the repository ---

COPY="$STUB_DIR/repo"; mkdir -p "$COPY"
cp -R scripts prompts charters "$COPY/"
# poll <lane>: sets OUT; WRITES holds every GitHub write the poller made
poll() {
  rm -rf "$COPY/.poll-state" "$COPY/logs" "$POLL_STOP_FILE" "$GH_WRITES" "$STUB_FAILS" "$AGENT_LOG"
  # shellcheck disable=SC2086 -- $1 may name several lanes
  OUT="$(POLL_INTERVAL=0 perl -e 'alarm 30; exec @ARGV' "$COPY/scripts/poll.sh" $1 2>&1)"; RC=$?
  WRITES="$(cat "$GH_WRITES" 2>/dev/null)"
}
stopped() {
  if [[ "$RC" == 0 && -f "$POLL_STOP_FILE" && "$OUT" == *UNTRUSTED_BOARD* && "$WRITES" == "$2" ]]; then ok "$1"
  else bad "$1 (rc=$RC writes=[$WRITES])"; fi
}

for lane in adr-merged prepare; do
  GH_LANE=$lane poll "${lane%-*}"; stopped "poller stops before the $lane lane acts on an outsider's text" ""
done

GH_LANE=prepare POLL_STOP_FILE="$STUB_DIR/missing/stop" poll prepare
[[ "$RC" == 0 && "$(grep -c polling <<<"$OUT")" == 1 ]] && ok "poller stops even if the kill switch cannot be written" \
  || bad "poller stops even if the kill switch cannot be written (rc=$RC)"

# An outsider writes while the first lane runs; the next lane must not act.
export GH_ISSUES="$OWNER" GH_LATE="$STUB_DIR/late"
printf '#!/usr/bin/env bash\ntouch "$GH_LATE"\n' > "$COPY/scripts/po-prepare.sh"
GH_LANE="adr-merged prepare" poll "prepare adr"
stopped "text written during one lane stops the next lane" ""
export GH_LATE="$STUB_DIR/late-adr" GH_STORIES=$'5\n6'
GH_LANE=adr-merged poll adr
stopped "text written during one ADR story stops the next story" "issue edit 5 --remove-label blocked-on-adr"
unset GH_STORIES
unset GH_LATE

# The outsider writes after the poller's own check, so the wrapper refuses.
export GH_ISSUES="$OWNER"
for script in po-prepare discovery techlead-adr-revise; do
  printf '#!/usr/bin/env bash\necho UNTRUSTED_BOARD; touch "$POLL_STOP_FILE"; exit 40\n' > "$COPY/scripts/$script.sh"
done
GH_LANE=prepare poll prepare; stopped "refused prepare run blames nobody" ""
[[ "$(cat "$COPY/.poll-state/dispatches-5")" == 0 ]] && ok "refused run is not counted" || bad "refused run is not counted"
GH_LANE=adr-revise poll adr; stopped "refused ADR revision blames nobody" ""
[[ ! -f "$COPY/.poll-state/attempts-5" ]] && ok "refused revision is not counted" || bad "refused revision is not counted"
GH_LANE=adr-merged poll adr
stopped "refused ADR resume keeps the story findable" \
  $'issue edit 5 --remove-label blocked-on-adr\nissue edit 5 --add-label blocked-on-adr'
poll discovery; stopped "refused discovery blames nobody" ""
[[ "$(cat "$COPY/.poll-state/discovery-last")" == 0 ]] && ok "refused discovery keeps its cooldown" || bad "refused discovery keeps its cooldown"

echo "trusted-board: $PASS passed, $FAIL failed"
(( FAIL == 0 ))
