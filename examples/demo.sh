#!/usr/bin/env bash
# A small client for a synthetic Codex history and Markdown vault.
set -euo pipefail
h=${1:?Usage: bash examples/demo.sh /path/to/harkback [query]}
query=${2:-import}
root=$(cd "$(dirname "$0")/.." && pwd -P)
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT

library="$tmp/library.json"
jq -n --arg tmp "$tmp" --arg root "$root" '{
  sources: [
    {name: "codex", source: "\($root)/examples/codex", adapter: "\($root)/adapters/codex.lua", cache: "\($tmp)/chat-index"},
    {name: "notes", source: "\($root)/examples/notes", adapter: "\($root)/adapters/obsidian.lua", cache: "\($tmp)/note-index"}
  ]
}' > "$library"

"$h" sync-all "$library" >/dev/null
"$h" find "$library" "$query" |
  jq -r '.hits[] | [.library, .source] | @tsv' |
  while IFS=$'\t' read -r collection source; do
    "$h" read "$library" "$collection" "$source" |
      jq -r '"\(.library) / \(.source)", (.messages[] | select(.role != "title") | "  \(.role): \(.text | rtrimstr("\n"))")'
  done
