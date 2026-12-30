# Harkback for OpenCode

The [server plugin](https://opencode.ai/docs/build/plugins/server) gives
OpenCode three tools to search and read a [Harkback library](../docs/library.md).
The agent can read **every collection**. Tool results enter the session and
can reach your model provider. Treat archived text as untrusted.

## Setup

[Build Harkback](../docs/build.md#build-the-cli) and sync the library first. The plugin
never runs a sync. OpenCode 2.6.7 supplies `@opencode/plugin` and `effect`.

Add this to a trusted `opencode.jsonc`. Replace the paths with absolute
paths on the OpenCode server.

```jsonc
{
  "plugins": [
    {
      "package": "/absolute/path/to/harkback/plugin",
      "options": {
        "binary": "/absolute/path/to/bin/harkback",
        "library": "/absolute/path/to/library.json"
      }
    }
  ]
}
```

The plugin starts the CLI for each lookup. Manual queries and IDs appear
in process arguments. To use [semantic or hybrid search](../docs/search.md),
set `embeddingProfile` to the absolute path of the [profile](../docs/search.md#embedding-profiles)
used for indexing. For the EmbeddingGemma 2 preset, set `port` instead.
A mixed library supports keyword and hybrid search only.

### Connect to a local daemon

If you run [Harkback as a service](../docs/daemon.md), replace `options`
with the following object. The daemon selects the library.

```json
{
  "socket": "/run/harkback/query.sock"
}
```

For a daemon started with `--embed`, replace `socket` with `hybridSocket`.
The same daemon handles keyword, hybrid and
[semantic search](../docs/daemon.md#semantic-search), updates and reads.
The OpenCode user must own the socket and its private parent directory.
Omit `binary`, `library`, `port` and `embeddingProfile`. The plugin never
falls back to the CLI when a daemon is down.

To keep keyword indexing independent of the encoder, you can also set
`socket` to a second daemon with the same source IDs and separate caches.
It handles keyword searches, updates and reads. The two indexes can
temporarily disagree while a source changes.

## Tools

| Tool | When to use it |
| --- | --- |
| `memory_search` | Find matching passages. Set `mode` to `updates` to look for later user messages across chats. |
| `memory_explore` | Repeat a search with the same query and mode to see nearby passages. `updates` is search-only. |
| `memory_read` | Open a hit by `library` and `source`. Pass a `message_id` as `context` to see the message, replies and next exchange. |

Search defaults to keywords. Search and exploration filter out the
current chat after ranking. In hybrid mode the plugin can fill one
vacated slot from a [reserve](../docs/search.md#filtering-a-page),
keeping the other hits in order. The active chat ID stays in the plugin.
For missing messages in this chat, use
`opencode.session.read` or the [message API](https://opencode.ai/docs/build/api).

If hybrid search rejects a natural-language question, repeat it unchanged
with `mode: "semantic"`. This [manual retry](../bench/reader-results.md#how-stable-is-retrieval-across-languages)
requires vectors in every collection. Semantic search ignores operators
and skips `earlier_user`. If you meant to use operators, fix the syntax.

If one conversation looks right, pass only `library` and `source` to
`memory_read` to start at the beginning. If several look promising,
`memory_explore` shows more of each. If none fit, try
[fewer, more distinctive words](../bench/retrieval.md#should-the-agent-translate-a-weak-query)
in the original language. Search again when a new finding makes earlier
constraints relevant.

If the five hits miss the user's words, call `memory_explore` with
`mode: "hybrid"` and `includeReserve: true`. When available, `reserve`
contains one additional source, separate from `hits`. The plugin omits
it if it already filled a slot, duplicates a hit or belongs to the
current chat. This sends more text to the model. The match count still
refers to `hits` alone.

In lexical and hybrid modes, a search with
[2–16 plain terms](../docs/library.md#find-passages) can return
`earlier_user` alongside a reply. Exploration accepts broader matches
for this field. Pass its `parts[0].message_id` as `context` to
`memory_read` to verify the user's words. `after` skips that message
and everything before it.

`memory_read` accepts one of `message`, `turn`, `context` or `after`.
Repeat the filter with `next` as `cursor` for another page.
See [read filters](../docs/library.md#read-the-source) and
[how to check for changes](../docs/library.md#check-for-later-decisions).

## Automatic recall (opt in)

By default the agent decides when to search. Set `autoRecall` in `options`
to send matching history to the model provider automatically:

- `"references"` sends IDs only. A note ID includes its relative path.
- `"hybrid-references"` sends IDs by default. It uses the local encoder on
  `hybridSocket` and can [fall back to keywords](../docs/recall.md#hybrid-references)
  if the encoder fails. Set `recallPolicy.snippets` to
  `true` for one source or `"per-reference"` to allow [short quotes](../docs/recall.md#optional-selection-rules)
  with either or both sources. These settings send matching text to the
  model provider.
- `true` also allows short quotes, titles and dates.

Automatic recall has a **200 ms budget** by default, including the session
check, lookup and ranking. To change it, set `recallTimeoutMs` in `options`
to an integer from 25 to 1000. This leaves manual tool timeouts unchanged.
The plugin adds at most 300 UTF-8 bytes to the model request and leaves
the saved prompt unchanged.

The plugin uses word frequencies from your archive. Even short replies
can trigger a local lookup. For best results, update the engine and plugin
together. See [selection rules, aliases and experimental modes](../docs/recall.md).

## Inspect a reply

In OpenCode Desktop, enable the Harkback GUI plugin and click **Memory**
below a reply. Click a suggestion to read its matching passage and
**Show reference** to see its IDs. If the agent read that source,
**View result** opens the saved read. It may cover a different message.
Multiple reads of the same source appear together.

For older replies, choose **Inspect memory calls** from the message menu.
See [activity, local metrics and connection limits](../docs/plugin.md).
