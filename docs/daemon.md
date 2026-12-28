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
port. The daemon searches the collection indexes and ranks the hits together.
Indexing and manual queries run on separate threads so a slow source read
can overlap an automatic suggestion. Two workers share the eight-slot
manual queue so a second read can start while the first is running.
Missing and stale references return immediately after verification.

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
with fresh cache paths and a [local encoder](search.md). Save the library
as `trial.json` alongside `library.json`.

```sh
trial="$HOME/.config/harkback/trial.json"
dir=$(mktemp -d)
echo "$dir/trial.sock"
"$h" sync-all "$trial" --embed 9932
"$h" serve "$trial" "$dir/trial.sock" 21600 --embed 9932
```

In another terminal, set `h` and `socket` as above, using the new path:

```sh
"$h" query "$socket" find-hybrid 'Quel dentifrice ?'
"$h" query "$socket" explore-hybrid 'Quel dentifrice ?'
printf '%s' 'Quel dentifrice ?' | "$h" query "$socket" suggest-hybrid
```

Only the process starting the daemon chooses the loopback port. With
`--embed`, the daemon indexes vectors and accepts `["find-hybrid",query]`
and `["explore-hybrid",query]`. Both use the library's `weights` and the
manual queue deadline of three seconds. Exploration adds adjacent passages.

The automatic request `["suggest-hybrid",query]` has a 100 ms deadline.
Its reply can include `lexical` and `vector` evidence for different passage ordinals.
The [experimental plugin mode](recall.md#experimental-hybrid-recall)
uses this request. All three commands share a separate hybrid worker,
queue and readers. A busy encoder can delay or expire a suggestion.
Ordinary socket searches and `suggest` stay lexical.
Keep the encoder and its loopback interface isolated from other users.
The daemon sends it text from vector-enabled collections and incoming
hybrid prompts. Stop the trial and switch back to the original socket
to resume using the original caches.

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

Pass `--embed PORT` to `watch`, `sync-all` and `rescan-all` for [vector caches](search.md).
