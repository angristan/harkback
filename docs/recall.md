# Automatic recall

[Enable recall in OpenCode](../plugin/README.md#automatic-recall-opt-in)
after syncing with the current adapters. Weak matches and exhausted
lookup budgets leave the model request unchanged. The provider can receive
selected history as untrusted user-level text, even when the agent never
calls a tool.

## Time budget

`recallTimeoutMs` sets the total time for OpenCode's session check, the
lookup and result selection. The default is **200 ms**. Set it in `options`
to an integer from 25 to 1000. A longer budget can delay the model request.
Manual tools keep their own [timeouts](plugin.md#connection-limits).

The plugin stops waiting 15 ms before the deadline and discards results
with 5 ms or less left to return the prompt. With the default budget,
those cutoffs are 185 ms and 195 ms. A blocked event loop can delay the
callback.

The plugin gives the daemon or CLI only the whole milliseconds left
before it stops waiting. It skips the lookup if less than 1 ms remains.
If an older daemon rejects the `v3` request with exactly
`{"error":"lookup failed"}` followed by a newline, the plugin retries
once without the version and timeout. Both attempts share the original
budget. Detailed errors and dropped connections end the lookup.

## Bilingual aliases

Add `recallAliases` to `options` for terms you use in both languages:

```json
{
  "autoRecall": "references",
  "recallAliases": [["ski boots", "chaussures de ski"]]
}
```

“I need to change my ski boots” now searches for `ski boots` and
`chaussures de ski`. The reverse works too. Aliases match whole word
sequences regardless of case or punctuation. Use phrases with at least two
significant words or distinctive single words such as `toothpaste` and
`dentifrice`. The plugin accepts up to 64 pairs of 96 UTF-8 bytes per
entry and adds up to three alternate phrases per lookup.

By default, matching uses keywords. With CLI `embeddingProfile` or `port`,
the local encoder receives the extracted terms and matching aliases for
hybrid search. Socket users can opt into [hybrid references](#hybrid-references).

## Eligible prompts

The plugin skips the current conversation, child sessions, cross-session
prompts marked with `sessionOrigin`, and requests without `memory_read`.
It matches the original prompt ID and text, then excludes file mentions
and generated clipboard labels from the lookup.

All modes skip prompts over 1,024 UTF-8 bytes. Ordinary recall also skips
prompts with more than 16 significant terms. [Experimental hybrid recall](#experimental-hybrid-recall)
can send the full prompt within the byte limit.

Most keyword queries need two
distinct terms after filtering common English and French words. A single
alphanumeric code such as `AX714` or a distinctive topic can suffice.
The plugin skips some common credential patterns
and long tokens. Keep secrets out of prompts: the checks are incomplete.
By default, generic follow-ups like “What about the second option?”
skip the lookup. The plugin matches configured aliases on the original text
before dropping conversational words.

The last 128 eligible prompts share a bounded in-memory cache of hashes and
selected evidence. A retry or tool continuation reuses the turn's lookup.
The same source is suppressed for the same topic over the previous three
user messages. Restarting the plugin clears that history.

## Choosing a match

The plugin prefers notes and recent chats for full matches. Partial matches
keep search order within each source type. It suggests one source by
default. A second must match every term, allowing for aliases.

A reference contains `library`, `source` and, for some conversations, a
`context` message ID. With `autoRecall: true` the plugin may add a title,
date or verbatim line from a note or user message. A quote requires one
unique full match or exact alias, and the line must contain the original
terms in order as a phrase.

The entire block fits in 300 UTF-8 bytes including labels and JSON escaping.
The plugin drops details or whole references to fit.

### Keyword matches

A full match needs every term or a configured phrase within 16 words on
one line. For two terms without digits or an alias, the window shrinks to
four words in notes and user messages. In assistant replies the two terms
must be adjacent.

Partial matches count distinctive words and at most one exact number:

| Where | Minimum match |
| --- | --- |
| One line | Three nearby terms covering half the query |
| One line in a note or user message | Two nearby words covering two thirds |
| Across lines of one message | Three words covering two thirds within 96 words |

With at least four candidates and three distinctive terms, partial matches
must also cover half the weight of those terms. Rarer words carry more
weight. Each word counts once per hit across passages. The plugin credits
aliases and excludes the active chat from the sample.

Terms with digits must match exactly within the shorter window. The
plugin skips examples marked with phrases like “if I mention…” or
“for example…”. Incidental mentions can still match.

### Semantic matches

For a query without numbers, similarity alone can supply a reference.
With the EmbeddingGemma preset, the best vector hit must score at least
0.80 cosine and lead the runner-up by at least 0.05. Both must appear in
that collection's returned candidates. For custom models, the profile's
[recall thresholds](search.md#candidates-for-automatic-recall) replace the
preset rules here and in both hybrid modes. Without those thresholds, only
lexical evidence can qualify a passage.

### Short topics

When normal keyword matching finds nothing, a short query can still give
one pointer. A single topic word must appear in both a conversation title
or note filename and a message or note body. The word can be a configured
translation. It needs at least eight letters, or five with an internal
lowercase-to-uppercase transition. A two-word topic can also match a
titled name plus a nearby word with different accents or a final `e`, `s`
or `es` (for example, `UniFi alert` and `alerte UniFi`). The name must
match exactly apart from case. Only one returned source may qualify.
These matches always send IDs alone.

## Hybrid references

With two [local daemons](daemon.md#hybrid-search), set:

```json
{
  "socket": "/run/harkback/query.sock",
  "hybridSocket": "/run/harkback-vectors/query.sock",
  "autoRecall": "hybrid-references",
  "recallTimeoutMs": 500
}
```

After the [usual prompt checks](#eligible-prompts), the plugin looks for
two distinct subject words, a distinctive name or a subject with a number
or code. Generic terms like “other” and “difference” don't count. A phrase
like “project status” needs a more specific subject. The local encoder
receives the prompt without file mentions or clipboard labels.

The plugin applies the [hybrid ranking rules](#experimental-hybrid-recall)
with extra checks on the matching passage:

- A user question alone (marked with `?`) needs keyword evidence and all
  subject words close together on one line, with at least two such words.
  Other user-only passages can also qualify with keyword evidence and two
  shared subject words (one for a single-word subject). An exact keyword
  match on an alphanumeric code suffices in either case.
- Terse replies need keyword evidence and a specific word in common with
  the prompt. A specific word plus a numeric value can stand on its own.
- Without a shared specific word (for example, in a translation), a passage
  needs a specific subject of its own and more than user text. The preset
  requires the top vector hit. If the runner-up is present, the prompt
  needs at least four words and the winner must lead by 0.04 cosine.
  Custom models use their [profile thresholds](search.md#candidates-for-automatic-recall).

References are optional. Open one only if it could fill a gap in the current
conversation. By default the plugin sends one qualifying reference to the
model provider: the library, source ID or note path and an optional
message ID. A second needs all subject words close together (at least
two) or an exact code.
With the preset, the top two vector hits in a collection can also qualify
within 0.01 cosine of each other if both passages have keyword support,
share a subject word with the prompt and include more than user text.
Titles and excerpts stay local until read.

Omit `port`, `embeddingProfile` and `recallAliases`.

The plugin reserves a quarter of the remaining lookup time for keyword
fallback, up to 100 ms. If the encoder or vector reader is unavailable,
busy, disconnected or times out, the plugin tries keywords on `socket`
within the original deadline. Partial keyword matches must still cover
a specific subject word when present. A successful search with weak or empty
results ends the lookup. Manual tools keep their existing routing and
timeouts.

## Experimental hybrid recall

Start a [separate daemon with vector indexing](daemon.md#serve-a-library-over-a-unix-socket).
Use this `options` object:

```json
{
  "socket": "/absolute/path/to/trial.sock",
  "autoRecall": "experimental-hybrid"
}
```

Omit `port`, `embeddingProfile` and `recallAliases`. Each eligible turn sends
the latest prompt without file mentions to the local encoder. This mode
skips the conversational word lists. The same credential checks, session
checks, 1,024-byte prompt limit and [time budget](#time-budget) still apply.
The plugin leaves the prompt alone if the lookup fails.

**The model provider can receive up to two source references, including
note paths and short conversation titles, within 300 UTF-8 bytes.**
Passage text stays local until a tool retrieves it. Titles are untrusted
historical data. A topical match can still be irrelevant or out of date.

An exact alphanumeric code takes priority. Numbers in a prompt must
occur together on a single line. Otherwise the plugin ranks passages
by cosine similarity with a bonus for an exact phrase. With the preset, weaker
matches need support from a shared long or mixed-case word, or a clear lead
over the next result. The plugin discards user-only passages containing
one word or a copy of the prompt. The preset lowers the threshold for
the previous turn's first suggestion if it wins the new vector search in
its collection. It can also take the second slot if it still qualifies on its
own. Previous turns stay out of the encoder input by default.

## Experimental follow-up recall

Set `"followupRecall": true` alongside `autoRecall` to let a short
question borrow the subject of the preceding user prompt. It defaults
to `false` and has no effect when automatic recall is off.

For example, after “My ski boots”, “Which size?” can search for
`ski boots size`. After “Mes chaussures de ski”, “Et la taille ?”
can search for `chaussures ski taille`. Keyword searches only use context
when the question lacks a standalone topic. They keep the preceding
topic's aliases and return IDs alone for contextual matches.

**In either hybrid mode, the local encoder can receive both
prompts**, separated by a newline. Only `experimental-hybrid` also allows context
for a multi-term topic with fewer than two distinctive terms, such as
“And the other group?” When follow-up recall is on, only a contextual
question can promote the previous winner.

The plugin checks both prompt IDs and text hashes against the same
session and removes file mentions and clipboard labels from each.
It never uses assistant replies, tool output or
generated user messages for the query. A missing or edited prompt breaks
the pair, as does a turn where `memory_read` was unavailable.
A contextual question cannot pass its subject to a third turn.
The cache keeps no prompt text. A pair shares one [time budget](#time-budget).

The heuristic looks for a question ending in `?` with two to nine short
words. It skips numbers, most capitalized names and words longer than
seven letters. The previous prompt must fit within 32 words and the
combined query within 1,024 UTF-8 bytes before keyword extraction.
This can miss follow-ups without punctuation. A new question with short
words can also pick up an unrelated subject.
See the [replay results](../bench/README.md#what-the-plugin-suggested)
for how often this helped and when it suggested the wrong chat.
