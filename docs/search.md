# Semantic and hybrid search

[Build the CLI](build.md#build-the-cli) and put sample Markdown files in
`./synthetic-vault`. Start a trusted local server with an OpenAI-compatible
embeddings endpoint. Harkback handles indexing and search; the server
loads the model and chooses the hardware.

## Embedding profiles

Save a profile as `encoder.json`. Match the server's model name, output
dimensions and prompt conventions. For example, for a 384-dimensional
model that expects separate passage and query prefixes:

```json
{
  "port": 8080,
  "model": "local-e5-small",
  "dimensions": 384,
  "documentPrefix": "passage: ",
  "queryPrefix": "query: "
}
```

Use a fresh cache. Pass `@` followed by the same profile path anywhere
`--embed`, `--semantic` or `--hybrid` takes a port, including `sync-all`,
`watch` and `serve`. Restart a daemon to load a changed profile.

```sh
"$h" sync ./vector-cache adapters/obsidian.lua ./synthetic-vault --embed @encoder.json
"$h" search ./vector-cache "bicycle rental" --semantic @encoder.json
"$h" explore ./vector-cache "bicycle rental" --hybrid @encoder.json
"$h" search ./vector-cache AX714
```

Only `port`, `model` and `dimensions` are required. Use a regular JSON
file up to 16 KiB. Symlinks and unknown fields are rejected. Paths start
with one slash and can contain ASCII letters, digits, `/`, `.`, `_` and `-`.

| Field | Default | Meaning |
| --- | --- | --- |
| `path` | `/v1/embeddings` | HTTP path on `127.0.0.1` at `port` (1–65535). |
| `batchSize` | `8` | Maximum documents per request (1–8). |
| `documentPrefix`, `queryPrefix` | empty | Literal text prepended to each input, including any spaces. |
| `indexDimensions` | `dimensions` | Keep this many leading coordinates. Only shorten vectors if the model supports it. |
| `storage` | `i8` | Store normalized vectors as `i8`, `f32` or `f64`. |
| `revision` | empty | Change this when the weights or server preprocessing change under the same model name. |
| `recall` | absent | [Calibrate semantic suggestions](#candidates-for-automatic-recall) for this model. |

The server receives a single-hop HTTP POST with `model` and an `input`
array of strings. It must echo `model` and return an ordered `data` array
with zero-based `index` and a numeric `embedding` of `dimensions` values
(1–16,384) per input. Harkback checks every coordinate, then normalizes
the retained vector for cosine search. The indexed vector must fit a
32 KiB frame including metadata. For wide models, use `i8` or a smaller
supported `indexDimensions`. A zero vector or failed request
aborts the update before publication. The previous index stays searchable.
Use only a listener you control. Harkback cannot authenticate the service.

**Cache compatibility.** Use a new cache when changing the model, revision,
either prefix, dimensions or storage. Harkback checks these settings on
sync and vector search. You can change routing, batching, recall thresholds
and search weights without reindexing. Keep `--embed` on every sync and
rescan. A vector cache still supports keyword search without the server.

**EmbeddingGemma 2.** A bare port such as `--embed 9932` selects the original
`embeddinggemma-2-litert-ptl-v1` preset and preserves existing caches.
It expects normalized 768-dimensional vectors, retains 512 coordinates
in `i8`, and uses `title: none | text: ` and `task: search result | query: `
as prefixes. Custom profiles have separate cache identities, even if they
name the same model. The [synthetic replay](../bench/README.md) targets
this preset.

Tallyho plans which passages need new vectors. Even a forced rescan can
reuse unchanged text. Look for `index.encoded` and `index.reused` in the
sync report.

`--semantic` runs exact cosine search. `--hybrid` combines cosine and keyword
matches. Both accept up to 4,096 UTF-8 bytes per query. Check the cited text:
a proposed option can outrank the final decision, and both modes can return
unrelated results when no answer exists.

If hybrid search rejects a natural-language question, retry it unchanged
with [`--semantic`](../bench/reader-results.md#how-stable-is-retrieval-across-languages)
or [the equivalent socket command](daemon.md#semantic-search). This passes
the question directly to the encoder and ignores search operators.

### llama.cpp example

With a local EmbeddingGemma 2 Q8_0 GGUF file, start `llama-server`:

```sh
llama-server -m ./embeddinggemma-2-Q8_0.gguf --alias test-gguf \
  --embeddings --host 127.0.0.1 --port 18080 --parallel 1 \
  --ctx-size 2048 --ubatch-size 2048
```

Save this as `encoder.json` and run the [sync and search commands](#embedding-profiles)
above with a fresh cache:

```json
{
  "port": 18080,
  "model": "test-gguf",
  "dimensions": 768,
  "documentPrefix": "title: none | text: ",
  "queryPrefix": "task: search result | query: "
}
```

We tested batched indexing, vector reuse, semantic search and hybrid search
with llama.cpp 1.0.0 (build 12359). In single-model mode this build echoed
even an incorrect `model` name and returned the same vectors. Check which
GGUF the server loaded and set `revision` when replacing the weights.

## Hybrid search

`search`, `explore`, `find` and `explore-all` accept an optional weight
ratio after the encoder argument:

```sh
"$h" search ./vector-cache "bicycle rental" --hybrid @encoder.json --weights 2:1
```

The left number weights keyword search and the right number weights
semantic search. Each must be an integer from 1 to 100. The default is
`1:1` unless the library sets `weights`. Changing the ratio can change
both the source order and the excerpt shown first. Start with `1:1`.
Try a higher vector weight if [cross-language searches](../bench/retrieval.md#how-often-did-a-translated-question-find-the-source)
often miss the source. Check exact identifiers too.

If none of the hits fit, try fewer, more distinctive words. Use the
original language if you know it. If one conversation looks right,
[read it from the beginning](library.md#read-the-source). To compare
several, repeat the query with `explore-all` for nearby messages and a
second match. The encoder receives the original query once per search.
Harkback doesn't translate it or call a generative model.

### How results are ordered

Each method ranks up to 100 sources in a collection. The usual score
is the sum of `weight / (60 + rank)` across methods that found a source
(reciprocal rank fusion).

For manual searches in **one collection** with two or more plain terms
and at least as much vector as keyword weight, each method instead
scales its scores from 0 to 1 before weighting and adding them. A tied
list gives each hit full weight. Compounds such as hyphenated codes
keep reciprocal rank fusion.

In a single collection, both fusion methods can miss a strong cosine
match that has no keyword support. For plain multi-clause queries,
including unquoted compounds, Harkback checks up to 20 candidates.
If both top vector matches are present and the first has a positive,
untied score and no keyword match, it moves to the front. When the
runner-up also leads on keywords, Harkback only brings the vector
winner onto the page if it was missing. This check also requires at
least as much vector as keyword weight.

Use the returned order. Moving a match leaves its score unchanged,
so the scores can be out of order. They aren't probabilities.

For manual searches across two or more vector collections, a weak match
can rank first in a small collection. To compare match strength across
collections, `find` and `explore-all` use the following rule when every
collection has vectors, the query has multiple clauses and the vector
weight is at least the keyword weight:

1. Inspect up to 20 results per collection in local fusion order. Keep
   the first five and any others in that page ranked 1–5 by vector search.
2. Set `score` to cosine similarity, or −1 without a vector match. A
   source in its collection's first three keyword matches gets a 0.04
   bonus if both methods chose the same passage. If they chose different
   passages, a plain query can earn part or all of that bonus.
3. Break ties by the original fusion score (`local_score`), then
   collection name and source ID. Keep the first five results in `hits`.

For two different passages, the bonus is 0.04 times the fraction of the
query's keyword weight they cover together. This requires at least two
distinct plain terms. Compounds, phrases and Boolean expressions don't
qualify. Count each term once per source. A term in `d` of `N` retained
sources weighs `ln((N + 0.5) / (d + 0.5))`. Unmatched terms count toward
the total weight. If every term occurs in every source, there's no bonus
for different passages. Scores can exceed 1.

A question without spaces can parse as **one clause**. For a single
unquoted term or compound, Harkback checks the first five hits from
each vector collection. If none has a keyword match, it compares cosine
scores across collections. Otherwise every collection keeps its local
fusion score. This prevents a weak first hit in a small collection
from tying a much stronger one solely because both ranked first.

This rule requires multiple collections, vectors in every collection
and at least as much vector as keyword weight. It applies to clauses
the parser treats as plain terms or compounds. A neutral boost (`^1`)
still qualifies. Standalone quoted phrases, required terms and
keyword-heavy queries keep local fusion for a single clause.
[Mixed libraries](#hybrid-conversations-and-keyword-only-notes) use a
separate rule. Automatic suggestions keep their own candidate list.

`passage` comes from the method that contributed more to that source's
local fusion score. Semantic search wins a tie. If the methods picked
different passages, `other_passage` contains the other winner with its
own message IDs and byte offsets. The optional `second_match` in
exploration is still the runner-up from the primary method. Passages may
overlap with the neighbors; deduplicate by collection, source and ordinal.
See [the fusion benchmark](../bench/README.md#hybrid-weights-and-passages)
for the tradeoff between evidence coverage and extra text.

### Filtering a page

When `find` or `explore-all` compares cosines across collections in
hybrid mode, it can return one extra hit in `reserve`. A client that hides a
source, such as the active chat, can append the reserve if it passes
the same filter. Leave the ranked `hits` unchanged on a full page.
If you forward results to a model, send only the hits you keep.

The default reserve is the next source in the retained candidates.
For 2–16 distinct plain terms, Harkback also checks one reply from
a collection missing from the first five. Within that collection,
its source must have a positive cosine score and beat the runner-up.
The gap below fifth place can be at most the gap from first to fifth.
Harkback prefers this reply only if a separate, earlier
[user passage supports it](library.md#find-passages).

The five ranked hits get priority for citations. The extra check
shares the [daemon's three-second budget](daemon.md#concurrency-and-deadlines).
The CLI applies the same budget to this check, including time spent
searching. A scan already underway can finish late. If time runs
short or the original snapshot is unavailable, the next candidate
still qualifies. Harkback omits the reserve if the response would
exceed 1 MiB. No extra embedding request is needed.

## Hybrid conversations and keyword-only notes

Save a copy of the [library example](library.md) as `trial.json` alongside
`library.json`. Give each collection a fresh cache path. Add
`"weights": "2:1"` beside `"sources"` and `"lexical_only": true` inside the
`notes` entry. With the [local encoder](#semantic-and-hybrid-search) running, try:

```sh
trial="$HOME/.config/harkback/trial.json"
"$h" sync-all "$trial" --embed @encoder.json
"$h" find "$trial" "bicycle rental" --hybrid @encoder.json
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

## Candidates for automatic recall

Use the vector library from the previous example:

```sh
printf '%s' 'I need new ski boots' | "$h" suggest "$trial"
printf '%s' 'I need new ski boots' | "$h" suggest "$trial" --hybrid @encoder.json
```

`suggest` accepts up to 4,096 UTF-8 bytes on stdin. The first 256 distinct
tokens become literal search terms. Hybrid search embeds the full input
once and uses the library's weights. Each collection contributes up to five
source hits. A hit can include `title`, `updated` (Unix milliseconds) and
`vector` (including raw cosine `score` and the matching passage `ordinal`).
The CLI returns candidates, including weak ones. The
[OpenCode plugin](../plugin/README.md#automatic-recall-opt-in) decides whether
to include a quote, a reference or nothing in a model request.

For up to 32 distinct index terms, `suggest` and the socket commands
`suggest` and `suggest-hybrid` also return `corpus`. Its `documents`
counts live passage documents across the library. Each entry in `terms`
contains the normalized `term` and the number of `documents` containing
it, including a zero for absent terms. Counts use the same snapshot as
the hits and need no extra embedding. If inspection reaches its limit,
the engine omits the entire field. Manual searches omit it too.

Custom profiles return raw scores for evaluation. The plugin requires
lexical evidence until you set `recall` in the profile. For example,
`"recall": {"minCosine": 0.8, "minLead": 0.05}` requires a cosine of at
least 0.8 and a lead of 0.05 over the second source in the collection.
Choose values from labeled queries for your model. `minCosine` must be
positive and at most 1; `minLead` ranges from zero to `minCosine`.
With a positive lead, a missing runner-up prevents semantic suggestions.
Set `minLead` to zero to use the floor alone. For custom profiles,
`suggest` returns the score, rank, passage ordinal and this decision in
`profileVector` (`eligible` is a boolean). Older plugins ignore this field.
The port preset keeps the original `vector` field.

## Selective recall

`recall` is a manual way to ask for a small piece of evidence. On a match
it prints one JSON line with `source` and `passages`. Each passage carries
the original text, ordinal and message citations. If the evidence is weak,
ambiguous or too long, the command succeeds with **zero bytes on stdout**.
A failed lookup or embedding request exits nonzero. Callers should leave
the conversation untouched in either case.

For the last example, add `recall` to `encoder.json` first.

```sh
"$h" recall ./vector-cache 'walnut cabinet'
"$h" recall ./vector-cache AX714
"$h" recall ./vector-cache 'How should I store the mugs before firing?' --semantic @encoder.json
```

* By default the entire query must match as a token phrase in exactly one
  source. Operators are literal words. A single mixed letter-and-digit
  code like `AX714` uses exact token lookup, even with `--semantic`. This
  path needs no encoder. Other queries need at least two distinct tokens
  after lowercasing. The index groups consecutive Unicode letters and
  numbers, so a phrase without spaces can count as one token.
* With `--semantic`, custom profiles require `recall`. The highest cosine
  must reach `minCosine` and beat the next source, if any, by `minLead`
  (0.80 and 0.05 for the port preset). The comparison uses the raw cosine
  from each source's best passage. Every query token containing a
  number must also appear in each returned passage.
* When the next best passage from that source immediately follows the
  first, recall includes it in order. In semantic mode it must also reach
  `minCosine - minLead`. This can surface a correction alongside an earlier suggestion.
  The entire JSON line must fit in 1,200 UTF-8 bytes, including the newline.
  This bounds output size; the token count depends on the consuming model.

A topic match can still miss the requested fact. Use `explore` to inspect
competing passages and the conversation around them. No command injects
context automatically.
