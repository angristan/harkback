# Harkback

Harkback is a local search CLI for OpenCode conversations and Obsidian notes.
This prototype uses Tallyho to index synthetic data from both sources.
Blood embeds the Lua interpreter and SQLite reader. The executable loads the
requested adapter from disk at sync time. Search reads the local cache.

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

`checks.nix` runs native Blood tests against the release CLI. The tests use
`bsqlite` to create disposable OpenCode databases and keep a writer open
while the CLI reads the WAL. They also create synthetic Markdown vaults
and verify that replacing a Lua adapter leaves the binary's SHA-256 unchanged.

```text
harkback sync   ROOT ADAPTER.lua SOURCE
harkback rescan ROOT ADAPTER.lua SOURCE
harkback search ROOT QUERY
```

Use one private cache directory per source and trust boundary. Sync binds
it to the resolved database or vault path. Search returns up to three notes
or conversations as JSON. Each hit identifies the source, message IDs, roles
and half-open UTF-8 byte ranges in the adapter's reconstructed messages.
For a multipart reply, those ranges include newlines inserted between visible
parts. Cite source and message IDs; a passage ordinal can change after an edit.

## Adapter contract (version 1)

### OpenCode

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

### Obsidian

[obsidian.lua](adapters/obsidian.lua) selects `.md` files, ignoring case. Use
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

### Incremental sync

Sync scans revision metadata and reads content only for new or changed
sources. Editing the script invalidates every revision. Use `rescan`
for edits that preserve timestamps. A lock serializes syncs. Before publishing,
the engine records possible additions in `state.json` and invalidates the
saved adapter digest. After an interruption the next sync reconciles those
IDs and the previous inventory against the source. Preserve the cache as a
unit. A mismatch between a completed state file and the index manifest
requires a fresh cache directory.

## Boundaries

* Synthetic data only. The OpenCode reader expects `session_part` and skips child
  sessions, synthetic messages, tools and reasoning. It does not enforce
  project or domain policies within a database.
* The cache contains plaintext passages. Deletion removes search hits;
  old index generations can retain text.
* Inventory and changed sources must fit in memory and one Tallyho batch.
  The Lua VM has its default per-call limits. SQL runs outside that budget.
* This prototype implements lexical search. No live indexing, embeddings,
  Obsidian writes, automatic recall or harness integration.
