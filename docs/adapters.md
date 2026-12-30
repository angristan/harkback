# Lua adapters

Each [collection](library.md) uses a Lua script that Harkback loads at
runtime. Editing it triggers a full extraction on the next sync.
Only use trusted adapters. A script can read any data in its database
and can mark a partial list complete.

* [ChatGPT](../adapters/chatgpt.md) reads single-file and sharded exports
  directly from the original ZIP.
* [Hermes and OpenClaw](../adapters/history.md) read selected SQLite events.
  Hermes supports opt-in compacted originals. OpenClaw accepts compressed
  events and splits large sessions into fixed sequence ranges.
* [Codex and Vibe](../adapters/rollouts.md) read file exports. Check the
  supported layouts before indexing. In particular, Vibe needs a
  self-contained projection with at most one matching journal.
* [Session snapshots](session-exports.md) cover Pi, Claude Code, large Codex
  rollouts and Vibe stores with separate chunks and multiple generations.

The inventory and changed sources must fit in memory and one Tallyho batch.
Lua's per-call limits do not cover SQL. The following sections describe
version 1 of the adapter API.

## OpenCode

The reader expects `session_part` and skips child sessions, synthetic
messages, tools and reasoning. It searches across all projects in the database.

[opencode.lua](../adapters/opencode.lua) checks `api_version`,
defines `discover(rows)` and `read(rows)`, and returns two required SQL strings:

* `inventory_sql` returns metadata for all eligible sessions. `discover`
  returns a dense array of `{id, revision}` records inside
  `{complete = true, items = ...}`. Optional `title` and `updated` (Unix
  milliseconds as decimal text) are stored with each source for suggestions.
  Include changes to these fields in the revision. The OpenCode adapter uses
  up to 128 characters from `session_v2.title` and the latest indexed message
  update time. An assistant message with an empty inline content array
  and no stored text parts still contributes its ID, role and position.
  Its update time is ignored so finishing a tool call leaves earlier
  citations valid. Adding text to either representation changes the
  revision. The adapter also tracks `session_message.time_created`.
  Re-sync after updating the adapter.
* `messages_sql` receives one bound session ID (`?1`). `read` returns the
  same envelope with ordered `{id, role, text}` messages. Roles are `user`
  or `assistant`. An empty message list removes prior passages for the session.

Adapters can also supply queries for individual reads. The host binds the
source ID as `?1` in each. Leave these out to use the full inventory and
message queries.

* `verify_sql` must give `discover` exactly the inventory rows for that
  source, in the same order. The host checks for one matching record.
* `times_sql` returns two text columns, `id` and `created_ms`, in that
  order. Use the same message IDs as `read`, one per timestamp. Use Unix
  milliseconds as decimal text, or NULL for unknown dates. The inventory
  revision must cover these times. OpenCode and OpenClaw store milliseconds;
  Hermes stores seconds. The host checks revisions and looks up times
  in the same transaction. Adapters without this query still work.
* `message_sql` also takes the message ID as `?2`. Use it only when the
  adapter can reconstruct that message independently. OpenClaw verifies
  the entire 256-sequence range before decoding the selected event.
* For append-only changes, `discover` can include a `checkpoint` string
  of 1–128 bytes per source. OpenCode uses the last indexed sequence
  number. `prefix_sql` and `prefix_messages_sql` take the saved checkpoint
  as `?2` and must restrict both queries to exactly that prefix. After a
  revision mismatch, the host checks the prefix against the saved revision
  before reading from it. Both queries must preserve the usual visibility
  rules and message order.

The host passes SQL text columns by name and omits nulls. All queries for
one read run in one transaction. A failed query, invalid result or
missing completion flag stops the scan before publication.

## Obsidian

[obsidian.lua](../adapters/obsidian.lua) selects `.md` files, ignoring case. Use
a separate cache outside the vault:

```sh
"$out/bin/harkback" sync ./notes-cache adapters/obsidian.lua ./synthetic-vault
"$out/bin/harkback" search ./notes-cache tramway
```

The source ID is the full relative path, so `Paris/Plan.md` and `Lyon/Plan.md`
have distinct citations. Renaming a file removes its old ID and adds a new
one. The `title` part covers the filename without the extension. The `body`
part has role `note`; its byte ranges refer directly to the UTF-8 file,
including frontmatter, Markdown, comments and original line endings.
Empty files remain searchable by title. Links and embeds are indexed as
written. The adapter does not follow them.

File adapters return `{input = "files"}`. Blood lists visible regular files
and passes `discover(rows)` their relative paths as `{id}` records. Lua
returns the selected IDs in the same completion envelope as the SQLite
adapter. Blood rejects unknown or duplicate IDs and calls `read({id, text})`
only for changed files. The host skips dot-prefixed entries, symbolic links
and files with multiple hard links. It compares device, inode, size, mtime
and ctime for changes. `rescan` forces another read.

The host checks directory and file metadata again before publication. A
detected change, unreadable directory or invalid UTF-8 note aborts the scan.
Retry when the vault is quiet. These checks assume a trusted local directory;
they cannot provide an atomic filesystem snapshot or protect against
deliberate path swaps. Traversal is limited to 64 levels and 100,000 entries.
The Lua VM or Tallyho batch size can impose lower limits.

## ZIP archives

Set `{input = "zip", format = "json-array"}` to read one ZIP per collection.
The host loads the ZIP in memory and calls `discover(rows)` with member
names as `{id}` records. Return the selected names in the usual
`{complete = true, items = ...}` envelope. Each selected member must contain
a JSON array. The host inflates one member at a time and passes each element
to `read({id = member_name, data = element})` separately.

Return `{complete = true, id = source_id, items = messages}` for each
element. Source IDs must be unique across the ZIP. Optional `title` and
`updated` describe the source. Messages contain `id`, `role` (`user` or
`assistant`), `text` and optional `created_ms`. Both timestamps use Unix
milliseconds as decimal strings. The adapter can return an empty message
list. An empty inventory or a malformed record aborts sync.

Harkback stores the returned records in `records.jsonl` inside the cache.
An unchanged ZIP and adapter skip decompression on sync. Reads check the
ZIP's file metadata, read the requested record by byte range and verify
its digest. A changed ZIP requires sync before citation reads resume.
Keep the cache together and use `rescan` to rebuild damaged records.

Limits: 1 GiB ZIP, 2 GiB total declared uncompressed size, 16,384 members,
64 MiB per member (including unselected members), 100,000 sources, 16 MiB
per encoded record and 256 MiB of records per cache. The JSON decoding
limits below apply separately to each input element.

## JSON input

For SQLite, `json_column = "event"` decodes exactly one of `event` (JSON
text) and `event_zstd` (Zstandard bytes) per row into `row.event`. For
files, `{input = "files", format = "jsonl"}` supplies `file.data` for
`.json` or `file.rows` for JSON Lines, including `.zst` variants. Discovery
can add `companion` with another listed file's ID. Its metadata contributes
to the revision and its decoded contents arrive as `file.companion`.

JSON decoding allows 16 MiB and 262,144 values per file, ZIP array element
or SQLite source, with depth limited to 64. ZIP inputs represent JSON null
as a table with `[true] = true` to distinguish it from boolean false. Other
inputs use Lua `false` for null. An empty object carries `[false] = true`
to distinguish it from an empty array. Duplicate JSON keys are rejected.
The Nix build supplies the absolute path to the Zstandard decoder.
