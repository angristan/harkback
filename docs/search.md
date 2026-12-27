# Semantic and hybrid search

[Build the CLI](../README.md#try-it) and set `h="$out/bin/harkback"`.
Put sample Markdown files in `./synthetic-vault`.

Use a **fresh cache** and a trusted local EmbeddingGemma 2 service.
These examples use port 9932.

```sh
"$h" sync ./vector-cache adapters/obsidian.lua ./synthetic-vault --embed 9932
"$h" search ./vector-cache "bicycle rental" --semantic 9932
"$h" explore ./vector-cache "bicycle rental" --hybrid 9932
"$h" search ./vector-cache AX714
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
See [the synthetic replay](../bench/README.md) to measure a live provider.

## Hybrid search

`search`, `explore`, `find` and `explore-all` accept an optional weight
ratio after `--hybrid PORT`:

```sh
"$h" search ./vector-cache "bicycle rental" --hybrid 9932 --weights 2:1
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
See [the fusion benchmark](../bench/README.md#hybrid-weights-and-passages)
for the tradeoff between evidence coverage and extra text.

## Hybrid conversations and keyword-only notes

Save a copy of the [library example](library.md) as `trial.json` alongside
`library.json`. Give each collection a fresh cache path. Add
`"weights": "2:1"` beside `"sources"` and `"lexical_only": true` inside the
`notes` entry. With the [local encoder](#semantic-and-hybrid-search) running, try:

```sh
trial="$HOME/.config/harkback/trial.json"
"$h" sync-all "$trial" --embed 9932
"$h" find "$trial" "bicycle rental" --hybrid 9932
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
printf '%s' 'I need new ski boots' | "$h" suggest "$trial" --hybrid 9932
```

`suggest` accepts up to 4,096 UTF-8 bytes on stdin. The first 256 distinct
tokens become literal search terms. Hybrid search embeds the full input
once and uses the library's weights. Each collection contributes up to five
source hits. A hit can include `title`, `updated` (Unix milliseconds) and
`vector` (including raw cosine `score` and the matching passage `ordinal`).
The CLI returns candidates, including weak ones. The
[OpenCode plugin](../plugin/README.md#automatic-recall-opt-in) decides whether
to include a quote, a reference or nothing in a model request.

## Selective recall

`recall` is a manual way to ask for a small piece of evidence. On a match
it prints one JSON line with `source` and `passages`. Each passage carries
the original text, ordinal and message citations. If the evidence is weak,
ambiguous or too long, the command succeeds with **zero bytes on stdout**.
A failed lookup or embedding request exits nonzero. Callers should leave
the conversation untouched in either case.

```sh
"$h" recall ./vector-cache 'walnut cabinet'
"$h" recall ./vector-cache AX714
"$h" recall ./vector-cache 'How should I store the mugs before firing?' --semantic 9932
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
