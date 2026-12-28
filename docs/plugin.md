# OpenCode activity and diagnostics

## Memory in Desktop

The [plugin](../plugin/README.md) shows automatic suggestions, lookup
times, manual queries and result counts. Click a source for its path and
message ID. **Literal** marks a retry after the keyword parser rejected
a query. **Updates** marks a search of user messages. **Raw data** shows
the saved tool input and result.

The server keeps up to 128 turns in memory, with 32 calls per turn and
query previews of up to 160 characters. Opening the footer requests a
summary over `server-rpc`. It runs no searches. Reloading clears the
summaries. **Inspect memory calls** uses up to 256 recent session messages.
Saved results can be truncated and omit automatic suggestions.

## Connection limits

Update the CLI or primary daemon before the plugin. Older readers may
reject `updates`, `--after` and `--context`. Each socket lookup uses a new
connection. Manual requests use `v2` for detailed errors. Automatic recall
uses `v3` to send its [remaining budget](recall.md#time-budget). If an
older daemon rejects the version, the plugin retries once without it
within the original deadline.

- Manual calls time out after 30 seconds. The daemon has a separate
  [three-second deadline](daemon.md#serve-a-library-over-a-unix-socket).
  Cancellation closes the connection or stops the CLI.
- The response limit is 1 MiB. Errors omit arguments and diagnostics.
- Socket requests allow 32,768 UTF-8 bytes including JSON escaping and the
  newline. Paths allow 107 bytes on Linux and 103 elsewhere.

## Local recall metrics

Set `metricsDir` to an absolute path in a trusted, private location to
enable daily UTC `YYYY-MM-DD.jsonl` files. Omit it to disable recording.
Use a dedicated directory without symlinks. The plugin creates the directory
with mode 0700 and files with mode 0600. It appends across plugin reloads.
Remove old files when you no longer need them.

Each lookup records its kind, outcome, duration in milliseconds and result
count when available. Search and exploration include the mode. Reads mark
the current chat with `self`. The first nonempty read of each source
suggested in the same turn sets `opened` to true. A read may target a
different message or result from a separate search. An open cannot prove
that a suggestion influenced the answer.

Automatic lookups record `ok` for suggestions, `empty` for abstentions and
`failed` for errors or timeouts. Their duration includes the session check
and result selection. With `hybrid-references`, a completed lookup records
`mode: "hybrid"` or `mode: "lexical"` for a keyword fallback. Both attempts
share one row. Skipped prompts and cached retries add no rows.
Failures can include a fixed `reason` code such as `stale`, `missing` or
`timeout`.
The files omit prompts, queries, source names, identifiers and error text.
Recording is best effort: the plugin drops writes on I/O errors, unsafe
permissions or a full queue. Reloading can lose in-flight activity.

To count lookups by kind and outcome for one day:

```sh
jq -sr 'group_by([.kind,.outcome])[] | [.[0].kind, .[0].outcome, length] | @tsv' "$metricsDir/$(date -u +%F).jsonl"
```
