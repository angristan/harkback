# Retrieval benchmarks

[Build Harkback](../docs/build.md#build-the-cli) and the replay tool from the checkout:

```sh
out=$(nix-build --no-out-link)
bench=$(nix-build --no-out-link nix/bench.nix)
```

The [follow-up benchmark](#explicit-follow-up-searches) runs offline.
For the other search modes, start a trusted [local encoder](../docs/search.md)
on port 9932.

[Search quality](#keyword-semantic-and-hybrid-search) · [Recall](#selective-recall) ·
[Hybrid weights](#hybrid-weights-and-passages) · [Passage selection](#passage-selection-and-embedding-precision) ·
[Archive snapshots](#testing-against-an-archive-snapshot) · [Plugin suggestions](#what-the-plugin-suggested)
· [Agent search decisions](agent-recall.md) · [Automatic selection and reader evaluation](selection.md)
· [Source selection, document retrieval and earlier messages](retrieval.md)
· [Whole sessions and individual turns](sessions.md)
· [LoCoMo session rankings](rankings.md)
· [Reading or exploring after search](reading.md) · [Choosing extra messages](messages.md)
· [Cited answers and visible evidence](reader-results.md) · [Reader protocol](answers.md)
· [Cross-language searches](multilingual.md) · [Query reformulation](retrieval.md#should-the-agent-translate-a-weak-query)

## Keyword, semantic and hybrid search

```sh
"$bench/bin/replay" "$out/bin/harkback" 9932
```

The Blood runner creates a temporary SQLite database and Markdown vault from
[the same eight fictional topics](recall.json). It indexes them separately
using the two Lua adapters. Each OpenCode session contains two or three
exchanges. Each note includes a heading and all exchanges for its topic.
The runner forces a rescan of each cache and prints both indexing reports.

For each source type and search mode, the runner executes all 18 queries
in order. Each invocation starts a fresh CLI process. `p50_us` measures the
median elapsed microseconds from process launch through output capture.
It includes CLI startup, opening the index and, where requested, encoding
the query against a warm service. It excludes starting the service and
parsing the returned JSON in the runner.

- `source`: the first result is the labeled source.
- `primary`: that source's first matching passage contains the answer marker.
- `explore_extra`: additional markers found by running `explore` on queries
  where the right source ranked first but the primary passage lacked the
  marker. This checks neighbors and the second match in the first source.
  These follow-up calls are excluded from search latency.
- `absent_hits`: how often a query without an answer still returned a hit.
  These two probes are excluded from the other counts.

The 16 answerable questions include eight paraphrases, four identifiers
and four decisions following rejected proposals. A marker match checks
coverage. It cannot establish whether a reader would notice a correction
or resolve conflicting statements. A short note often fits in one passage,
so finding the right note can also retrieve a superseded proposal.

### Search results, 25 December 2026

| Adapter | Mode | First source / 16 | Primary / 16 | Extra via explore | Search median |
| --- | --- | ---: | ---: | ---: | ---: |
| OpenCode | Keyword | 10 | 6 | 4 | 1.0 ms |
| OpenCode | Semantic | 15 | 11 | 4 | 16.6 ms |
| OpenCode | Hybrid | 15 | 11 | 4 | 19.5 ms |
| Obsidian | Keyword | 11 | 11 | 0 | 1.7 ms |
| Obsidian | Semantic | 14 | 14 | 0 | 17.7 ms |
| Obsidian | Hybrid | 14 | 14 | 0 | 17.4 ms |

Semantic search ranked the right source first for all eight paraphrases
on both adapters. It missed one OpenCode identifier and two Obsidian
identifiers. Hybrid search found every identifier but lost ground on
paraphrases. All modes returned hits for both unanswerable probes on both
adapters. These results support manual exploration; they do not establish
a safe threshold for automatic recall.

In all four OpenCode decision cases, semantic and hybrid search found the
right session but missed the final decision in the first passage. `explore`
exposed the answer in both a neighboring passage and the second match.
Each Obsidian note fit in one passage, so those rows measure note retrieval
only. Forced rescans reused all 20 conversation vectors and all eight note
vectors without advancing either generation.

This was one small run on a shared Linux x86-64 host with Blood 0.0.23
(`--release --opt 3`), the repository's pinned Tallyho, 512 dimensions,
I8 storage and exact cosine scoring. The separate loopback service used
LiteRT-LM 0.20.1, the [EmbeddingGemma 2 270M Intel PTL checkpoint](https://huggingface.co/litert-community/embeddinggemma-2-text-270m-litert-lm/tree/9be6e8b90982095dc05c2bd162e4b954ee4dbac7),
OpenVINO 2026.5 and Intel NPU driver 1.38.0. The service normalized its
768-element output and used chunk-and-average for overflow. OpenVINO
reported the encoder partition on the NPU; the device busy counter
advanced by 1.40 seconds during replay. In this initial run, 84 successful
requests produced 108 vectors: 28 passages, 72 searches and eight follow-ups.
The service took 226 ms to start and warm up, outside the table timings.

## Explicit follow-up searches

Run `"$bench/bin/replay" "$out/bin/harkback" contextual` from the repository
root. This offline replay uses the 20 fictional OpenCode conversations from
`recall.json` and `fusion.json`. It compares `find` on each literal follow-up
in [dialogue.json](dialogue.json) with the explicit query in `rewrite`.
For example, when the last question was about the drivers' queue,
“And the other group?” becomes “ferry pedestrians queue location”.

On 27 December 2026, the release CLI returned:

| Lexical query | First source | Source in top five | Answer in first passage |
| --- | ---: | ---: | ---: |
| Literal follow-up | 2/20 | 7/20 | 1/20 |
| Explicit query | 18/20 | 19/20 | 11/20 |
| Literal, two alternatives only | 1/12 | 4/12 | 0/12 |
| Explicit, two alternatives only | 11/12 | 12/12 | 5/12 |

These queries were written by hand with the target topics known, including
translations. The replay measures retrieval given those queries. It does
not measure how often a live agent resolves the right subject, or whether
it notices a correction. The full archive and encoder are excluded. Check
the original conversation even when the first source looks right.

## Selective recall

The runner measures `recall --semantic` on the original
questions and [16 further probes](holdout.json) against the same eight
topics. The extra set tests new wording and missing information within
known topics. The selection rules were fixed before scoring this set.
The original questions informed the settings, so keep the two sets separate.

Each `recall` call emits either a single cited result or zero bytes. The
runner counts a result as `supported` when the expected source and answer
marker appear together. `skipped` counts silent responses to answerable
queries. `unsupported` counts responses to answerable questions without
the expected evidence. `absent_hits` counts responses to unanswerable
questions separately. `bytes` includes the JSON and newline across all
responses. Timings include standalone reference codes, which take the
lexical path without calling the encoder.

The [rules](../docs/search.md#selective-recall) use a cosine floor and a lead
over the next source. Neither measures whether a passage contains the
requested fact. In the original corpus the kayak note scored 0.817 for a
question about a deposit, even though the note gives no deposit amount.

### Results, 25 December 2026

| Adapter | Questions | Supported / answerable | Silent / absent | Supported / all returns | Median |
| --- | --- | ---: | ---: | ---: | ---: |
| OpenCode | Original | 15/16 | 2/2 | 15/15 | 15.2 ms |
| Obsidian | Original | 9/16 | 1/2 | 9/10 | 15.2 ms |
| OpenCode | Held out | 5/8 | 6/8 | 5/7 | 15.2 ms |
| Obsidian | Held out | 3/8 | 7/8 | 3/4 | 15.3 ms |

In this run, every return on an answerable question contained the expected
marker. The remaining answerable queries produced no output. The same
questions ran against both adapters, so the two rows for a set share
the same underlying facts.

Both adapters returned a passage for the held-out question about a mug's
weight before firing. OpenCode also returned a passage for a question about
the bike lockbox combination. Neither fact appears in the corpus. Both
adapters stayed silent on the two near-miss codes and the two unrelated
topics. The small sample and these false positives make the current
settings unsuitable for automatic context injection.

## Hybrid weights and passages

```sh
"$bench/bin/replay" "$out/bin/harkback" 9932 fusion
```

[The fixture](fusion.json) contains 12 fictional sources in six pairs,
including four French sources. Each has an identifier, a paraphrased
question and a decision that supersedes a draft. The 36 answer markers
were checked against the final answers. The runner indexes the same
content as conversations and notes, then tests each collection separately
with `find`. Each conversation spans four passages; each note fits in one.
This separates the effect of source ranking from passage selection.

The runner compares keyword search, semantic search and three fixed
keyword-to-semantic weight ratios (`1:1`, `2:1`, `1:2`). Two controls
(`lexical+second` and `semantic+second`) use `explore-all` to score the
two best passages from one method. They exclude neighbors and count at
most two passages per source, just like hybrid. This matches the passage
limit; text lengths can still differ. For each mode:

* `source1` and `source5` count queries with the labeled collection and
  source in first place or in the first five.
* `primary1` and `primary5` also require a case-sensitive answer substring
  in that source's primary passage.
* `either1` and `either5` accept the same answer in either contributing
  passage. Comparing `either5` with `primary5` holds the ranking fixed.
* `primary_bytes` and `extra_bytes` sum the UTF-8 bytes of primary and
  additional passage text across all returned hits. They exclude JSON
  metadata and neighbors. `p50_us` measures the median CLI wall time
  with a warm encoder. For the controls, this includes fetching neighbors
  even though they are excluded from scoring. Each mode gets one pass
  in fixed order.

To evaluate an existing vector library with locally labeled questions:

```sh
"$bench/bin/replay" "$out/bin/harkback" 9932 fusion library.json probes.json
```

Use a private `probes.json` outside the repository:

```json
{
  "queries": [
    {
      "library": "notes",
      "source": "Paris/Plan.md",
      "text": "Which tram stop did we choose",
      "answer": "Porte de Vincennes",
      "kind": "decision"
    }
  ]
}
```

Label the source and verify the answer in the original before running
retrieval. Each query has one expected source. Keep every `text` safe
for local process arguments and the loopback encoder. Output contains
aggregate counts and timings. If the probes include both `opencode`
and `obsidian`, the runner also reports those groups separately.
A miss can mean another source carried an equally good answer or the
answer used different wording. These scores measure evidence coverage;
they cannot tell whether a reader would resolve a contradiction correctly.

### Mixed libraries

To test a [mixed library](../docs/search.md#hybrid-conversations-and-keyword-only-notes),
run the fixture or supply a library and the same probe format as above.
The fixture puts the first member of each pair in OpenCode and the
second in Obsidian. It indexes six conversations with vectors and six
notes by keyword, then searches them together with 2:1 library weights.

```sh
"$bench/bin/replay" "$out/bin/harkback" 9932 mixed
"$bench/bin/replay" "$out/bin/harkback" 9932 mixed library.json probes.json
```

`configured` runs `find --hybrid` using the library's weights. The three
explicit ratios override them. Keyword-only collections keep their
keyword rankings for all four runs. The runner scores `second_match`
on keyword-only hits and `other_passage` on hybrid hits. It also runs
the two keyword controls across the whole library. It skips pure semantic
search, which requires vectors for every collection.

On 25 December 2026, the configured mixed search found the
answer in the first result for 27 of 36 questions and in the first five
for 30. Keyword search with a second passage scored 29 and 33. All three
hybrid ratios had the same combined coverage. The primary passage alone
gave 25 and 27 for 2:1, compared with 27 and 30 for each other ratio.
These short conversations give little reason to change the defaults.

### Synthetic results, 25 December 2026

Each count is out of 36 questions. The first three columns score the
expected OpenCode session and its passages. The last column scores the
expected note, where the source and answer always appear together.

| Method | First session correct | Answer in first session | Answer in top five sessions | First note correct |
| --- | ---: | ---: | ---: | ---: |
| Keyword | 31 | 19 | 21 | 34 |
| Semantic | 33 | 22 | 24 | 29 |
| Hybrid 1:1, primary only | 32 | 21 | 24 | 34 |
| Hybrid 1:1, both winners | 32 | 24 | 27 | 34 |
| Hybrid 2:1, both winners | 31 | 24 | 27 | 34 |
| Hybrid 1:2, both winners | 34 | 26 | 27 | 35 |
| Keyword + second | 31 | 27 | 31 | 34 |
| Semantic + second | 33 | 29 | 32 | 29 |

Keeping both winners recovered three answers for equal-weight hybrid
without changing the source order. Two passages from a single method
covered more answers in these short conversations. All modes found the
correct note in the first five. This small fixture offers little evidence
for choosing a universal weight ratio. The run used Blood 0.0.23, the
pinned Tallyho revision and the Intel NPU encoder described above.

## Passage selection and embedding precision

The separate `capture` binary measures which part of retrieval loses
the answer. It uses Harkback's adapters, splitter and HTTP client. It
does not update library caches. Use a private copy of the input and
trusted adapters. Capture sends the probes and all passages to the
loopback encoder, and rejects `lexical_only` collections.

Build the capture tool with `lab=$(nix-build --no-out-link --arg capture true)`.
Use the same `library.json` and `probes.json` format as above.
Supply a private `titles.json` such as
`{"titles":[{"source":"session-id","title":"Bicycle rentals"}]}`.
Use unique conversation IDs across collections. Pick titles from the
snapshot, before writing probes. Missing titles use `none`.

```sh
(
  set -eu
  umask 077
  scratch=$(mktemp -d)
  trap 'rm -rf -- "$scratch"' EXIT
  export TMPDIR="$scratch"
  "$lab/bin/capture" 9932 library.json probes.json titles.json "$scratch/run"
  "$lab/bin/capture" score "$scratch/run"
)
```

Keep the directory private: it contains the plaintext passages, labels
and uncompressed vectors. Capture encodes each distinct input once.
The offline scorer uses the same queries and full encoder output in
every comparison. It prints aggregate counts only.

* `base` uses the ordinary 1,536-byte split and compares 512 and 768
  dimensions with and without Tallyho's I8 storage. `full` preserves the
  coordinates returned by the service at the selected width. The model
  and inference precision stay fixed. Queries stay in floating point.
* `title` supplies up to 180 bytes of the session title. `context` also
  prepends up to 256 bytes of the preceding user message to passages
  starting with a reply. Only the original passage counts for scoring.
* `short` and `long` use 768- and 3,072-byte limits without extra context.
  Title, context and size variants change conversation inputs only.
  Directory sources keep their baseline passages. All variants other
  than the precision controls use 512 dimensions and I8 storage.
* To compare `base` with `overlap` alone, append `--overlap` to the
  capture command. Run `score` as above. The original boundaries stay
  fixed. Each database passage after the first in its source gets the
  last 230 bytes (15% of 1,536, rounded down) of the previous original
  passage, trimmed to valid UTF-8, plus a newline. This can add up to
  231 bytes per passage. Both the encoder and the scorer see that text,
  and `budget` charges repeated bytes in full. An answer can appear in
  two passages. The newline also separates pieces of a split message,
  so this measures reuse of nearby text, not exact matches spanning a
  split. Directory inputs, including file-based chats, stay unchanged.

The scorer sorts passages by exact cosine across all collections.
`source1`, `source5`, `primary1`, `primary5`, `either1` and `either5` use the same
source grouping as the fusion benchmark. `flat5` and `flat20` count
answers in the top five or twenty individual passages before grouping.
`lexical1` and `lexical5` search all passages using one BM25 index.
`bm25first` and `bm25five` restrict that same index to the twenty
semantic candidates. Equal scores in the restricted list retain semantic
order. The regular library CLI uses a separate index per collection.
`flat20` is the maximum any reranker can recover from those candidates.

`first_bytes` sums the lengths of first hits. `budget` counts answers
among the longest prefix of the ranking that fits in 3,072 bytes of
passage text. This controls for larger passages returning more text.

For offline reranker experiments, add this command inside the subshell
above, before the cleanup trap removes the snapshot:

```sh
"$lab/bin/capture" candidates "$scratch/run" > "$scratch/ranks.jsonl"
```

The file has one JSON object per question, in label order. Each object contains the top 100 baseline passage
indices for cosine (`dense`, 512 I8) and BM25 (`sparse`, up to 100).
Indices start at zero in `base.json`'s passage list after a stable sort
by library then source, both in ascending UTF-8 byte order. Preserve the
order of passages within each source. These are individual passages
from a single combined corpus, before grouping or fusion. Keep the
rankings with the exact snapshot that produced them.

### One extra vector per indexed conversation source

Use `--conversation` to test whether a sample of the whole conversation
helps rank its passages. Use the same `lab` build, loopback encoder and
private input files as above. The run needs at least one conversation.
Conversation IDs must be unique across collections, and `titles.json`
can have at most one entry per source ID. Use `{"titles":[]}` to omit
titles. Capture checks these conditions before contacting the encoder.

```sh
(
  set -eu
  umask 077
  scratch=$(mktemp -d)
  trap 'rm -rf -- "$scratch"' EXIT
  export TMPDIR="$scratch"
  "$lab/bin/capture" 9932 library.json probes.json titles.json "$scratch/run" --conversation
  "$lab/bin/capture" score "$scratch/run"
)
```

Capture first records `base` with the usual 1,536-byte split. It then
encodes one document per indexed chat source, including file-based chats.
For OpenCode this covers the session. OpenClaw partitions sessions into
[ranges of 256 sequence numbers](../adapters/history.md#openclaw); each
range gets its own sample and vector. Each document
uses the title (up to 180 bytes, or `none`) and up to eight exchanges
in order. Each user starts an exchange. Leading assistant messages form
one exchange. For longer chats, the eight positions are `floor(i × (n − 1) / 7)`
for `i` from 0 to 7 and `n` exchanges, including the first and last.
Each sample keeps the first 128 bytes of the user message and the first
192 bytes of the last assistant reply, where present. Prefixes end on
UTF-8 boundaries. The encoder receives these excerpts joined with newlines.
No text is generated. `conversation.json` maps collection and source to
vector ID. The encoder reuses identical inputs, so the increase in
`cumulative_vectors` can be smaller than the reported `sources` count.

Compare `base 512 i8 all` with `conversation 512 i8 all`. Both use the
same query vectors and original passages. The second ranks each chat
passage by `0.75 × passage cosine + 0.25 × conversation cosine`. Notes
keep their passage cosine. This can move a chat relative to other sources
while preserving the order of its passages. Titles and sampled text
never count as additional evidence. `candidates` still exports baseline
rankings. Run `--overlap` separately in a fresh directory.

Divide counts by `n` for hit rates. `source1` and `source5` count probes
whose labeled collection and source rank first or in the first five
distinct sources. `primary1` and `primary5` also require the answer
substring in that source's first passage. `either1` and `either5` allow
the second passage too. A gain in source hits alone can leave answer
coverage unchanged.

#### Replaying cross-language questions

[translated.json](translated.json) supplies one question per fictional
chat, in the other language. Use the 20 sources from `recall.json` and
`fusion.json` together in an `opencode` collection. Keep the source IDs,
titles, and user and assistant messages in their original order. Use the
same titles for `titles.json`. Pass `translated.json` as the probes file.

In this run, 60 answerable questions from `recall.json`, `holdout.json` and
`fusion.json` produced 56 correct first sources with passage vectors
alone and 59 with the blend. The first passage contained the answer for
39 and 41 questions respectively. For the 20 translated questions, both
methods ranked all 20 sources first, with 11 answers in the first passage
and 18 in the first two. Each run used the same 68 passages, 512 dimensions
and I8 storage. These are small, related conversations with known answers.
They do not measure when automatic recall should stay silent.

## Testing against an archive snapshot

`capture archive` adds fictional targets to a private copy of the vector
caches. It reads the stored passages and I8 vectors directly, checks the
cache state and generation, and reconstructs split messages before sampling
chats. It never opens the original conversation databases. The encoder
receives chat samples, available titles, fixture passages and queries.
Use a trusted local endpoint and private scratch space: temporary files
include vectors and a plaintext search index. Keep the plan and all
private labels out of the repository.

Build `lab` as [above](#passage-selection-and-embedding-precision).
A plan can start with the fixtures alone. Add one entry per copied
cache, for example:

```json
{
  "collections": [
    {"name": "notes", "cache": "/private/snapshot/notes"},
    {"name": "chat", "cache": "/private/snapshot/chat", "exclude": ["active-chat-id"]}
  ],
  "fixtures": ["bench/recall.json", "bench/fusion.json"]
}
```

Paths are relative to the working directory unless absolute. Collection
names must be distinct, contain no colon and differ from `fixture`.
Exclude conversations that contain the evaluation questions. Run from
the repository root with a private `plan.json`:

```sh
(
  set -eu
  umask 077
  scratch=$(mktemp -d)
  trap 'rm -rf -- "$scratch"' EXIT
  TMPDIR="$scratch" "$lab/bin/capture" archive 9932 plan.json bench/dialogue.json
)
```

[dialogue.json](dialogue.json) contains 80 English and French prompts.
Each answerable probe labels one source and an exact substring of its
final reply. To test real questions, make a private copy and append entries
with `library` matching a collection name, `source`, `text`, `answer`,
`kind` and optionally `previous`. Leave both `source` and `answer` empty
for negative controls. The runner rejects missing evidence. A substring
can occur in a rejected proposal or in other chats too.

After the corpus counts, each line gives the zero-based query number,
whether the previous user text was prepended, the ranking method and
JSON flags. Every pair runs both ways, regardless of the plugin's policy.

- `source1` and `source5` count distinct (collection, source) pairs.
  `primary` and `either` require the right first source and the marker
  in its best passage or either of its two best passages, respectively.
- `lexical` ranks literal tokens with BM25 across one combined index.
  It omits plugin filtering and per-collection fusion. `passage` ranks
  by cosine. `title` and `conversation` give the extra vector 25% of
  the score. Sources without that vector keep their passage score.
- `offered` is a comparison threshold: any lexical hit, or cosine score
  at least 0.80 and a lead of at least 0.05 over the next distinct source
  if present. Measure actual suggestions separately through the plugin.

To count first-source hits by probe type, redirect the command's output
to `results.txt` and group the rows using the same probe file:

```sh
tail -n +2 results.txt | jq -Rn --slurpfile labels bench/dialogue.json '
  [inputs | split(" ") |
    {group: [$labels[0].queries[.[0] | tonumber].kind, .[1], .[2]],
     hit: (.[3] | fromjson | .source1)}] |
  group_by(.group)[] | [.[0].group[], (map(select(.hit)) | length), length]'
```

### Archive snapshot, 27 December 2026

The nine collections contributed 23,880 passages after excluding the
active session. The 20 fictional chats added 68 passages. Of the 5,361
sources, 1,779 were chat sources, including separately indexed ranges.
Only 113 of the 1,759 real chat sources had titles. All 20 fictional chats
had titles, so a title comparison on them has much better coverage.
Two release runs reproduced all 564 outcomes in 82 and 90 seconds.
The scorer peaked at 296 and 358 MiB, excluding the encoder.
Each run requested 2,068 distinct new vectors, including
the fixture and query vectors. At 512 I8 coordinates, one extra vector
per real chat would require about 0.86 MiB before scales and index data.

Each cell counts questions where the labeled source ranked first. The
paired rows always prepend the previous user question, including when
the user changed subjects. Half of the direct questions cross languages.

| Questions | Literal BM25 | Passage | + title | + sampled chat |
| --- | ---: | ---: | ---: | ---: |
| Direct (20) | 3 | 18 | 18 | 18 |
| Follow-up alone (20) | 1 | 0 | 0 | 0 |
| Follow-up paired (20) | 5 | 11 | 11 | 12 |
| Long switch alone (10) | 4 | 10 | 10 | 10 |
| Long switch paired (10) | 3 | 5 | 5 | 5 |
| Short switch alone (10) | 4 | 9 | 8 | 9 |
| Short switch paired (10) | 2 | 3 | 3 | 3 |
| Private probes (10) | 4 | 1 | 0 | 0 |

For direct questions, each dense method found the answer marker in
12 first passages and in 18 of the top two passages from the winning
source. For paired follow-ups, both passage and sampled-chat retrieval
ranked the target in the first five sources all 20 times and found the
answer in 10 first passages. The sample helped one more source come
first. The bigger improvement came from providing the prior question.

The wording matters. With the previous question included, passages
and the sampled blend found all eight single-subject follow-ups first.
For the 12 questions about the other of two alternatives, they found
only three and four first, respectively. All three dense methods
ranked 9/10 cross-language direct questions first.

The hybrid rule used in this run paired 11/20 follow-ups and none of the 20 topic
switches. Using that choice of input in the offline scorer, passages
ranked 5/20 targets first and the sampled blend ranked 6/20 first.
Both put 11/20 in the top five. These are ranks before the plugin
filters candidates and suppresses repeated suggestions.

With the cosine and lead thresholds, passage retrieval admitted nine
direct questions and the sampled blend admitted seven. Both admitted
five paired follow-ups. For the ten missing-fact questions on their own,
passages met the thresholds twice and the sampled blend once. Neither
passed an unrelated prompt alone. Forcing context on the six unrelated
prompts with previous text caused two false positives with each method.

The ten private questions targeted seven real OpenCode chats. We wrote
the questions independently of titles, then located an assistant message
containing a known marker. These are exploratory checks. Some markers
only identify the topic, several chats can discuss the same subject and
only one source per question received credit. The source counts cannot
establish answer accuracy or generalize to the whole archive.

### What the plugin suggested

#### Archive frequencies, 29 December 2026

We indexed the 20 fictional OpenCode chats (68 passages) from `recall.json`
and `fusion.json`. We queried `suggest-hybrid` with the port preset and
1:8 weights, then passed the same candidates through both versions of
`hybrid-references`. Each prompt started a fresh session. The 150 prompts
come from those two files, `holdout.json`, `translated.json` and all of
`dialogue.json` except dependent follow-ups.

| Result | [Previous selector](https://github.com/angristan/harkback/tree/dc8ec525a7fc97d3dc070e7e1f5a5cd13021d487) | Archive frequencies |
| --- | ---: | ---: |
| Labeled source in either reference | 92/120 | 87/120 |
| Labeled source first | 90/120 | 86/120 |
| Labeled source on identifier queries | 16/16 | 16/16 |
| Labeled source on translated queries | 10/20 | 9/20 |
| Any suggestion when the answer was absent | 9/30 | 8/30 |

The new selector missed five more sources and made one fewer suggestion
on negative controls. We used these fixtures during development. The
scores measure source selection on a small archive. They tell us little
about answer accuracy or performance on unseen prompts.

#### Earlier follow-up experiment

For a separate replay, we indexed just the 20 fictional chats in a
temporary OpenCode collection. We fed the release daemon's `suggest`
and `suggest-hybrid` results through the plugin hooks, including the
preceding turn, with a stub root check and 1:8 hybrid weights. We counted
a match if either reference named the labeled source. A prompt could
yield both a correct and an incorrect reference.

| Prompts | Hybrid alone | Hybrid with follow-up recall |
| --- | ---: | ---: |
| Direct | 16/20 | 16/20 |
| Dependent follow-ups | 3/20 | 7/20 |
| Long topic switches | 7/10 | 7/10 |
| Short topic switches | 6/10 | 6/10 |
| Missing fact: any suggestion | 5/10 | 5/10 |
| Unrelated: any suggestion | 1/10 | 0/10 |

With follow-up recall, 5/20 follow-ups had the right first reference.
The number with at least one wrong reference rose from 3 to 8. Keyword
recall changed seven follow-up queries and found no labeled follow-up
sources in either mode. The first hybrid prototype paired questions by
shape alone. It recovered 10/20 follow-ups but cut short-switch matches
from 6 to 2. We used those errors to refine the rule, so these results
need independent validation.

We also merged two sets of candidates offline: the fictional daemon's
results and live archive results with the active source filtered out.
This approximates competition across collections; each daemon had
already limited its own results. The revised hybrid plugin recovered
7/20 follow-ups versus 2/20 without pairing. Five follow-up cases in
each replay had an unavailable lookup on at least one turn. With pairing,
14/20 follow-ups included an off-target reference and 13/20 negative
controls triggered a suggestion. The fictional answers are unique in
their fixture. A real archive match could still be useful.

On the live sockets, 112 lexical lookups had a median of 10.3 ms,
p95 of 16.4 ms and no failures. Across 144 hybrid requests the median
was 75.8 ms, p95 was 99.5 ms and seven failed. These counts include
candidate queries from the earlier rule. In a separate run during bulk
encoding, 118 of 124 first hybrid attempts failed. These are client
lookup times with a 100 ms timeout, excluding Desktop and generation.
Keep automatic hybrid and follow-up recall opt-in.

## Experimental automatic suggestions

Keep [hybrid recall](../docs/recall.md#experimental-hybrid-recall)
opt-in. In a separate synthetic trial, it recovered many paraphrases
but also suggested the wrong context for a rental question. The user
asked about hanging a mirror in a flat. The suggestion described
drilling into a workshop wall. Only a follow-up search found the lease.

The trial put 39 fictional conversations (87 passages) in one OpenCode
collection. It combined the sources in `recall.json` and `fusion.json`
with 19 extra conversations, including similar stories about other
people and places. We used the plugin's prompt and context hooks,
socket client, a release daemon built with Blood 0.0.24 and a warm
EmbeddingGemma 2 encoder on the local Intel NPU. The root-session
check was a stub. This was a one-off experiment outside the CLI replay
above. We used the extra examples to tune the selection rules.

Each cell counts prompts where the plugin suggested the labeled source.
The first column uses the plugin's lexical `references` mode. The other
columns give the library's lexical-to-vector weight ratio.

| Prompts | Lexical | 1:1 | 1:8 | 1:100 |
| --- | ---: | ---: | ---: | ---: |
| Identifiers | 12/12 | 12/12 | 12/12 | 12/12 |
| Paraphrases | 1/20 | 17/20 | 19/20 | 19/20 |
| Decisions | 3/12 | 8/12 | 8/12 | 8/12 |
| Everyday questions | 0/8 | 1/8 | 2/8 | 3/8 |
| Dependent follow-ups | 0/8 | 0/8 | 0/8 | 1/8 |
| Short toothpaste and UniFi prompts | 0/4 | 4/4 | 4/4 | 4/4 |

All modes stayed silent on 16 generic or unrelated prompts. On eight
questions where the current prompt supplied different circumstances,
the four modes suggested history 0, 3, 3 and 5 times respectively.
For eight topical questions with no recorded answer, the counts were
1, 3, 3 and 3. A source hit alone says little about answer quality.

Four fresh assistant sessions answered the same eight everyday questions
and eight changed-circumstance prompts, split across two sessions per
mode. With manual keyword search and reads available, both lexical and
1:100 hybrid runs handled all 16 cases correctly. The assistants made
47 manual calls with lexical hints and 40 with hybrid hints. Each case
was answered once per mode, so the difference could reflect run variation.

Across four runs of 112 hybrid lookups (two at 1:100), the median was
28 ms, p95 was 51 ms and the slowest was 90 ms. All completed within
100 ms. This measures a small synthetic library and excludes Desktop,
the live session lookup and model generation. A separate test paused
the encoder: hybrid timed out, lexical requests finished in under 10 ms
and the next hybrid request succeeded after the encoder resumed.
