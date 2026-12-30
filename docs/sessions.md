# Search coding sessions

Point each [collection](library.md) at a session directory. The adapters
read the original files and return user and assistant messages with their
IDs, order and available timestamps. Keep each collection's cache outside
the input tree. Both the logs and the indexes can contain private text.

| Adapter | Usual directory | Input |
| --- | --- | --- |
| [pi.lua](../adapters/pi.lua) | `~/.pi/agent/sessions` | Workspace directories with JSONL histories |
| [claude.lua](../adapters/claude.lua) | `~/.claude/projects` | Project directories with Claude Code JSONL histories |
| [codex.lua](../adapters/codex.lua) | `~/.codex/sessions` | Nested `rollout-*.jsonl` or `rollout-*.jsonl.zst` files |
| [vibe-store.lua](../adapters/vibe-store.lua) | `~/.vibe/logs/session` | Legacy `session_*` directories and `unified/` |

For example, from the checkout with the [release CLI](build.md) in `$h`:

```sh
umask 077
cache="$HOME/.cache/harkback/pi"
mkdir -p "$cache"
"$h" sync "$cache" adapters/pi.lua "$HOME/.pi/agent/sessions"
"$h" search "$cache" lighthouse
```

For [OpenCode](adapters.md#opencode), use `opencode.lua` with the original
database or a consistent SQLite backup. The reader needs the v2 tables.
Check that migration finished before taking the backup. Sessions present
only in v1 tables are skipped.

## Which messages are searchable?

Pi reads linear v1 logs (including unversioned logs) and v2/v3 trees.
Claude Code follows parent links across compaction boundaries. Both
readers follow the last branch, omit generated summaries and skip nested
agent directories. A missing parent ends the branch. For an otherwise
linear Pi history, the reader splits disconnected runs into separate
sources. Earlier runs use `SESSION:fragment:FIRST_ENTRY` so a context
lookup never pairs messages across the gap.

Codex follows the [UI event rules](../adapters/rollouts.md#codex) for
both legacy and completed messages. Model input alone cannot establish
that the user sent a message. The reader ignores those records.

Vibe reads legacy message logs and unified store v1 with runtime state
v3. It follows `CURRENT`, verifies the manifest, runtime state, projection
and chunks against their SHA-256 digests, then replays the journal. Keep the
journal even if it is empty. The reader checks sequence numbers,
record hashes and links between records. Use a trusted local copy. For a detached, self-contained projection, use
[vibe.lua](../adapters/rollouts.md#vibe). Target-runtime stores are unsupported.

## Refresh and migration

Use a fresh cache when moving a collection from a database to a directory.
Codex citations now use the session ID in the header. Search again to
replace older citations that use rollout filenames.

Run `sync-all` after a transfer or let [the watcher](daemon.md) pick up
file changes. Copy all parts of a multi-file session together. Prefer
atomic replacement of individual files. A missing referenced chunk, an
invalid record or a change during the scan aborts that sync. The next
scan retries from the previous index. Removing a primary file removes its
conversations on the next successful sync. Older cache generations can
still contain their text.

Harkback stores file revisions and the dates of user messages for
`updates`. A citation read checks the contributing files and reruns the
adapter on the original session. Large histories can take longer to read.
See [session input](adapters.md#session-directories) for limits.
