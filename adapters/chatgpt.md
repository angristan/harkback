# ChatGPT exports

Keep the original ZIP as the authoritative copy. The offline importer reads
the selected branch of each conversation and writes a private SQLite snapshot
for [chatgpt.lua](chatgpt.lua). The reader can then open one chat by ID
without decompressing the export. Importing uses no network, model or
Harkback daemon.

## Import and search

From the repository root, build the importer with the pinned Blood toolchain.
Pass the export to the binary at runtime. Keep private data outside the
checkout and the Nix store.

```sh
importer=$(nix-build chatgpt.nix --no-out-link)
umask 077
root="$HOME/.local/share/harkback/chatgpt"
mkdir -p "$root"
"$importer/bin/import-chatgpt" /absolute/path/to/export.zip "$root/example.sqlite"
```

With `harkback` on `PATH`, try an isolated lexical index:

```sh
harkback sync "$root/example-cache" adapters/chatgpt.lua "$root/example.sqlite"
harkback search "$root/example-cache" "train"
```

For library searches add a collection with `adapter` pointing to the absolute
path of `chatgpt.lua`, `source` to the SQLite file and `cache` to its own
private cache. Keep independent accounts in separate collections. For a new
export of the same account, import to a fresh path and replace the old
snapshot while readers and writers are stopped. Use the same source path
when resuming sync. Loading overlapping exports as separate collections
can return the same conversation twice.

## What gets indexed

* The importer accepts a root `conversations.json` or a contiguous series
  starting at `conversations-000.json`. Each file contains a JSON array.
  Mixed layouts, duplicate conversation IDs, gaps and broken parent chains
  abort the import. The output must be a new file.
* `current_node` selects the branch. Following parents and reversing the
  path preserves conversation order across edits and regenerated replies.
  Chat and message IDs come from the export. Creation and update times use
  Unix milliseconds. Missing message times stay unknown.
* The snapshot keeps titles, visible user and assistant text, and existing
  voice transcriptions. It includes archived chats. It skips alternate
  branches, hidden prompts, system and tool messages, reasoning, unfinished
  replies and non-text attachments. A message without text contributes no
  search hit or turn boundary. No audio or image files are opened.
* Treat the snapshot as immutable. Its revision identifies the importer’s
  projection version and original conversation JSON. Editing the SQLite rows
  by hand invalidates that assumption. Rebuild from the ZIP to change the
  projection.

The importer reads the ZIP into memory and inflates one conversation file
at a time. Limits: 1 GiB ZIP, 2 GiB total declared uncompressed size,
16,384 entries and 64 MiB per entry. Use a private output directory and
protect both the snapshot and any indexes like the ZIP.
