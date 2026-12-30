# Search a copy of your coding sessions

Use [the exporter](../tools/sessions/export.py) for Pi, Claude Code, Codex
and Vibe. It reads a **finished copy** of a session directory and writes a
private SQLite database for [sessions.lua](../adapters/sessions.lua).
Harkback can then search conversations and read cited messages without
opening the raw logs. For [OpenCode](adapters.md#opencode), use a SQLite
backup of the original database with `opencode.lua` directly. This
requires the v2 `session_v2`, `session_message` and `session_part` tables.
Check that migration finished before taking the backup. The reader skips
any history still present only in the v1 tables.

## Make a snapshot

Run these commands from the checkout with Python 3.14 and the
[release CLI](build.md) in `$h`. Python's standard library includes the
Zstandard reader. The source must be a trusted, stationary local copy.
Keep inputs, snapshots and caches outside Git. They may contain private
text, including anything pasted into a message.

```sh
umask 077
dir="$HOME/.local/share/harkback/snapshots"
mkdir -p "$dir"
python3 -B tools/sessions/export.py pi /path/to/copied/sessions "$dir/pi.db"
"$h" sync "$dir/pi-index" adapters/sessions.lua "$dir/pi.db"
"$h" search "$dir/pi-index" lighthouse
```

Choose the format and the directory that holds its sessions:

| Format | Usual directory | Input |
| --- | --- | --- |
| `pi` | `~/.pi/agent/sessions` | Workspace directories with JSONL histories |
| `claude` | `~/.claude/projects` | Project directories with Claude Code JSONL histories |
| `codex` | `~/.codex/sessions` | Nested `rollout-*.jsonl` or `rollout-*.jsonl.zst` files |
| `vibe` | `~/.vibe/logs/session` | Legacy `session_*` directories and `unified/` |

The exporter prints counts for conversations, messages and empty histories.
It refuses to overwrite an existing output or publish an empty database.
Give each format its own [collection and cache](library.md).
Use the absolute database path as `source` and the absolute path of
`adapters/sessions.lua` as `adapter`.

## What gets indexed

The snapshot stores user and assistant text, message IDs, order and
available timestamps. Tool results, image blocks and reasoning blocks
are excluded. The exporter reads large logs outside the Lua VM, so a tool
result can exceed the [JSON input limit](adapters.md#json-input) without
increasing that limit for the daemon. The retained conversation must
still fit Harkback's message and memory limits.

Pi reads linear v1 logs (including unversioned logs) and v2/v3 trees.
Claude Code follows parent links across compaction boundaries. Both
readers follow the last branch, omit generated summaries and skip nested
agent directories. If following a branch leads to a missing parent, the
exporter warns and stops there. For an otherwise linear Pi history, it
instead splits disconnected runs into separate sources. Earlier runs use
`SESSION:fragment:FIRST_ENTRY` so a context lookup never pairs messages
across the gap. The session count includes each nonempty run.

Vibe reads legacy message logs and unified store v1 with runtime state
v3. It checks the generation named by `CURRENT`, reads the manifest's
chunks in order and replays its recovery journal. Leave the journal in
place even if it is empty. A missing chunk or an inconsistent journal
aborts the export. Target-runtime stores are unsupported.

Codex follows the [UI event rules](../adapters/rollouts.md#codex) for
both legacy and completed messages. Model input alone cannot establish
that the user sent a message. The exporter ignores those records.

## Refresh safely

Finish the transfer before starting an export. Build a new database
beside the old one, compare counts and check a few known messages. Move
the new file over the old one with an atomic rename. Leave the database
closed to writers: the revision stored for each conversation covers the
ordered IDs, roles, text and timestamps at export time. Editing rows by
hand can invalidate citations without changing the saved revision.

Run `sync-all` or let [the watcher](daemon.md) pick up the replacement.
Missing conversations are removed from the current index. Older cache
generations may still contain their text. Copying new logs alone leaves
the previous snapshot searchable.
