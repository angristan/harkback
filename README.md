<p align="center">
  <img src="docs/brand/harkback.svg" width="180" alt="">
</p>

# Harkback

Harkback searches OpenCode conversations and Obsidian notes locally. It
also reads selected archives from ChatGPT, Hermes, OpenClaw, Codex and
Vibe. The originals stay in place. Harkback writes a separate Tallyho
search cache for each collection. It never writes generated memories to
your vault.

Start with a [library](#search-a-library) for cross-source search. Use
[one cache](#search-one-cache) to try an adapter in isolation. The optional
[OpenCode V2 plugin](plugin/README.md) exposes three manual retrieval tools
and [opt-in automatic recall](plugin/README.md#automatic-recall-opt-in).

## Build and test

You need Linux, Git, [Nix](https://nixos.org/download/) and an
[x86-64-v3 CPU](https://github.com/grisetio/blood-nix/blob/1184c3845963ff726629aad6be5c1450281bcdb1/README.md#L83)
for the Blood compiler and the default build.

```sh
git clone https://github.com/angristan/harkback.git
cd harkback
out=$(nix-build --no-out-link)
```

Try keyword search on a temporary Markdown note. This example needs no
OpenCode database, embedding model or running service.

```sh
(
  set -eu
  umask 077
  demo=$(mktemp -d)
  trap 'rm -rf -- "$demo"' EXIT
  mkdir "$demo/notes"
  echo 'The tramway stops at the museum.' > "$demo/notes/Paris.md"
  "$out/bin/harkback" sync "$demo/cache" "$PWD/adapters/obsidian.lua" "$demo/notes"
  "$out/bin/harkback" search "$demo/cache" tramway
)
```

Look for `Paris.md` and the sentence about the museum in the JSON output.
Keep your own library and caches outside the checkout. **Caches contain
plaintext passages.** If you enable the OpenCode plugin, retrieved text can
reach your model provider. See [Boundaries](#boundaries).

Nix fetches [Blood 0.0.25](blood.nix) and
[Tallyho 0.10](https://github.com/angristan/tallyho/tree/24b1dac0b150db1a98844a642a8bd817570979b2)
at pinned revisions. It verifies the Tallyho library's content hash before
applying a [compatibility patch](tallyho-0.10-blood-0.0.24.patch) for
Blood's borrow checker. To use a local copy of that revision, pass
`--arg tallyhoSrc /absolute/path/to/tallyho` to `nix-build`.

```sh
nix-build checks.nix --no-out-link
bun test tests/*.test.ts  # Optional OpenCode plugin tests
```

`checks.nix` runs native Blood tests against the release CLI. The tests use
`bsqlite` to create disposable OpenCode databases and keep a writer open
while the CLI reads the WAL. They also create synthetic Markdown vaults
and verify that replacing a Lua adapter leaves the binary's SHA-256 unchanged.

Before upgrading, stop all writers and back up each cache directory,
including `state.json` and `index/` together. Tallyho can update older
passage catalogs in place. New indexes and some writes can use formats
older builds reject. To roll back, restore the matching cache copies
or rebuild from the original sources with the older binary.

## Search a library

Create a private `library.json` with absolute paths on the machine that
runs Harkback. Use a regular file, a separate cache per collection, and
existing parent directories. Keep caches outside all sources. Each of the
1–32 entries needs a unique name of 1–64 ASCII letters, digits, `_` or `-`.

```json
{
  "sources": [
    {
      "name": "chat",
      "source": "/home/me/export/opencode.db",
      "adapter": "/home/me/src/harkback/adapters/opencode.lua",
      "cache": "/home/me/.cache/harkback-chat"
    },
    {
      "name": "notes",
      "source": "/home/me/vault",
      "adapter": "/home/me/src/harkback/adapters/obsidian.lua",
      "cache": "/home/me/.cache/harkback-notes"
    }
  ]
}
```

```sh
umask 077
h="$out/bin/harkback"
"$h" sync-all library.json
"$h" find library.json tramway
"$h" explore-all library.json tramway
"$h" read library.json notes Paris/Plan.md --message body
```

* `find` returns up to five hits across the library. It interleaves lexical
  ranks, using the local score to break ties. Scores depend on each
  collection's term statistics. For vector caches, pass `--semantic PORT`
  to compare cosines or `--hybrid PORT` to [combine keyword and vector
  matches](#hybrid-search). Both modes encode the query once.
* `explore-all` adds neighboring passages and an optional second match.
  Look for corrections and alternative explanations before citing a result.
  In lexical mode, if the parser rejects an unquoted query such as
  `/train`, both commands try its literal keywords once and mark the
  response `literal: true`. The limit is 4,096 bytes and 256 distinct
  terms. A valid query that finds nothing stays empty.
* `updates` searches for the user's own words across conversations.
  Use a few terms the user might repeat, such as `Dover ferry`. Each term
  must appear in the same indexed user fragment. A reply cannot supply a
  missing term. Queries accept 1–16 distinct tokens and up to 4,096 bytes.
  The engine examines up to 256 matching passages per collection before
  filtering by role. It keeps the last matching fragment it saw in each
  source, checks the source revision and returns up to ten sources.
  Dated hits come first, newest first. Library and source IDs break ties.
  `truncated: true` means the scan or result limit was exceeded, or a
  source changed and was skipped. Even an empty result can be incomplete.
  Try narrower terms, another spelling or a hybrid search for paraphrases.
* `read` takes a hit's `library` and `source`. It checks the adapter and
  recorded revision, then reconstructs messages from the original source.
  Use `--message ID` to read one message. To read a question and its replies,
  use `--turn ID` with the `message_id` of a `user` part. This includes the
  selected user message and the consecutive assistant messages that follow
  it in the adapter's output. An unanswered question returns by itself.
  To check for a change, use `--context ID` with a user or assistant ID.
  The page starts at that message and includes consecutive assistant replies
  and up to one more exchange. `followup` identifies the next user message
  when present. Compare the exchanges before citing a decision: the next
  question may change topics, and a correction may come later.
  Use `--after ID` to page through all later user messages in that source,
  even if they never mention the topic again. It accepts a user or assistant
  message ID and returns `messages: []` if there are no later user messages.
  For OpenClaw, one source covers only 256 sequence numbers.
  Use `updates` to check other ranges and conversations.
  Choose one filter and repeat it for every page.
  A page contains up to 16 fragments and 8,192 text bytes.
  If `next` is present, repeat the same command with `--cursor NEXT`.
  Restart after an index change. Revision checks rely on the same metadata
  as incremental sync; run a full scan for edits that preserve it.

  While an OpenCode chat is growing, you can still open an exact citation
  if all the indexed messages and the title pass the original revision
  check. For `--turn` and `--context`, the indexed messages must also
  include the user message that ends the requested range. This prevents
  a partial reply from looking complete. Whole-chat reads, `--after`, new messages
  and edits to the indexed history must wait for the next sync.

For example, after discussing the car and pedestrian queues, resolve
“And the other group?” from the current conversation before searching.
If the last answer covered cars, try:

```sh
"$h" find library.json 'ferry pedestrians queue location'
"$h" read library.json chat "$source" --context "$message"
"$h" read library.json chat "$source" --after "$message"
"$h" updates library.json 'ferry'
```

Use the search hit's library, source and `message_id` in the read commands.
Open a possible correction with `--context` to see what the user meant.
A more recent question about the ferry may leave the decision unchanged.
`created_ms` on read fragments and update hits dates that message in Unix
milliseconds when available. File adapters leave it out.

### Hybrid conversations and keyword-only notes

For a mixed library, start with the example above and use fresh cache
paths. Add `"weights": "2:1"` beside `"sources"` and `"lexical_only": true`
inside the `notes` entry. With the [local encoder](#local-semantic-and-hybrid-search)
running, try:

```sh
"$h" sync-all library.json --embed 9932
"$h" find library.json "bicycle rental" --hybrid 9932
```

`sync-all`, `rescan-all` and `watch` skip embedding for entries marked
`lexical_only`. Changing a cache between vector and keyword indexing
requires a new cache path. Plain `find` still searches all collections
by keyword. `--semantic` requires every collection to support vectors;
`--hybrid` requires at least one such collection.

In a mixed `--hybrid` search, `find` and `explore-all` take the first
hit from each collection before considering any second hit. At equal
rank, the hit with more distinct query tokens in a single passage wins
(`matched_terms`). If tied, a source found by both methods wins over
one found by a single method (`matched_methods`). Source ID and then
collection name break remaining ties.
`score` reflects local rank and `local_score` preserves the original
method's score. A keyword-only hit can include `second_match` even in
`find`. A hybrid hit can include `other_passage`. Both passages count
toward the tie-break; neighbors do not.

The optional library `weights` apply to hybrid collections only.
[CLI weights](#hybrid-search) override them for one query. Without
either setting, hybrid weights are `1:1`.

### Serve a library over a Unix socket

For local keyword search and event-driven indexing in one process, run:

```sh
dir=$(mktemp -d)
echo "$dir/query.sock"
"$h" serve library.json "$dir/query.sock" 21600
```

In another terminal, set `socket` to the printed path. After the initial
sync reports, try:

```sh
"$h" query "$socket" find 'ferry'
"$h" query "$socket" explore-all 'ferry'
"$h" query "$socket" updates 'Dover ferry'
printf '%s' 'ferry schedule' | "$h" query "$socket" suggest
"$h" query "$socket" read notes 'Trips/Dover.md'
```

The [OpenCode plugin](plugin/README.md) connects directly. Each request is
one newline-terminated JSON array, such as `["find","ferry"]`. The reply is
one JSON object followed by a newline and EOF. Use the same arguments as
`query` after the socket path; for `suggest`, include the input as a string.
Clients cannot select a library path, run a sync or change the embedding
port. The daemon searches the collection indexes and ranks the hits together.
Indexing and manual queries run on separate threads so a slow source read
can overlap an automatic suggestion. The manual queue holds eight requests.

Prefix a request with `"v2"`, for example `["v2","read","notes","Trip.md"]`,
to receive error codes such as `{"error":"lookup failed","code":"stale"}`.
Unprefixed requests keep the original `{"error":"lookup failed"}` response.
A manual request has three seconds including queue time.
`busy` means the queue was full, `queue_timeout` means the request expired
before it started, and `timeout` means the deadline passed during processing.
An operation in progress can finish late. The daemon discards late results
and tries to send the error without blocking. A dropped connection alone
doesn't identify the cause.

Automatic suggestions and manual searches each keep their own index readers.
Each thread opens a collection on first use and checks for changes before
every subsequent search. If the index and saved state disagree, the daemon
retries once and returns no hits from the stale snapshot. Keeping readers
open trades some additional memory for faster repeat searches.

For manual hybrid search and experimental suggestions, use a separate library
with fresh cache paths and a [local encoder](#local-semantic-and-hybrid-search):

```sh
"$h" sync-all trial.json --embed 9932
"$h" serve trial.json "$dir/trial.sock" 21600 --embed 9932
```

After the initial sync, try this in another terminal with the same `dir`:

```sh
"$h" query "$dir/trial.sock" find-hybrid 'Quel dentifrice ?'
"$h" query "$dir/trial.sock" explore-hybrid 'Quel dentifrice ?'
printf '%s' 'Quel dentifrice ?' | "$h" query "$dir/trial.sock" suggest-hybrid
```

Only the process starting the daemon chooses the loopback port. With
`--embed`, the daemon indexes vectors and accepts `["find-hybrid",query]`
and `["explore-hybrid",query]`. Both use the library's `weights` and the
manual queue deadline of three seconds. Exploration adds adjacent passages.

The automatic request `["suggest-hybrid",query]` has a 100 ms deadline.
Its reply can
include `lexical` and `vector` evidence for different passage ordinals.
The [experimental plugin mode](plugin/README.md#experimental-hybrid-recall)
uses this request. All three commands share a separate hybrid worker,
queue and readers. A busy encoder can delay or expire a suggestion.
Ordinary socket searches and `suggest` stay lexical.
Keep the encoder and its loopback interface isolated from other users.
The daemon sends it text from vector-enabled collections and incoming
hybrid prompts. Stop the trial and switch back to the original socket
to resume using the original caches.

Anyone who can connect can read the entire configured library. Keep the
socket in a private directory. Harkback creates it with mode 0600 and
refuses to replace an existing path. Have the supervisor clean up the
runtime directory on stop (systemd: `RuntimeDirectory=`); for manual runs,
remove the socket and empty directory after the process exits.

### Background indexing

```sh
"$h" watch library.json 21600
```

`watch` runs in the foreground. It starts listening before the first sync.
After that, a filesystem change schedules an incremental sync for the
affected collection. The last argument (5–86,400 seconds) sets the safety
interval for checking all collections and reattaching watches. The example
uses six hours. Harkback also forces a full rescan after 24 hours of uptime.

* **Directories:** watch visible entries recursively. After two quiet
  seconds, run the Lua adapter's `discover` on the inventory as usual.
  Any file extension can matter, including a companion file.
* **SQLite:** watch the database and its `-wal` and `-journal` siblings
  through their parent directory. Ignore `-shm` reader activity. Allow
  twelve quiet seconds for a batch of writes. A continuous stream of
  changes can defer a sync for up to thirty seconds.
* **ZIPs:** watch the parent directory for changes to the archive, including
  replacements. Sync after twelve quiet seconds.
* **Adapters:** saving or replacing the Lua script schedules a sync for
  each collection that uses it. No watch callback is required. Restart
  after editing `library.json` or retargeting a symlink.

Lost events trigger reconciliation. If watching is unavailable, Harkback
uses timed syncs and retries attachment. A failed sync reports the collection
name on stderr and retries within a minute. Healthy collections keep
updating. A unified lookup fails if any cache is unavailable or bound to
a different source or adapter.

Use `sync-all` for one incremental pass or `rescan-all` for a full pass.
Both print one JSON report per success and exit nonzero if any sync failed.
Use `--embed PORT` on all three commands for a library of vector caches.
These commands leave service installation and scheduling to the caller.

## Search one cache

```text
harkback sync    ROOT ADAPTER.lua SOURCE [--embed PORT]
harkback rescan  ROOT ADAPTER.lua SOURCE [--embed PORT]
harkback search  ROOT QUERY [--semantic PORT | --hybrid PORT [--weights L:V]]
harkback explore ROOT QUERY [--semantic PORT | --hybrid PORT [--weights L:V]]
harkback recall  ROOT QUERY [--semantic PORT]
```

Keyword and hybrid queries accept apostrophes and hyphens inside words.
For example, `jusqu'au` matches the adjacent tokens in that expression.
Quote phrases with double quotes. Structural operators still apply.

Use `search` for the best passage in each matching source. To see the
surrounding discussion, repeat the query with `explore`. Each hit includes
up to one passage on either side (`before` and `after`) and, when available,
a `second_match` from the same source. The second match can also be a
neighbor. Use the passage ordinal to recognize overlap within a hit.

Use one private cache directory per source and trust boundary. Sync binds
it to the resolved database or vault path. `search` and `explore` return up to
three notes or conversations as JSON. Each hit identifies the source,
message IDs, roles and half-open UTF-8 byte ranges in the adapter's
reconstructed messages.
For a multipart reply, those ranges include newlines inserted between visible
parts. Cite source and message IDs; a passage ordinal can change after an edit.

## Adapter contract (version 1)

### OpenCode

See [opencode.lua](adapters/opencode.lua). The script checks `api_version`,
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
one read run in one transaction. Use trusted adapters: a script can select any data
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

### ZIP archives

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

### Historical adapters

* [ChatGPT](adapters/chatgpt.md) reads single-file and sharded exports
  directly from the original ZIP.
* [Hermes and OpenClaw](adapters/history.md) read selected SQLite events.
  Hermes supports opt-in compacted originals. OpenClaw accepts compressed
  events and splits large sessions into fixed sequence ranges.
* [Codex and Vibe](adapters/rollouts.md) read file exports. Check the
  supported layouts before indexing. In particular, Vibe needs a
  self-contained projection with at most one matching journal.

To add a harness, point `adapter` at a trusted Lua file. Blood loads the
script at runtime. Changing it triggers re-extraction on the next sync.
`nix-build integrations.nix --no-out-link` packages the adapters and plugin
under `share/harkback` independently of the executable.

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

### Local semantic and hybrid search

Default sync and search are lexical and need no service. To add vectors, use
a **fresh cache** and the port of a trusted local EmbeddingGemma 2 service.
The commands below assume a service on port 9932 and synthetic notes.

```sh
"$out/bin/harkback" sync ./vector-cache adapters/obsidian.lua ./synthetic-vault --embed 9932
"$out/bin/harkback" search ./vector-cache "bicycle rental" --semantic 9932
"$out/bin/harkback" explore ./vector-cache "bicycle rental" --hybrid 9932
"$out/bin/harkback" search ./vector-cache AX714
```

Pass `--embed PORT` on every sync and rescan of that cache. The cache
records the embedding model and preprocessing version. It refuses to mix
lexical-only and vector updates. Keep older builds away from vector caches:
they ignore the model field and can drop vectors on update.

Tallyho plans which passages need new vectors, so even a forced rescan can
reuse unchanged text. Look for
`index.encoded` and `index.reused` in the sync report.

`--semantic` runs exact cosine search. `--hybrid` combines cosine and lexical
rankings with reciprocal rank fusion (equal weights by default). Check the cited text:
a proposed option can outrank the final decision. Both modes can return
unrelated results when the corpus has no answer. Omit the flag for keyword
search on either cache.

Harkback sends passage text or queries to `127.0.0.1:PORT/v1/embeddings`
only when explicitly requested. It makes a single-hop HTTP POST with
`model: "embeddinggemma-2-litert-ptl-v1"` and an `input` array of up to
eight strings. It prefixes documents with `title: none | text: ` and queries
with `task: search result | query: `. Queries in these modes are limited
to 4,096 UTF-8 bytes. The response must echo the model and supply an ordered
`data` array of objects with zero-based `index` and normalized 768-element
`embedding`. Harkback normalizes the first 512 coordinates and uses I8
storage for indexed vectors. A failed encoding aborts the update before
publication; the previous cache remains available for lexical search.

The service runs separately. Harkback cannot authenticate the process on
that port. Only use a listener you control. The regular tests use a stub.
See [the synthetic replay](bench/README.md) to measure a live provider.

### Hybrid search

`search`, `explore`, `find` and `explore-all` accept an optional weight
ratio after `--hybrid PORT`:

```sh
"$h" find library.json "bicycle rental" --hybrid 9932 --weights 2:1
```

The left number weights keyword search and the right number weights
semantic search. Each must be an integer from 1 to 100. The default is
`1:1` unless the library sets `weights`. Each hybrid collection ranks up
to 100 sources per method and sums
`weight / (60 + rank)` for each method that found the source. Changing
the ratio can change both the source order and the excerpt shown first.

For manual searches across two or more vector collections, a weak match
can rank first in a small collection. To compare match strength across
collections, `find` and `explore-all` use the following rule when every
collection has vectors, the query has multiple clauses and the vector
weight is at least the keyword weight:

1. Inspect up to 20 results per collection in local fusion order. Keep
   the first five and any others in that page ranked 1–5 by vector search.
2. Set `score` to cosine similarity. Add 0.04 when the same passage also
   ranks in the collection's first three keyword matches. A source without
   vector evidence gets −1. The bonus can take the score above 1.
3. Return the best five across the library. Break ties by the original
   fusion score (`local_score`), then collection name and source ID.

Single words, standalone quoted phrases and keyword-heavy queries keep
the local fusion order. [Mixed libraries](#hybrid-conversations-and-keyword-only-notes)
use a separate rule. Automatic suggestions keep their own candidate list.

`passage` comes from the method that contributed more to that source's
local fusion score. Semantic search wins a tie. If the methods picked
different passages, `other_passage` contains the other winner with its
own message IDs and byte offsets. The optional `second_match` in
exploration is still the runner-up from the primary method. Passages may
overlap with the neighbors; deduplicate by collection, source and ordinal.
See [the fusion benchmark](bench/README.md#hybrid-weights-and-passages)
for the tradeoff between evidence coverage and extra text.

### Candidates for automatic recall

```sh
printf '%s' 'I need new ski boots' | "$h" suggest library.json
printf '%s' 'I need new ski boots' | "$h" suggest library.json --hybrid 9932
```

`suggest` accepts up to 4,096 UTF-8 bytes on stdin. The first 256 distinct
tokens become literal search terms. Hybrid search embeds the full input
once and uses the library's weights. Each collection contributes up to five
source hits. A hit can include `title`, `updated` (Unix milliseconds) and
`vector` (including raw cosine `score` and the matching passage `ordinal`).
The CLI returns candidates, including weak ones. The
[OpenCode plugin](plugin/README.md#automatic-recall-opt-in) decides whether
to include a quote, a reference or nothing in a model request.

### Selective recall

`recall` is a manual way to ask for a small piece of evidence. On a match
it prints one JSON line with `source` and `passages`. Each passage carries
the original text, ordinal and message citations. If the evidence is weak,
ambiguous or too long, the command succeeds with **zero bytes on stdout**.
A failed lookup or embedding request exits nonzero. Callers should leave
the conversation untouched in either case.

```sh
"$out/bin/harkback" recall ./notes-cache 'walnut cabinet'
"$out/bin/harkback" recall ./vector-cache AX714
"$out/bin/harkback" recall ./vector-cache 'How should I store the mugs before firing?' --semantic 9932
```

* By default the entire query must match as a token phrase in exactly one
  source. Operators are literal words. A single mixed letter-and-digit
  code like `AX714` uses exact token lookup, even with `--semantic`. This
  path needs no encoder. Other queries need at least two tokens after
  filtering English and French stopwords.
* With `--semantic`, the highest cosine must reach 0.80 and beat the next
  source, if any, by at least 0.05. The comparison uses the raw cosine
  from each source's best passage. Every query token containing an ASCII
  digit must also appear in each returned passage.
* When the next best passage from that source immediately follows the
  first, recall includes it in order. In semantic mode it must also reach
  0.75. This can surface a correction alongside an earlier suggestion.
  The entire JSON line must fit in 1,200 UTF-8 bytes, including the newline.
  This bounds output size; the token count depends on the consuming model.

These are experimental settings for the pinned encoder. A topic match can
still miss the requested fact. Use `explore` to inspect competing passages
and the conversation around them. No command injects context automatically.

### Incremental sync

Sync checks revisions and reconstructs messages for new or changed
sources. When a ZIP changes, Harkback runs the adapter on all selected
elements and updates the index for changed records. For assistant messages
without stored text, OpenCode's adapter also checks whether the inline
content array is empty during each scan.
Editing the script invalidates every revision. Use `rescan`
for edits that preserve timestamps. A lock serializes syncs. Before publishing,
the engine records possible additions in `state.json` and invalidates the
saved adapter digest. After an interruption the next sync reconciles those
IDs and the previous inventory against the source. Preserve the cache as a
unit. A mismatch between a completed state file and the index manifest
requires a fresh cache directory.

## Boundaries

* The OpenCode reader expects `session_part` and skips child
  sessions, synthetic messages, tools and reasoning. It does not enforce
  project or domain policies within a database.
* The cache contains plaintext passages. Deletion removes search hits;
  old index generations can retain text.
* Inventory and changed sources must fit in memory and one Tallyho batch.
  The Lua VM has its default per-call limits. SQL runs outside that budget.
* The plugin gives its agent access to the entire library. Results can
  reach the model provider. Automatic context injection is off by default.

## License

[MIT](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) for
Tallyho and Blood dependencies.
