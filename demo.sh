#!/usr/bin/env bash
# A small client for a synthetic Codex history and Markdown vault.
set -euo pipefail
h=${1:?Usage: demo.sh /path/to/harkback [query]}
query=${2:-redis}
adapters=$(cd "$(dirname "$0")/adapters" && pwd -P)
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT

mkdir "$tmp/codex" "$tmp/notes"
cat > "$tmp/codex/rollout-2026-06-12.jsonl" <<'JSONL'
{"type":"session_meta","payload":{"id":"mail-queue","source":"cli"}}
{"type":"event_msg","payload":{"type":"user_message","message":"Can we drop Redis once email jobs move to Postgres?"}}
{"type":"event_msg","payload":{"type":"agent_message","message":"Yes. The mail queue is the last consumer I found."}}
JSONL

cat > "$tmp/notes/2026-06-18.md" <<'MD'
Mail runs on Postgres now. Billing still uses Redis to deduplicate webhooks.
MD

library="$tmp/library.json"
jq -n --arg tmp "$tmp" --arg adapters "$adapters" '{
  sources: [
    {name: "codex", source: "\($tmp)/codex", adapter: "\($adapters)/codex.lua", cache: "\($tmp)/chat-index"},
    {name: "notes", source: "\($tmp)/notes", adapter: "\($adapters)/obsidian.lua", cache: "\($tmp)/note-index"}
  ]
}' > "$library"

"$h" sync-all "$library" >/dev/null
"$h" find "$library" "$query" |
  jq -r '.hits[] | [.library, .source] | @tsv' |
  while IFS=$'\t' read -r collection source; do
    "$h" read "$library" "$collection" "$source" |
      jq -r '"\(.library) / \(.source)", (.messages[] | select(.role != "title") | "  \(.role): \(.text | rtrimstr("\n"))")'
  done
