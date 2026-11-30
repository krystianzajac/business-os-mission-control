#!/usr/bin/env bash
# Authoritative read-only snapshot of open issues/PRs and recent comments for Mission Control.
# usage: tools/collect.sh [DAYS=14] > snapshot.json   (reads through the agent's broker; output is private)
set -euo pipefail
BROKER="${ABOS_GH_BROKER:-$HOME/.ai-business-os/bin/abos-gh-app}"
OWNER="${MC_OWNER:-$(cat "${ABOS_HOME:-$HOME/.ai-business-os}/config/owner" 2>/dev/null || true)}"; [ -n "$OWNER" ] || { echo "collect: set MC_OWNER or ~/.ai-business-os/config/owner" >&2; exit 2; }
IDEAS="${MC_IDEAS:-$(cat "${ABOS_HOME:-$HOME/.ai-business-os}/config/ideas" 2>/dev/null || true)}"; [[ -z "$IDEAS" || "$IDEAS" =~ ^[A-Za-z0-9._-]+\ [0-9]+$ ]] || { echo "collect: MC_IDEAS or config/ideas must be REPO ISSUE" >&2; exit 2; }
REPOS="${MC_REPOS:-$(cat "${ABOS_HOME:-$HOME/.ai-business-os}/config/repos" 2>/dev/null || true)}"; [ -n "$REPOS" ] || { echo "collect: set MC_REPOS or ~/.ai-business-os/config/repos" >&2; exit 2; }
DAYS="${1:-14}"; [[ "$DAYS" =~ ^[0-9]+$ ]] || { echo "DAYS must be numeric" >&2; exit 2; }
since=$(date -u -v-"${DAYS}"d +%Y-%m-%dT%H:%M:%SZ)
observed=$(date -u +%Y-%m-%dT%H:%M:%SZ)
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
# Large repositories exceed the argument-length limit, so every intermediate result goes through files.
pages() { local path="$1" out="$2" p=1; echo '[]' > "$out"; while [ $p -le 10 ]; do
  "$BROKER" api "${path}&per_page=100&page=$p" > "$T/chunk"; jq -c -s '.[0] + .[1]' "$out" "$T/chunk" > "$T/acc" && mv "$T/acc" "$out"
  [ "$(jq length "$T/chunk")" -lt 100 ] && break; p=$((p+1)); done; }
: > "$T/repos.jsonl"
for r in $REPOS; do
  pages "/repos/$OWNER/$r/issues?state=open" "$T/i"
  pages "/repos/$OWNER/$r/pulls?state=open" "$T/p"; jq -c 'map({key: (.number|tostring), value: .head.ref}) | from_entries' "$T/p" > "$T/h"
  pages "/repos/$OWNER/$r/issues/comments?since=$since&sort=created&direction=asc" "$T/c"
  pages "/repos/$OWNER/$r/issues?state=closed&since=$since" "$T/cl"
  "$BROKER" api "/repos/$OWNER/$r/pulls?state=closed&sort=updated&direction=desc&per_page=100" | jq -c --arg s "$since" '[.[] | select(.merged_at != null and .merged_at >= $s) | {number, merged_at, created_at, author_id: .user.id}]' > "$T/m"
  jq -c -n --arg name "$r" --slurpfile i "$T/i" --slurpfile h "$T/h" --slurpfile c "$T/c" --slurpfile cl "$T/cl" --slurpfile m "$T/m" '{name: $name,
    issues: [$i[0][] | {number, title, html_url, created_at, updated_at, labels: [.labels[].name], draft: (.draft // false),
                     pull_request: (.pull_request != null), head_ref: ($h[0][(.number|tostring)] // null),
                     author: {login: .user.login, id: .user.id}, assignees: [.assignees[]?.id]}],
    closed: [$cl[0][] | {number, closed_at, pull_request: (.pull_request != null)}],
    merged: $m[0],
    comments: [$c[0][] | {id, issue_number: (.issue_url | split("/") | last | tonumber), html_url, created_at,
                       user: {login: .user.login, id: .user.id}, body}]}' >> "$T/repos.jsonl"
done
jq -n --arg o "$observed" --arg ideas "$IDEAS" --slurpfile r "$T/repos.jsonl" '{observed_at: $o, repos: $r} + (if $ideas == "" then {} else {ideas: ($ideas | split(" ") | {repo: .[0], issue: (.[1] | tonumber)})} end)'
