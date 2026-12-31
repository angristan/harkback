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
* [Pi, Claude Code, Codex and Vibe](sessions.md) read session directories.
  The separate [Vibe projection reader](../adapters/rollouts.md#vibe) accepts
  detached, self-contained snapshots.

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
* With `verify_sql` and `message_sql`, you can add `window_sql` for
  `--message`, `--turn` and `--context` reads. It verifies the same
  source as `verify_sql`. For these rows, `discover` must also return
  `candidates`, a dense array of `{id, role, created_ms}` in message
  order, one entry per ID. `created_ms` is optional and follows the
  `times_sql` rules. Include every readable message. An entry can still
  turn out to be empty when `read` filters the rows for that ID.
  Harkback uses this order only inside the read transaction. It checks
  the anchor, fetches the page and looks ahead for the next visible
  fragment and any user messages needed to establish the exchange.
* For append-only changes, `discover` can include a `checkpoint` string
  of 1–128 bytes per source. OpenCode uses the last indexed sequence
  number. `prefix_sql` and `prefix_messages_sql` take the saved checkpoint
  as `?2` and must restrict both queries to exactly that prefix. After a
  revision mismatch, the host checks the prefix against the saved revision
  before reading from it. Both queries must preserve the usual visibility
  rules and message order. With `window_sql`, prefix verification must
  supply the same `candidates` through the checkpoint.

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

## Session directories

Return `{input = "sessions", suffixes = {".jsonl"}}` to process large
logs in batches. [Coding sessions](sessions.md) lists the supported formats.
The [file traversal rules](#obsidian) apply. The adapter has no filesystem
access. All paths are relative to the collection root.

1. `discover(rows)` receives `{id}` records matching the listed suffixes.
   Set `directories = true` to also receive directory names ending in `/`.
   Return `{complete = true, items = {{id = path}, ...}}` with a primary
   file for each session. Selection can depend on the inventory. Keep
   per-session extraction independent of other sessions.
2. `begin(id)` resets the adapter's state for one primary file.
3. `consume(file)` receives `file.id` and either `file.data` for a JSON
   document or `file.rows` for a batch of `.jsonl` or `.jsonl.zst` rows.
   `file.last` marks the final batch, including an empty file. Return nil
   or a completion envelope listing additional files in processing order.
   Each request has an `id` and may include `sha256` (lowercase hex digest
   after removing one final LF) or `fields` (top-level JSON keys to pass
   to Lua). For compact JSONL, `line_hash` names a top-level SHA-256
   field. Harkback hashes each line without that member and its preceding
   comma. Only visible regular files in the inventory are eligible.
   Repeated requests within one session are rejected.
4. `finish()` returns `{complete = true, items = {{id = source_id,
   items = messages}, ...}}`. Each message has `id`, `role` (`user` or
   `assistant`), `text` and an optional `timestamp` (RFC 3339 or Unix time
   in seconds or milliseconds). Use an empty list for a filtered session.
   Source IDs must be unique across the collection.

The host checks revisions for all requested files, including those for
filtered sessions. Each group can read up to 16,384 files and 512 MiB of
decoded input, with a 256 MiB limit per file before and after decompression.
JSONL batches close at 256 records or 1 MiB. A larger line gets its own
batch with a 32 MiB limit. The value and depth limits below still apply.
JSONL replaces unpaired UTF-16 surrogates with U+FFFD, which allows clipped
tool output. For `fields` requests the host parses the whole document and
applies the value limit to the selected fields.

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

Blood checks all member names before selection. Use relative paths with
forward slashes. Parent segments (`..`), drive prefixes and Unix symlink
entries cause sync to fail.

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
