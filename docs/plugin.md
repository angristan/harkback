# OpenCode activity and diagnostics

## Memory in Desktop

The [plugin](../plugin/README.md) shows automatic suggestions, lookup
times, manual queries and result counts. Expand **Memory** to see a short
preview of each suggestion. Click a suggestion to read and copy the matching
passage, then **Show reference** for its path and message ID. **View result**
opens the agent's saved read of that source. If the agent read it several
times, click the read count to inspect each call. Hover over **Memory**
for the recall time.
**Literal** marks a retry after the keyword parser rejected
a query. **Updates** marks a search of user messages. **Raw data** shows
the saved tool input and result.

The server keeps up to 128 turns in memory, with 32 calls per turn and
query previews of up to 160 characters. The session summary omits passage
text and titles. Expanding **Memory** requests that turn's cached previews
over `server-rpc`. Each excerpt contains up to 2,048 characters from the
original match. The plugin hides some common credential patterns, but
previews can contain private text. Opening a preview adds nothing to the
model request. It neither runs a search nor counts as an agent read.
Reloading clears summaries and previews.
**Inspect memory calls** uses up to 256 recent session messages.
Saved results can be truncated and omit automatic suggestions.

## Connection limits

Update the CLI or any running daemons before the plugin. Older readers may
reject `updates`, `--after`, `--context` or [semantic socket commands](daemon.md#semantic-search).
Each socket lookup uses a new connection. Manual requests use `v2` for
detailed errors. Automatic recall uses `v3` to send its
[remaining budget](recall.md#time-budget). If an
older daemon rejects the version, the plugin retries once without it
within the original deadline. Semantic commands skip this retry because
they require a daemon that already supports `v2`.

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
count when available. Search and exploration include the mode. Reads record
the filter (`source`, `message`, `turn`, `context` or `after`) and mark the
current chat with `self`. The first nonempty read of each source
suggested in the same turn sets `opened` to true. A read may target a
different message or result from a separate search. An open cannot prove
that a suggestion influenced the answer.

Automatic lookups record `ok` for suggestions, `empty` for abstentions and
`failed` for errors or timeouts. Skipped prompts and cached retries add no
rows. Failures can include a fixed `reason` code such as `stale` or `timeout`.

For automatic recall, `ms` runs from the start of the root session check
through selection or failure. Rounded stage durations add up to `ms`:
`rootMs` covers the session check, `prepareMs` query preparation, `lookupMs`
the first lookup including decoding, `fallbackMs` a keyword retry and
`selectMs` selection including any reranking. Only stages reached appear;
zero means the stage ran within one rounding interval. A failure includes
time spent in the unfinished stage, even if work continues after timeout.

With `hybrid-references`, both attempts share one row. `fallbackReason`
identifies the hybrid error that triggered a retry. Completed lookups record
`mode: "hybrid"` or `mode: "lexical"` for a keyword fallback. Only when the
plugin's abort timer fires does the row include elapsed `timerMs` and its
lateness `timerLateMs` relative to the budget minus 15 ms. These overlap
the stage durations. A reader timeout or elapsed-time check can finish
before the callback runs. A late timer shows that the plugin couldn't run
its callback on time. `lookupMs` includes queueing, inference and transport;
it can't tell you which of those was slow.

The files omit timestamps within the day, prompts, queries, source names,
identifiers and error text.
Recording is best effort: the plugin drops writes on I/O errors, unsafe
permissions or a full queue. Reloading can lose in-flight activity.

To count lookups by kind and outcome for one day:

```sh
jq -sr 'group_by([.kind,.outcome])[] | [.[0].kind, .[0].outcome, length] | @tsv' "$metricsDir/$(date -u +%F).jsonl"
```
