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

## Aliases

Use `recallAliases` for translations, alternative spellings or synonyms:

```json
{
  "autoRecall": "references",
  "recallAliases": [["ski boots", "chaussures de ski"]]
}
```

The plugin searches both ways. A phrase matches consecutive words in
the prompt. A one-word alias must match the whole topic. Each alternative
covers only the words it replaces. The plugin accepts up to 64 pairs of
96 UTF-8 bytes per entry and adds up to three alternatives per lookup.

By default, matching uses keywords. With CLI `embeddingProfile` or `port`,
the local encoder receives the extracted terms and matching aliases for
hybrid search. Socket users can opt into [hybrid references](#hybrid-references).

## Eligible prompts

The plugin skips the current conversation, child sessions, cross-session
prompts marked with `sessionOrigin`, and requests without `memory_read`.
It matches the original prompt ID and text, then excludes file mentions
and generated clipboard labels from the lookup.

All modes skip prompts over 1,024 UTF-8 bytes and some common credential
patterns. Keep secrets out of prompts: the checks are incomplete. Ordinary
and hybrid reference modes require at least one letter and at most 32
distinct terms. [Experimental hybrid recall](#experimental-hybrid-recall)
can send the full prompt within the byte limit.

Even an acknowledgment can trigger a local lookup. The plugin needs
the archive's word frequencies to distinguish common expressions from
topics. It has no built-in stopwords, spelling rules or lists of names.
Examples, hypothetical questions and short replies can still match.

The last 128 eligible prompts share a bounded in-memory cache of hashes and
selected evidence. A retry or tool continuation reuses the turn's lookup.
The same source is suppressed for the same topic over the previous three
user messages. Restarting the plugin clears that history.

## Choosing a match

For keyword and hybrid reference modes, the engine counts how many
indexed passages contain each query term. The plugin scores a word by
inverse document frequency: `log((passages + 1) / (matches + 1))`. A
word counts as distinctive if it scores at least half as much as a word
seen once. Unseen terms carry no weight. Common words drop out unless
they belong to an explicit alias or help identify a number. When a rare
number accompanies only common words, the plugin keeps the least frequent
of those words as a required subject.

The plugin uses Unicode word boundaries and keeps numbered runs intact.
Keyword lookups preserve uninterrupted text so they can match the index.
The index can treat a whole phrase without spaces as one term. Its
segments inherit the frequency of that term. Segments without statistics
must match literally and get no rarity bonus. A keyword search can still
miss a substring of a longer indexed word.

With `autoRecall: true`, one distinctive full match can supply a short
verbatim line from a note or user message. The line must include the
retained words in order. Other matches can include titles and dates.
Without evidence of distinctiveness, including on an older engine, this
mode sends IDs alone. The entire block fits in 300 UTF-8 bytes including
labels and JSON escaping.

### Keyword matches

The plugin prefers notes and recent chats for full matches. Partial matches
keep search order within each source type. Only a full match can add a
second reference. Conversation references can include a `context` ID.

A full match needs all retained terms or their aliases within 16 words on
one line. For two terms without digits or an alias, the window shrinks to
four words in notes and user messages. In assistant replies the two terms
must be adjacent.

Partial matches count distinctive words and at most one exact number:

| Where | Minimum match |
| --- | --- |
| One line | Three nearby terms covering half the query |
| One line in a note or user message | Two nearby words covering two thirds |
| Across lines of one message | Three words covering two thirds within 96 words |

Partial matches must cover at least half the terms with positive weight.
The sum of their squared weights must reach the largest individual squared
weight in the query. This stops several common words from drowning out a
rare one. An alias cannot claim more weight than its rarest translated
word. Numbered terms must match exactly on the same line.

Without archive statistics the plugin keeps all query terms. For partial
matches with at least four candidates and three words, it estimates
frequencies from the returned sources and requires half the total weight.

### Semantic matches

For a query without numbers, similarity alone can supply a reference.
When the match spans several chat messages, `context` starts the read
at the first one if its ID fits. The match applies to the whole passage.
With the EmbeddingGemma preset, the best vector hit must score at least
0.80 cosine and lead the runner-up by at least 0.05. Both must appear in
that collection's returned candidates. For custom models, the profile's
[recall thresholds](search.md#candidates-for-automatic-recall) replace the
preset rules here and in both hybrid modes. Without those thresholds, only
lexical evidence can qualify a passage.

### Short topics

For a single non-code term, keyword recall requires one qualifying source.
The term or its alias must appear in both a title or note filename and
a message or note body. If the prompt itself is just one term, it must
match the whole title or filename stem. The plugin sends IDs alone.
There is no minimum word length or capitalization requirement.

## Hybrid references

For a [local daemon with vector indexing](daemon.md#hybrid-search), set:

```json
{
  "hybridSocket": "/run/harkback/query.sock",
  "autoRecall": "hybrid-references",
  "recallTimeoutMs": 500
}
```

The local encoder receives the [eligible prompt](#eligible-prompts)
without file mentions or clipboard labels. A one-word prompt follows the
[short topic rule](#short-topics). Otherwise the plugin applies the
[hybrid ranking rules](#experimental-hybrid-recall) with extra checks:

- A passage containing only user text needs at least two nearby subject
  words covering the full topic and either keyword evidence or the full
  prompt phrase. An exact keyword hit on a mixed letter-and-number code
  also qualifies.
- Other passages need overlapping subject words with enough coverage and
  keyword or proximity evidence. Without statistics they must share at
  least half the subject words.
- A translation can qualify without overlap. It needs more than user text
  and at least two distinct words. With the port preset the winning source
  must lead its collection's visible runner-up and the other collections'
  returned winners by at least 0.04 cosine. Custom models use their
  [profile thresholds](search.md#candidates-for-automatic-recall).

References are optional. Open one only if it could fill a gap in the current
conversation. Pass its `library`, `source` and any `message` or `context`
filter to [`memory_read`](library.md#read-the-source). A single chat message
gets a `message` ID. For an exchange, `context` starts at the first message
of the matching passage. A note uses its relative path as `source`.

The plugin reserves space for the selected sources, then adds `context`
IDs in rank order within the 300-byte limit. If a `context` ID won't fit,
the reference opens the source from the beginning. By default, titles
and excerpts stay local until read.

A second reference needs all subject words close together (at least two)
or an exact code. With the preset, the top two vector hits in a collection
can also qualify within 0.01 cosine of each other if both passages have
keyword support, share a subject word with the prompt and include more
than user text.

Omit `port`, `embeddingProfile` and `recallAliases`.

The plugin reserves a quarter of the remaining lookup time for keyword
fallback, up to 100 ms. If the encoder or vector reader is unavailable,
busy, disconnected or times out, the plugin tries keywords within the
original deadline. It opens a new connection to the same daemon unless
you set `socket` to a [separate keyword daemon](../plugin/README.md#connect-to-a-local-daemon).
The same keyword rules apply.
A successful search with weak or empty results ends the lookup.
Manual tools keep their existing routing and timeouts.

### Optional selection rules

With `autoRecall: "hybrid-references"`, add `recallPolicy` to `options`.
Each setting is independent and off by default. For example:

```json
{
  "recallPolicy": {
    "snippets": true,
    "context": "deduplicate"
  }
}
```

**`snippets` sends text to the model provider.** Choose how much:

- `false` (default): send IDs only.
- `true`: allow a quote when there's just one reference.
- `"per-reference"`: allow a quote with each reference. The plugin fits
  both references and their filters first, then tries each quote in
  rank order. Long IDs can leave room for only one quote or none.
  If the same sentence qualifies twice, the plugin quotes it only once.

A quote is a verbatim user or note sentence of up to 144 UTF-8 bytes.
It must match enough of a distinctive topic on its own, including at
least two terms or an identifier. For a quoted exchange, `context` points
to the quoted user message. The plugin checks message boundaries,
skips obvious credentials and keeps the entire addition within 300 bytes.
A quote can still expose private text. Verify the source before relying
on it. Single-word title matches and keyword fallback send IDs alone.
[Reader probes](../bench/selection.md#what-the-reader-saw) found little
change in which sources the model opened.

**`context: "deduplicate"`** suppresses a winning passage already present
in recent text and skips a repeated quote. It looks locally at up to 16
preceding messages and 16,384 UTF-16 code units of visible assistant text
and verified prompts. It normalizes whitespace and Unicode and recognizes
sentence boundaries without spaces. It can miss paraphrases.
The check [had little effect on MSBench](../bench/retrieval.md#does-the-plugin-suggest-a-reference),
where few messages repeated verbatim. It doesn't send visible history
to the encoder or reranker.

**`weighting: "continuous"`** uses squared inverse document frequency
for every observed term in a multi-term query. Covering half the weight
supports a match; greater coverage helps break close ties. A standalone
number also needs a subject word. See the [replay results](../bench/selection.md)
before changing the weighting.

**`calibration`** adds a threshold for semantic matches. Use unrelated,
non-sensitive prompts representative of the languages and topics you expect
when no history applies. Put one unique prompt per line and run:

```sh
bun bench/calibrate.ts /run/harkback-vectors/query.sock negatives.txt > calibration.json
```

Set `recallPolicy.calibration` to the resulting object. It contains the
passage count, each prompt's highest returned cosine and `risk` (default
0.05). Use 19–8,192 samples at that default, preferably hundreds. For `n`
samples the smallest measurable tail probability is `1/(n+1)`. The plugin
counts ties against the candidate and tightens the threshold for a growing
archive by treating growth as independent draws. With just 19 samples
at the default risk, any growth makes the threshold impossible to meet.
This approximation gives no guarantee on the false suggestion rate.
[Recalibrate as the archive grows](../bench/selection.md#what-changes-as-the-archive-grows)
and after changing the model, weights or query mix. Profile thresholds
still apply. Exact keyword phrases and identifiers can qualify independently.

**`reranker`** sends the query and up to 32 eligible passages to a trusted
local HTTP service. Set `recallPolicy.reranker` to an object such as
`{"port": 9933, "path": "/v1/rerank"}`. Only `port` is required. The
plugin posts `query`, `documents`, `top_n`, `return_documents: false`
and optional `model` to `127.0.0.1`. The service must return one `index`
and finite `relevance_score` per document in `results`. Higher scores
rank first. Identifiers bypass reranking. The plugin keeps the original
order on service errors, missing scores or insufficient time. The overall
recall deadline still applies. [Measure response times and gains](../bench/selection.md#what-can-a-reranker-change)
before enabling this option.

## Experimental hybrid recall

Start a [daemon with vector indexing](daemon.md#hybrid-search).
Use this `options` object:

```json
{
  "hybridSocket": "/absolute/path/to/trial.sock",
  "autoRecall": "experimental-hybrid"
}
```

Omit `port`, `embeddingProfile` and `recallAliases`. Each eligible turn sends
the latest prompt without file mentions to the local encoder. This mode
skips the archive frequency check. The same credential checks, session
checks, 1,024-byte prompt limit and [time budget](#time-budget) still apply.
The plugin leaves the prompt alone if the lookup fails.

**The model provider can receive up to two source references, including
note paths and short conversation titles, within 300 UTF-8 bytes.**
Passage text stays local until a tool retrieves it. Titles are untrusted
historical data. A topical match can still be irrelevant or out of date.

An exact alphanumeric code takes priority. Numbers in a prompt must
occur together on a single line. Otherwise the plugin ranks passages
by cosine similarity with a bonus for an exact phrase. For the port
preset, a score of 0.80 qualifies, or 0.75 with a lead of at least 0.04
over the collection's runner-up. An exact keyword phrase of at least
two words can qualify independently. The plugin discards user-only
passages containing one word or a copy of the prompt. The preset lowers the threshold for
the previous turn's first suggestion if it wins the new vector search in
its collection. It can also take the second slot if it still qualifies on its
own. Previous turns stay out of the encoder input by default.

## Experimental follow-up recall

Set `"followupRecall": true` alongside `autoRecall` to let a short
question borrow the subject of the preceding user prompt. It defaults
to `false` and has no effect when automatic recall is off.

The plugin can pair a punctuated fragment with the previous prompt.
It uses only letters, combining marks and spaces before the final
sentence punctuation. It requires at least two words and fewer words
than the previous prompt. The limit is two words or the square root
of the previous word count, whichever is larger. This heuristic can
miss a follow-up or pair an unrelated short statement.

Keyword searches keep the previous prompt's aliases and return IDs alone
for contextual matches. **In either hybrid mode, the local encoder can
receive both prompts**, separated by a newline. With follow-up recall
enabled, only a contextual turn can promote the previous winner.

The plugin checks both prompt IDs and text hashes against the same
session and removes file mentions and clipboard labels from each.
It never uses assistant replies, tool output or
generated user messages for the query. A missing or edited prompt breaks
the pair, as does a turn where `memory_read` was unavailable.
A contextual question cannot pass its subject to a third turn.
The cache keeps no prompt text. A pair shares one [time budget](#time-budget).

The previous prompt must fit within 32 words and the combined query
within 1,024 UTF-8 bytes. See the [replay results](../bench/README.md#what-the-plugin-suggested)
for the limitations of automatic pairing.
