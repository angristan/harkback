# Memory prototype

This CLI indexes synthetic OpenCode v2 sessions with Tallyho. Blood embeds the
Lua interpreter and SQLite reader. The executable loads the requested adapter
from disk at sync time. Search reads the local cache.

## Build and test

[blood.nix](blood.nix) pins [blood-nix v0.4.1](https://github.com/grisetio/blood-nix/releases/tag/v0.4.1)
for [Blood 0.0.23](https://github.com/anomalyco/blood/releases/tag/v0.0.23).
Nix supplies the compiler and matching packages to the build. The target is
Linux x86-64. Tallyho's library directory is pinned by content at
`a4e9e8620ce0db9f4157d4d6237140751c4fa017`.

```sh
out=$(nix-build --no-out-link --arg tallyhoSrc "$HOME/src/tallyho")
nix-build checks.nix --no-out-link --arg tallyhoSrc "$HOME/src/tallyho"
```

The tests create disposable SQLite databases in WAL mode. They install and
replace Lua after compilation and check that the binary's SHA-256 stays the same.

```text
memory sync   ROOT ADAPTER.lua SOURCE.db
memory rescan ROOT ADAPTER.lua SOURCE.db
memory search ROOT QUERY
```

Use one private cache directory per database and trust boundary. Sync binds
it to the resolved database path. Search returns at most three conversations
as JSON, with message IDs, roles and half-open UTF-8 byte ranges in the
adapter's reconstructed messages. For a multipart reply, those ranges include
newlines inserted between visible parts. Cite the session and message IDs;
a passage ordinal can change after an edit.

## Adapter contract (version 1)

See [opencode.lua](adapters/opencode.lua). The script checks `api_version`,
defines `discover(rows)` and `read(rows)`, and returns two SQL strings:

* `inventory_sql` returns metadata for all eligible sessions. `discover`
  returns a dense array of `{id, revision}` records inside
  `{complete = true, items = ...}`.
* `messages_sql` receives one bound session ID (`?1`). `read` returns the
  same envelope with ordered `{id, role, text}` messages. Roles are `user`
  or `assistant`. An empty message list removes prior passages for the session.

The host passes SQL text columns by name and omits nulls. Both queries run
in one read transaction. Use trusted adapters: a script can select any data
in that database and can mark a partial list complete. A failed query, invalid
result, or missing completion flag stops the scan before publication.

Sync scans all revision metadata, then reads message bodies only for new or
changed sessions. Editing the script invalidates every revision. Use `rescan`
for edits that preserve timestamps. A lock serializes syncs. Before publishing,
the engine records possible additions in `state.json` and invalidates the
saved adapter digest. After an interruption the next sync reconciles those
IDs and the previous inventory against the source. Preserve the cache as a
unit. A mismatch between a completed state file and the index manifest
requires a fresh cache directory.

## Boundaries

* Synthetic data only. This reader expects `session_part` and skips child
  sessions, synthetic messages, tools and reasoning. It does not enforce
  project or domain policies within a database.
* The cache contains plaintext passages. Deletion removes search hits;
  old index generations can retain text.
* Inventory and changed sessions must fit in memory and one Tallyho batch.
  The Lua VM has its default per-call limits. SQL runs outside that budget.
* This prototype implements lexical search. No live indexing, embeddings,
  Obsidian writes, automatic recall or harness integration.
