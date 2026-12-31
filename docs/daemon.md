# Background indexing

Use `watch` to keep a [library](library.md) current, or `serve` to add a
Unix socket for the [OpenCode plugin](../plugin/README.md) and other clients.
Both run in the foreground. Use `h` and `library` from the [library setup](library.md).
`21600` sets a six-hour interval between checks of all collections.

## Serve a library over a Unix socket

Anyone who can connect can read the entire library. Keep the socket in a
private directory. Harkback creates it with mode 0600 and refuses to replace
an existing path. Remove the socket and directory after exit, or let systemd
manage the directory with `RuntimeDirectory=`.

```sh
dir=$(mktemp -d)
echo "$dir/query.sock"
"$h" serve "$library" "$dir/query.sock" 21600
```

In another terminal, set `h` to the CLI path and `socket` to the printed
path. After the first sync, try:

```sh
"$h" query "$socket" find 'ferry'
"$h" query "$socket" explore-all 'ferry'
"$h" query "$socket" updates 'Dover ferry'
printf '%s' 'ferry schedule' | "$h" query "$socket" suggest
"$h" query "$socket" read notes 'Trips/Dover.md'
```

The [OpenCode plugin](../plugin/README.md) connects directly. Each request is
one newline-terminated JSON array, such as `["find","ferry"]`. The reply is
one JSON object followed by a newline and EOF. Use the same arguments as
`query` after the socket path; for `suggest`, include the input as a string.
Clients cannot select a library path, run a sync or change the embedding
[profile](search.md#embedding-profiles). The daemon ranks hits across collections.

### Concurrency and deadlines

The listener watches up to 32 incomplete requests at once. Each client
has 75 ms to send a line. A complete request can run while other clients
are still writing. The daemon closes excess connections and malformed
lines. Indexing runs on its own thread.

An isolated recall goes to a dedicated worker so it can reuse the same
open indexes. Overlapping recalls can run on any lexical worker. They
have eight waiting slots, separate from the eight for manual queries.
When both queues have work, one worker favors manual queries and the
rest favor recall.

Each worker opens an index per collection on first use and checks for
changes before each search. If the index and saved state disagree, the
worker retries once and returns no stale hits.

By default, `serve` starts one lexical worker per available CPU, with a
minimum of two and a maximum of three. `--embed` adds one dedicated
vector worker. To set the total explicitly, add `"maxConcurrentQueries": 4`
at the top level of `library.json` and restart the daemon. The range is
2–16 (3–16 with `--embed`); zero or omission selects the default.
Extra workers can improve burst latency but retain more open indexes.

Manual requests have three seconds including queue time. Prefix a request
with `"v2"`, for example `["v2","read","notes","Trip.md"]`, to receive
errors such as `{"error":"lookup failed","code":"stale"}`. Unprefixed
requests keep the original `{"error":"lookup failed"}` format.

For `suggest` and `suggest-hybrid`, `v3` adds the caller's remaining
budget in whole milliseconds as a string, for example
`["v3","suggest","ferry schedule","170"]`. The daemon accepts 1–1000 ms
and counts from socket acceptance through intake, queueing and execution.
Older suggestion formats use 200 ms. Clients should still enforce their
own [end-to-end deadline](recall.md#time-budget).

`v2` and `v3` report `busy` for a full queue, `queue_timeout` for a
request that expired before work began and `timeout` for a late result.
Reads check the remaining time between verification and message
extractions. An individual SQL query or adapter call can still finish
late. The daemon discards late results and tries to send the error
without blocking. A dropped connection alone doesn't identify the cause.

### Hybrid search

One daemon can serve keyword, hybrid and semantic searches, reads and
automatic suggestions. Start it with a [local encoder profile](search.md#embedding-profiles).
If you already have keyword-only indexes, copy the library file, give each
vector collection a fresh cache path and set `library` to that copy.
Keep the old caches for rollback.

```sh
dir=$(mktemp -d)
echo "$dir/query.sock"
"$h" sync-all "$library" --embed @encoder.json
"$h" serve "$library" "$dir/query.sock" 21600 --embed @encoder.json
```

In another terminal, set `h` and `socket` as above, using the new path:

```sh
"$h" query "$socket" find-hybrid 'Quel dentifrice ?'
"$h" query "$socket" explore-hybrid 'Quel dentifrice ?'
printf '%s' 'Quel dentifrice ?' | "$h" query "$socket" suggest-hybrid
```

The daemon reads the encoder profile once at startup. With
`--embed`, the daemon indexes vectors and accepts `["find-hybrid",query]`
and `["explore-hybrid",query]`. Both use the library's `weights` and the
manual queue deadline of three seconds. Exploration adds adjacent passages.
Both return up to five ranked `hits`. Across vector collections they
can also return a [reserve](search.md#filtering-a-page) for a client
that filters a hit. `suggest-hybrid` uses its own candidate list.

The legacy `["suggest-hybrid",query]` request has a 200 ms deadline.
Its reply can include `lexical` and `vector` evidence for different passage ordinals.
Both [hybrid recall modes](recall.md#hybrid-references) send `v3` with the
remaining budget. All vector lookups share a worker, queue and readers.
A busy encoder can delay or expire a suggestion.
Keyword workers handle ordinary searches, reads and `suggest` even
while the encoder is busy. If embedding fails, the last published index
stays searchable. Changes that need new vectors wait for a successful sync.
If the daemon itself stops, all lookups on that socket stop.

Keep the encoder and its loopback interface isolated from other users.
The daemon sends it text from vector-enabled collections and incoming
hybrid and semantic queries.

### Semantic search

If hybrid search rejects a natural-language question, retry the same text
with `find-semantic`. Use `explore-semantic` for adjacent passages.

```sh
"$h" query "$socket" find-semantic 'Which platform for the 07:30 train?'
"$h" query "$socket" explore-semantic 'Which platform for the 07:30 train?'
```

Both use the daemon's encoder and the same three-second manual deadline.
Every collection must support vectors. Like [CLI `--semantic`](search.md#embedding-profiles),
these commands skip keyword parsing and rank by cosine alone. If you meant
to use filters or other operators, correct the hybrid query instead.

## Watch for changes

```sh
"$h" watch "$library" 21600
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
uses timed syncs and retries attachment. If SQLite is busy on open or
`BEGIN`, Harkback waits 2, 5, 12 and 25 ms between attempts. Indexing
allows two more waits of 50 and 100 ms. Successful sync reports include
`sqlite_retries` when a retry was needed. A failed sync reports the
collection and error category on stderr and retries within a minute.
Healthy collections keep updating. A unified lookup
fails if any cache is unavailable or bound to a different source or adapter.

Pass `--embed @encoder.json` to `watch`, `sync-all` and `rescan-all` for [vector caches](search.md).
