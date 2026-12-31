# Search a library

A library groups collections under names you choose. Each collection has
one source, a [Lua adapter](adapters.md) that reads it and a private
cache. Keep caches outside the checkout and all source directories.
They contain plaintext, including passages from older index generations.

Keep `library.json` private and outside the checkout. Start with a new
file in a directory you control:

```sh
umask 077
mkdir -p "$HOME/.config/harkback"
library="$HOME/.config/harkback/library.json"
```

Save this example as a regular file at `$library`. Replace the paths with
absolute paths on the machine running Harkback. The parent directories
must exist. A library accepts 1–32 collections. Names must be unique and
contain 1–64 ASCII letters, digits, `_` or `-`.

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

From the checkout, [build the CLI](build.md#build-the-cli) and run:

```sh
"$h" sync-all "$library"
"$h" find "$library" tramway
"$h" explore-all "$library" tramway
"$h" read "$library" notes Paris/Plan.md --message body
```

The last command assumes a note at `Paris/Plan.md`. Substitute the
`library` and `source` from a hit. For a conversation, use a `message_id`
from `passage.parts` instead of `body`.

## When should an agent search?

After inspecting the current evidence, ask which past constraint or
experience could change the recommendation. Search for that specific
gap. If the evidence settles the next step, answer directly.
You can add these [optional instructions](../examples/agent-instructions.md)
to your agent. [See how we tested them](../bench/agent-recall.md#after-inspection).

If none of the results fit, retry with fewer, more distinctive words.
Use the [original language](../bench/retrieval.md#how-often-did-a-translated-question-find-the-source)
if you know it.

## Find passages

`find` returns up to five ranked results in `hits`. Keyword search
interleaves collections by rank and uses the local score to break ties.
`explore-all` also shows neighboring passages and a second match when
available. For [vector indexes](search.md), use `--semantic ENCODER`
to compare cosines or `--hybrid ENCODER` to combine both rankings.
Both modes encode the query once. `ENCODER` is an
[embedding profile](search.md#embedding-profiles) such as `@encoder.json`
or a port number for the EmbeddingGemma 2 preset. Hybrid results can
include a separate [reserve](search.md#filtering-a-page) for clients
that filter out a source after ranking.

For a simple keyword or hybrid query with 2–16 terms, a hit containing
an assistant reply can include `earlier_user`. This fragment comes from
the same conversation, with its own `parts` and `ordinal`. Read the cited
message with `--context` and [check for later decisions](#check-for-later-decisions).

Harkback checks up to 64 earlier keyword matches per hit. It skips
passages already shown and requires two distinct query terms in the
user's own words. Less frequent terms carry more weight. `find` prefers
a fragment with a distinctive term. Otherwise it checks the highest-scoring
combination of common words. The combination must itself be rare and
carry at least as much weight as the rarest query term. If the winning
passage has a distinctive match, `find` can fall back to the immediately
preceding passage among those checked.

Distinctiveness depends on the other passages in that collection, so a
common word in a less represented language can still qualify.

In [hybrid search](search.md#how-results-are-ordered), a collection's
strongest vector match can be an assistant reply in another language.
If the winning passage contains only the assistant's words and no
earlier keyword match qualifies, Harkback can reuse the query vector
to look for earlier evidence. This requires vectors in every collection
and at least as much vector as keyword weight.

The earlier passage must contain only the user's words and beat the
next source in that collection by cosine. Among strong matches,
words shared with the reply help select the fragment. A fragment
already visible elsewhere in the hit isn't repeated in `earlier_user`.
The daemon can skip optional citations near its deadline.

If the first search found a reply but missed the original question,
[try the same query](../bench/retrieval.md#does-an-earlier-user-message-help)
with `explore-all`. It also accepts common matches.

In keyword mode, if the parser rejects an unquoted query such as `/train`,
both commands retry once with literal keywords and set `literal: true`.
The limit is 4,096 bytes and 256 distinct terms. A valid query with no
hits stays empty.

In hybrid mode, Harkback can retry a rejected plain query without
standalone Unicode punctuation such as `«` and `»`. This only changes
keyword parsing. The encoder receives the original text. For a
natural-language question that still fails, try
[semantic search](../bench/multilingual.md#when-does-cosine-alone-help).

## Read the source

`read` verifies the adapter and revision, then reconstructs the messages.
Choose one filter, or omit it to page through the full source.

If several hits look promising, [explore the same query](../bench/reading.md)
to see more of each. If you know which source to check, `--context` starts
at the cited message. To look further back, omit the filter and read
from the beginning. In OpenCode, call `memory_read` with just `library`
and `source` for the first page.

| Filter | Returns |
| --- | --- |
| `--message ID` | One message. |
| `--turn ID` | A user message and any consecutive assistant replies. |
| `--context ID` | A user or assistant message, consecutive assistant replies and up to one more exchange. `followup` identifies the next user message. |
| `--after ID` | Only later user messages in this source, in order. Accepts a user or assistant ID. |

Pages hold up to 16 fragments and 8,192 text bytes. If the response includes
`next`, repeat the command with the same filter and `--cursor NEXT`.
Restart after an index change. `created_ms`, when present, gives Unix
milliseconds. File adapters omit it.

As an OpenCode conversation grows, a citation stays readable if the title
and indexed messages still pass the revision check. For `--turn` and
`--context`, the indexed prefix must also include the user message that
ends the range. Whole-chat reads, `--after`, new messages and edits to
the indexed history must wait for the next sync.

OpenCode checks the whole conversation's revision on each page. For
`--message`, `--turn` and `--context`, it uses the [verified message
order](adapters.md#opencode) to skip unrelated replies. Each selected
message is still decoded in full, even if it spans several pages.

## Check for later decisions

If “What about pedestrians?” follows a discussion of ferry queues, include
the subject in the query:

```sh
"$h" find "$library" 'Dover ferry pedestrian queue'
```

For a hit in `chat`, set `source` to the hit's `source` and `message` to
a `message_id` from its passage. Check the reply, then look for corrections
in that chat and across the library:

```sh
"$h" read "$library" chat "$source" --context "$message"
"$h" read "$library" chat "$source" --after "$message"
"$h" updates "$library" 'Dover ferry'
```

`updates` looks for all the keywords in one user fragment across
conversations. Open a hit with `read --context` to see whether it changes
the decision. `--after` only covers that source, which can be as short as
one 256-sequence range in OpenClaw.

Queries accept 1–16 distinct tokens and up to 4,096 bytes. For each
collection, Harkback checks up to 256 matching passages before filtering
by role. It verifies revisions and keeps the last matching user fragment
it saw per source. It returns up to ten sources, newest dated hits first,
breaking ties by library and source ID.

`truncated: true` means Harkback hit a limit or skipped a changed source.
Even an empty result can be incomplete. Narrow the query or sync again.
For paraphrases, try [hybrid search](search.md#hybrid-search).

## Search one cache

```text
harkback sync    ROOT ADAPTER.lua SOURCE [--embed ENCODER]
harkback rescan  ROOT ADAPTER.lua SOURCE [--embed ENCODER]
harkback search  ROOT QUERY [--semantic ENCODER | --hybrid ENCODER [--weights L:V]]
harkback explore ROOT QUERY [--semantic ENCODER | --hybrid ENCODER [--weights L:V]]
harkback recall  ROOT QUERY [--semantic ENCODER]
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

## Keep the index current

Run `sync-all` again after changes, or use [background indexing](daemon.md).
Use `rescan-all` for a full pass. Both commands print one JSON report per
successful collection and exit nonzero if any sync failed.

Sync reconstructs new and changed messages. Changing the adapter forces
a full extraction. For a changed ZIP, Harkback reads every selected record
and updates the index for those that changed. Use `rescan` or `rescan-all`
if an edit preserved the metadata used to detect changes.

A lock serializes syncs. Harkback records pending additions in `state.json`
before updating the index. After an interruption, the next sync checks
those IDs against the source. If a completed state file and the index
manifest disagree, rebuild in a fresh cache directory.

Before upgrading, [back up the entire cache](build.md#upgrades).
