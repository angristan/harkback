# Finding evidence in conversation history

On LongMemEval-S, manual `find-hybrid` at the default `1:1` retrieved
**all required sessions on 377 of 419 questions** in its first five
results, using only the user's messages. The literal-term benchmark
reached **378** at `1:8`. Ranking each turn separately gave **306**.
An [experiment combining sessions and individual turns](sessions.md)
reached **399** with access to the full candidate list.

These measurements answer different questions:

- [Which documents did the ranker find?](#which-documents-did-search-find)
  gives the ranker literal terms and one document per session or turn.
- [How does the command compare?](#same-text-and-encoder) sends the raw
  question to the daemon and compares it with other ranking methods.
- [Multilingual retrieval](multilingual.md) checks where the source
  ranked and which evidence a reader could see in **full conversations**.
- [Automatic suggestions](#when-does-recent-context-suffice) can abstain.
  The plugin suggested a reference for 103 of 450 MSBench questions
  that needed history. [Reader tests](agent-recall.md) also measure
  whether an agent searched, verified the evidence and gave sound advice.

[Languages](#how-often-did-a-translated-question-find-the-source) ·
[Earlier messages](#does-an-earlier-user-message-help) ·
[Reproduce](#reproduce)

## Which documents did search find?

[LongMemEval-S, cleaned](https://huggingface.co/datasets/xiaowu0162/longmemeval-cleaned/tree/98d7416c24c778c2fee6e6f3006e7a073259d48f)
(MIT) supplies a separate history for each question. We used the
[upstream labels](https://github.com/xiaowu0162/LongMemEval/blob/9e0b455f4ef0e2ab8f2e582289761153549043fc/src/retrieval/run_retrieval.py#L202-L229)
and [exclusions](https://github.com/xiaowu0162/LongMemEval/blob/9e0b455f4ef0e2ab8f2e582289761153549043fc/src/retrieval/run_retrieval.py#L389-L408).
Of 500 questions, 30 are abstentions and 51 more lack labeled user text.
Session search joins each session's user messages with spaces. Turn search
ranks each user message separately.

[**Any** and **all**](https://github.com/xiaowu0162/LongMemEval/blob/9e0b455f4ef0e2ab8f2e582289761153549043fc/src/retrieval/eval_utils.py#L24-L29)
count questions where at least one or every labeled document appears in
the first *k*. Each question contributes zero or one. Three session
questions and six turn questions need more than five documents.
[**nDCG**](https://github.com/xiaowu0162/LongMemEval/blob/9e0b455f4ef0e2ab8f2e582289761153549043fc/src/retrieval/eval_utils.py#L4-L21)
gives the first two positions equal weight, then discounts later hits by
`1 / log2(rank)`. Higher is better.

| Unit | Method | Any@5 | All@5 | nDCG@5 | Any@10 | All@10 | nDCG@10 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Session | BM25 | 395 | 342 | 0.8541 | 405 | 376 | 0.8731 |
| Session | Cosine | 400 | 370 | 0.8894 | 413 | 401 | 0.9059 |
| Session | Hybrid `1:1` | 406 | 376 | 0.9140 | 414 | 395 | 0.9253 |
| Session | Hybrid `1:8` | 403 | 378 | 0.9077 | 415 | 403 | 0.9218 |
| Turn | BM25 | 349 | 251 | 0.6415 | 373 | 304 | 0.6768 |
| Turn | Cosine | 394 | 295 | 0.7349 | 404 | 347 | 0.7676 |
| Turn | Hybrid `1:1` | 391 | 304 | 0.7419 | 400 | 341 | 0.7660 |
| Turn | Hybrid `1:8` | 393 | 306 | 0.7532 | 408 | 358 | 0.7855 |

With `1:8`, the first five results covered every label on **90.21%** of
session searches and **73.03%** of turn searches. The difference between
the two hybrid settings was small. The following counts are questions
where `1:8` found all the evidence and the other method didn't (**gained**)
or the reverse (**lost**).

| Compared with | Sessions: gained / lost at 5 | Turns: gained / lost at 5 | Sessions at 10 | Turns at 10 |
| --- | ---: | ---: | ---: | ---: |
| BM25 | 45 / 9 | 71 / 16 | 32 / 5 | 63 / 9 |
| Cosine | 9 / 1 | 20 / 9 | 2 / 0 | 14 / 3 |
| Hybrid `1:1` | 12 / 10 | 20 / 18 | 14 / 6 | 29 / 12 |

On the 121 multi-session questions, `1:8` retrieved every required
session 103 times, and every required turn 66 times. In turn search it
found at least one labeled message 116 times. Opening the first useful
match can leave other parts of the answer undiscovered.

There were 794 labeled sessions in 19,933 positions and 832 labeled
turns in 102,236 positions. We left 58 blank sessions and seven blank
turns unindexed and kept their positions. Repeated non-target session
IDs occupy separate positions. Labels, dates and original IDs stayed
outside the ranker.

### Comparisons on the same questions

We rescored the top ten session IDs from two published runs. We verified
all 500 question IDs and texts and kept repeated distractors in place.
Both projects used `answer_session_ids` on all 500 questions. Those
targets differ from the user-only labels on 32 of the 419 scored questions.

| Session search | Any@5 | All@5 | nDCG@5 | Any@10 | All@10 | nDCG@10 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| MemPalace raw | 402 | 358 | 0.8615 | 411 | 393 | 0.8785 |
| ICM v2 | 407 | 377 | 0.9153 | 414 | 403 | 0.9280 |
| Harkback `1:8` | 403 | 378 | 0.9077 | 415 | 403 | 0.9218 |

Harkback `1:8` and ICM were one question apart on all@5. Harkback
found all the sessions on 15 questions ICM missed and missed 14 that
ICM found. At ten, each gained 11 over the other. Against MemPalace,
Harkback gained 34 and lost 14 at five. ICM ranked the labeled sessions
higher on average by nDCG at both cutoffs.

The [ICM v2 run without dates](https://github.com/rtk-ai/icm/blob/a0c13a52bdcdb5d023264bdd8d6c99f336db1f40/bench/amb/results/longmemeval-s-icm-v2-session-user-nodate-20261006.json)
and [MemPalace raw run](https://github.com/MemPalace/mempalace/blob/61d02e10fe23ce102b11c64fff91f50da55f5dd7/benchmarks/results_mempal_raw_session_20260414_1629.jsonl)
use [different encoders and input limits](https://github.com/rtk-ai/icm/blob/a0c13a52bdcdb5d023264bdd8d6c99f336db1f40/bench/amb/README.md#L265-L283).
Both join user turns with newlines. The [raw benchmark](https://github.com/MemPalace/mempalace/blob/61d02e10fe23ce102b11c64fff91f50da55f5dd7/benchmarks/longmemeval_bench.py#L187-L226)
calls ChromaDB directly. We compared rankings without running either system.

[Fourth reports](https://github.com/autonomous-ai/physical-ai/blob/d86a6caf7df5ef1be1acd571d712d86485a83050/os/docs/memory-evaluation.md#L134-L149)
81.86% all@5 on user sessions and 57.28% on user turns using FTS5 with
the same exclusions.

[Hotmemory reports](https://github.com/hotdata-dev/hotmemory/blob/1bca56cd605f43f6a2849a6a9189eb66bf79e3f2/docs/benchmarks.md#L15-L69)
session all@5 of **94.75%** (397/419) with `text-embedding-3-small`
and 90.45% with its blend. Its [user-only targets](https://github.com/hotdata-dev/hotmemory/blob/1bca56cd605f43f6a2849a6a9189eb66bf79e3f2/bench/data.py#L68-L131)
and [binary scoring](https://github.com/hotdata-dev/hotmemory/blob/1bca56cd605f43f6a2849a6a9189eb66bf79e3f2/bench/metrics.py#L38-L49)
match this metric. We couldn't rescore its rankings because they aren't
public. These results don't establish a state-of-the-art score for Harkback.

Most of the 20-question gap between manual `1:1` and Hotmemory's
vector run comes from two categories. On multi-session questions,
Harkback retrieved all the evidence sessions on **102 of 121** and
Hotmemory reported **114**. On temporal reasoning the counts were
**108 of 127** and **114**. These compare `byTypeAtFive` with the
[published rates](https://github.com/hotdata-dev/hotmemory/blob/1bca56cd605f43f6a2849a6a9189eb66bf79e3f2/docs/benchmarks.md#L60-L69).
They don't tell us which individual questions each system missed.

### Same text and encoder

We also ran [the manual command](controlled.ts) and two controlled
comparisons on **the same questions, English user text, positions,
labels and local encoder**. Every number below is session all@5. The
first three rows have 419 questions each. The last two use the same
18 questions that have both a Hebrew translation and labeled user text.

| Questions | Literal `1:8` | Whole cosine | FTS5 + passage | FTS5 + whole | Manual `1:1` | Manual `1:8` |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| English | 378 | 376 | 372 | 377 | 377 | 375 |
| Korean | 356 | 354 | 356 | 355 | 355 | 354 |
| Chinese | 370 | 365 | 361 | 367 | 360 | 365 |
| Hebrew | 16 | 16 | 16 | 16 | 16 | 16 |
| Paired English | 17 | 18 | 18 | 18 | 18 | 17 |

Against FTS5 + passage on English questions, manual `1:1` gained ten
complete sets and lost five. Against FTS5 + whole it gained seven and
lost seven. With Chinese questions it lost twelve and gained five
against FTS5 + whole. The ranking methods trade places across languages.

- **Whole cosine** ranks one vector per joined session, adapting
  [Hotmemory's cosine search](https://github.com/hotdata-dev/hotmemory/blob/1bca56cd605f43f6a2849a6a9189eb66bf79e3f2/src/hotmemory/hotdata.py#L870-L899).
  We kept the original positions and repeated IDs. Hotmemory's published
  run uses a different encoder, a token limit, date order and deduplication.
- **FTS5 + passage / whole** uses SQLite FTS5 on each session and either
  the best passage cosine or whole-session cosine. We adapted ICM v2's
  [query preparation](https://github.com/rtk-ai/icm/blob/b49db9b9bac40e684d12362f17a752c6b2f90330/crates/icm-store/src/store/rows.rs#L145-L206),
  [text and vector search](https://github.com/rtk-ai/icm/blob/b49db9b9bac40e684d12362f17a752c6b2f90330/crates/icm-store/src/store/ranked.rs#L182-L271)
  and [rank fusion](https://github.com/rtk-ai/icm/blob/b49db9b9bac40e684d12362f17a752c6b2f90330/crates/icm-core/src/fusion.rs#L73-L152).
  We used the full candidate lists, at most 100 positions, without
  dates, topics or metadata. These comparisons isolate ranking choices.
  We didn't run either full product.
- **Manual** indexes one joined user message per session through the
  OpenCode adapter. Both weights use the same index. The daemon parses
  the original question and applies [manual ranking](../docs/search.md#how-results-are-ordered).
  It rejected three English, two Korean, one Chinese and zero Hebrew
  questions. Rejections count as misses; infrastructure failures stop
  the comparison. The command returns at most five sources.

For this table we capped **every** method at 32,000 UTF-8 bytes per
session, keeping complete characters. That clipped four distractors
in four English histories and no targets. We reused cached embeddings
for identical input strings. The server used chunk averaging. Changing
the last 256 bytes of synthetic inputs from 1,500 to 32,000 bytes changed
the vectors; repeating the same input reproduced them. This checks tail
sensitivity without establishing the server's exact token boundaries.

We also repeated the English comparison with
[Hotmemory's session ordering](https://github.com/hotdata-dev/hotmemory/blob/1bca56cd605f43f6a2849a6a9189eb66bf79e3f2/bench/data.py#L119-L162).
Of 419 histories, 199 weren't in chronological order. Sorting by date
and dropping 58 blank entries and 11 repeated IDs left 19,864 sessions.
Some rankings changed. On every question, all six methods kept their
original any@5 and all@5 outcomes. This check kept the same local
encoder and byte limit.

In a separate **uncapped** run, English manual `1:1` scored 403 any@5,
377 all@5 and 0.9100 nDCG@5. It tied the published ICM run on all@5,
with nine gains and nine losses. Against published MemPalace it gained
40 and lost 21. Manual `1:8` scored 400, 375 and 0.9002; gains and
losses were 16/18 against ICM and 32/15 against MemPalace. These
comparisons use the [published rankings](#comparisons-on-the-same-questions)
with their original encoders.

### Can one session help find another?

Yes, on these short histories. Scoring each session against the first
result as well as the question raised English **all@5 from 189 to 193**
on 205 evaluation questions. The same step took Chinese questions from
183 to 190. It cost no extra encoder calls once we had one vector per
whole session.

Each cell counts questions with **all** the labeled sessions in the
first five. We used the English user text, 32,000-byte cap and encoder
[above](#same-text-and-encoder), with Blood 0.0.28. **Supported** starts
from **coverage**. **Related** and **expanded** start from **passage + terms**.

| Questions | Count | Manual `1:1` | Passage + terms | Whole + terms | Related | Expanded | Coverage | Supported |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| English, development | 214 | 193 | 189 | 195 | 196 | 196 | 197 | 203 |
| English, evaluation | 205 | 184 | 182 | 187 | 188 | 188 | 189 | 193 |
| Chinese, development | 214 | 185 | 189 | 191 | 191 | 190 | 191 | 195 |
| Chinese, evaluation | 205 | 175 | 179 | 183 | 188 | 181 | 183 | 190 |
| Korean, development | 214 | 184 | 184 | 182 | 185 | 185 | 182 | 179 |
| Korean, evaluation | 205 | 171 | 172 | 173 | 182 | 177 | 173 | 183 |

We [grouped questions](longmemeval.ts) that share any labeled user
text, including indirect links. For each of the 405 groups we hashed
the smallest question ID with SHA-256. An even first big-endian 32-bit
word assigned the group to development. We tried several scoring rules
there and fixed each reported method before evaluating it. We had
already seen evaluation results for related and expanded when we chose
supported. Earlier benchmarks used the full dataset too. Some evaluation
targets appear as distractors in development. See the [overlap check](sessions.md#how-much-text-do-the-splits-share)
for the smaller `--fold test-unseen` subset.

**How the [scores](score.blood) work.** Count each distinct query term
once per session. A term in `d` of `N` nonblank sessions weighs
`ln((N + 0.5) / (d + 0.5))`. Scale cosine scores to 0–1 within the
history, mapping a constant score to zero.

- **Passage + terms** adds the best passage cosine to the sum of the
  matched term weights, also scaled to 0–1. **Whole + terms** uses
  whole-session cosine instead.
- **Coverage** (`whole_coverage`) adds whole-session cosine to the
  matched weight divided by the total query weight present anywhere in
  the history. The denominator is at least one, so a match on common
  words alone may contribute little.
- **Supported** and **related** add the cosine between each session
  and the top session in their respective starting orders. This
  feedback step uses whole-session vectors and unscaled cosine.
- **Expanded** takes terms from its top session that occur in another
  session and are absent from the query. It picks the rarest first,
  up to the number of distinct query terms. Each session gets the
  weight of the selected terms it contains, divided by the greater
  of one and the total query weight, including unmatched terms.

On English evaluation questions, supported gained nine complete sets
and lost none against manual `1:1`. One gain came from a rejected manual
query. Against coverage alone it gained four and lost none. These four
changes came from four groups. With Chinese questions the corresponding
pairs were 17 gains and two losses against manual, seven gains and no
losses against coverage. The effect varied: on Korean development
questions, feedback lost three sets and gained none. All seven methods
scored 16/18 on the small Hebrew subset.

Across both English splits, supported reached **396/419** all@5,
**415/419** any@5 and **0.9467** nDCG@5. Sorting and deduplicating
sessions as above preserved all three scores on every question.
[Hotmemory's vector run](#comparisons-on-the-same-questions) reports
397, 412 and 0.9375 with a different encoder. Supported found all
sessions for 109/121 multi-session and 117/127 temporal questions;
Hotmemory reports 114 in each category. The published totals don't
allow a paired comparison.

The benchmark holds the entire candidate set in memory. The CLI and
daemon index passages and don't use this feedback step. Retrieving the
right sessions doesn't tell us which messages a reader saw or whether
it answered correctly.

Add [`--turns`](sessions.md#run-the-comparison) to compare session
rankings using individual turns. We [simulated passage selection](sessions.md#which-messages-would-a-reader-see)
separately to check how much of the evidence a reader would see.

### Ranking setup

The original comparisons used Blood 0.0.26 (`--release --opt 3`) and
the [pinned Tallyho library](../docs/build.md#build-the-cli).
The [literal-term ranker](capture.blood) for LongMemEval and MSBench
compares BM25, exact cosine and reciprocal rank fusion with the default
`1:1` and a vector-heavy `1:8` weighting. Within each method, the best
passage determines the document score. Fusion combines the two ranks for
the same document even when the winning passages differ. A document
over 1,536 UTF-8 bytes can span several passages. BM25 uses unique
literal query terms and omits unmatched documents. Changes to
[manual fusion](../docs/search.md#how-results-are-ordered) don't affect
these rankings.

The [EmbeddingGemma 2 port preset](../docs/search.md#embedding-profiles)
used 512 indexed dimensions, `i8` storage and the [same encoder](README.md#search-results-25-december-2026)
as the synthetic replay. All four methods searched the same text. The
vector and hybrid methods shared one query embedding. We didn't use a
reranker, generated summaries or an answer model.

## How often did a translated question find the source?

If hybrid search finds the right chat but the answer is missing, repeat
the query with `explore-all` and the same encoder. If none of the hits
fit, try fewer, more distinctive words. If a natural-language question
is rejected, [cosine search](multilingual.md#when-does-cosine-alone-help)
can help. Use the original language when you know it.

On [271 English questions about French EU texts](multilingual.md#french-passages),
the revised default ranked the right passage first **220 times, up
from 177**. Top-five hits rose from 221 to 250. Results varied by
language, encoder and archive. See [the full comparisons](multilingual.md)
for independent fixtures, longer conversations and missed evidence.

### Development questions

We indexed 20 [fictional chats](recall.json) from two [development sets](fusion.json)
as one OpenCode collection. For each chat we wrote a question in the
[other language](translated.json) and [six more versions](languages.json).
The same 20 targets recur in each group. These are synthetic paraphrases
without independent translation review.

**Manual** gives correct sources **first / in the top five** for
`find-hybrid`. **Suggested** counts questions where automatic hybrid
references included the right source. Each group has 20 questions.

| Question | Manual `1:1` | Manual `1:8` | Suggested `1:1` | Suggested `1:8` |
| --- | ---: | ---: | ---: | ---: |
| English ↔ French | 14 / 20 | 20 / 20 | 1 | 9 |
| Spanish | 18 / 20 | 20 / 20 | 7 | 16 |
| Russian | 20 / 20 | 20 / 20 | 13 | 13 |
| Arabic | 19 / 20 | 19 / 20 | 8 | 8 |
| Hindi | 20 / 20 | 20 / 20 | 9 | 9 |
| Chinese | 19 / 20 | 19 / 20 | 12 | 12 |
| Japanese | 19 / 20 | 19 / 20 | 14 | 14 |
| Same language (control) | 18 / 20 | 20 / 20 | 16 | 18 |

With the [previous engine](https://github.com/angristan/harkback/commit/1faed8ef368c02f0c5ee861d492a895063221eb1)
at `1:8`, manual hybrid search dropped the strongest cosine match
from the first five on seven English–French questions. In all seven
cases it was the right chat. The [new manual ranking](../docs/search.md#how-results-are-ordered)
kept all seven. Automatic suggestions use a separate candidate list.

We checked for the literal answer in the **first** result, including
any earlier user message. We expanded only correct first hits missing
the answer. We used the same `1:1` and `1:8` tests with
[a second encoder](multilingual.md#encoders).

| Encoder | Weights | First / top five before | First / top five now | Answer in first hit now | Extra from exploration |
| --- | --- | ---: | ---: | ---: | ---: |
| EmbeddingGemma 2 | `1:1` | 104 / 116 | 129 / 140 | 70 | 55 of 59 |
| EmbeddingGemma 2 | `1:8` | 115 / 133 | 137 / 140 | 75 | 58 of 62 |
| Qwen3 | `1:1` | 91 / 110 | 113 / 134 | 68 | 43 of 45 |
| Qwen3 | `1:8` | 101 / 126 | 120 / 135 | 73 | 45 of 47 |

Both encoders kept all 16 identifier controls first at both weights.
Across all 100 [answerable controls](selector.ts) outside the translation
group, including those identifiers, top-five hits at `1:1` rose from
85 to 98 with EmbeddingGemma 2 and from 83 to 97 with Qwen3. One and
two previous hits respectively fell off the page. At `1:8` both
encoders found all 100, up from 94 and 91. These controls reuse the
same chats.

EmbeddingGemma 2 at `1:100` also put 137 translations first, but two
identifiers fell to second place. At `1:8` the plugin suggested the
right chat on 81/140 translations. In 53 cases the matching passage
contained the marker. Default references send IDs only, so the agent
still needs to [open the chat](../docs/library.md#read-the-source).

Each translated group also has four familiar topics with missing
answers and four unrelated topics. Automatic recall fired on 20/28
missing-answer cases at `1:8` and `1:100`, and 16/28 at `1:1`. It
stayed silent on all 28 unrelated questions at each weight. These
controls reuse eight intents. At each fixed weight, the keyword-only
and automatic totals stayed the same between engine versions. The 150
automatic candidate responses in `selector.ts` matched byte for byte
between versions at each weight.

After the [one-clause](multilingual.md#when-the-whole-question-is-one-clause)
and [replacement](multilingual.md#replacing-a-hidden-result) changes,
we [compared the two engines](automatic.ts) with the same plugin.
We used 316 distinct queries, both encoders, `1:1` and `1:8`, and
either one collection or eight [partitions](earlier.ts) of the same
chats. The candidate responses and selected excerpts matched in
all **2,528** paired comparisons at fixed settings.

With EmbeddingGemma 2 at `1:8`, splitting the chats reduced suggestions
that included the right source from 177 to 166 of 260. Triggers on
negative controls fell from 20 to 13 of 56. Our [Qwen3 profile](multilingual.md#encoders)
had no `recall` thresholds, so the plugin
[required lexical evidence](../docs/search.md#candidates-for-automatic-recall).
It triggered only on the 16 identifiers in each run. These figures
don't compare the models' ability to select semantic references.

### Should the agent translate a weak query?

We gave a stateless reader the question and excerpts from up to five
hits. It had to choose an action and independently propose two queries:
a shorter one and one in the likely source language. It saw no source
IDs, language labels, reference answers or alternative questions.
We then [ran both proposals](reformulate.ts) at `1:8`.

| English ↔ French, out of 20 | Previous first / top five | Current first / top five |
| --- | ---: | ---: |
| Original | 6 / 13 | 20 / 20 |
| Shorter, same language | 10 / 19 | 19 / 20 |
| Inferred source language | 13 / 13 | 20 / 20 |
| Known source language, fixture control | 20 / 20 | 20 / 20 |

The shorter queries recovered six of the seven missing chats on the
previous engine. Inferring the source language recovered none. With
the new engine, the original question exposed the answer on 13 pages,
exploration on 20 and the reader's chosen action on 17. These count
markers anywhere in the right chat on the returned page. A reader can
still miss a visible answer or choose the wrong hit.

Each run had 60 positives (the 20 above, Spanish and same-language
controls) plus eight negative controls. No proposed query for a positive
contained its answer marker. The reader chose to stop on all four
unrelated questions in both runs. These are small, reused fixtures.
Harkback leaves reformulation to the agent. See [the reader experiment](agent-recall.md)
for actual advice and search costs.

## When does recent context suffice?

[MSBench](https://huggingface.co/datasets/zzJockeylove/MSBench/tree/1acbdcfd77856bf675a8fcc6c5e0fbd1b4b3ca11)
has 45 scenes with ten checkpoints each. At every checkpoint one question
requires the latest 16 messages and another requires earlier history.
Prior history ranges from 7 to 248 messages. It includes the source
needed for 29 questions where the correct answer is to abstain.

We [checked the visible suffix](https://github.com/Jockeylove/MSBench/blob/d7daf8178791a1e2110beacc6dffb79bb05edd85/README.md#L101-L107)
and that each checkpoint extends its predecessor. Questions at each
checkpoint are ordered by the SHA-256 digest of their text. The ranker
receives one question at a time and only the messages available by then.

| Source choice | Recent / 450 | History / 450 | Pairs / 450 | Accuracy |
| --- | ---: | ---: | ---: | ---: |
| Word overlap, one message | 197 | 414 | 183 | 67.89% |
| Word overlap, adjacent pair | 198 | 413 | 182 | 67.89% |
| Word overlap, up to 16 | 182 | 410 | 162 | 65.78% |
| BM25 | 230 | 417 | 210 | 71.89% |
| Cosine | 256 | 426 | 238 | 75.78% |
| Hybrid `1:1` | 250 | 431 | 235 | 75.67% |
| Hybrid `1:8` | 263 | 429 | 247 | 76.89% |
| BM25 and cosine agree | 293 | 398 | 254 | 76.78% |
| Hybrid `1:8`, first two | 290 | 410 | 259 | 77.78% |
| Hybrid `1:8`, first five | 337 | 311 | 220 | 72.00% |
| Hybrid `1:8`, variable cutoff | 339 | 320 | 239 | 73.22% |

**Pairs** counts checkpoints where both decisions were correct. The top
`1:8` result pointed to the right source 692 times. Of the 208 errors,
187 sent the question to older history when recent context sufficed.
Requiring the first two messages to agree on history corrected 27 recent
decisions and lost 19 history decisions. We tried these rules on the same
data, so they need independent validation.

- **Word overlap** chooses the side with the best coverage of unique
  query words, weighted by squared inverse document frequency. We tried
  one message, two adjacent messages and windows of up to 16 on each side.
  Ties favor recent context.
- **Ranking** uses the position of the highest-ranked message across
  both sides. A keyword search with no match chooses recent context.
  Agreement selects history only when both keyword and vector winners
  are there. The winners can be different messages.
- **Shortlists** select history only when every result in the first
  *k* comes from history. The variable cutoff is the median position of
  the first recent message in a random ordering of this checkpoint's
  messages. It ranges from 1 to 11.

### Did the results include the evidence?

For the 450 history questions we also checked the release's `evidence_span`
after both decisions. We treated `e_start` and `e_end` as inclusive,
zero-based message positions. **Any** means at least one message in the
interval appeared in the results. **Whole** means every message did.

| Search across all messages | Any in first | Any in first five | Whole in first five |
| --- | ---: | ---: | ---: |
| BM25 | 243 | 334 | 90 |
| Cosine | 299 | 363 | 202 |
| Hybrid `1:1` | 301 | 357 | 146 |
| Hybrid `1:8` | 307 | 362 | 184 |

At `1:8`, the first result came from history on 429 history questions,
but landed inside the annotated interval on 307. The top five contained
184 whole intervals. Cosine alone covered 202. Only one interval fits
in a single message; 436 fit in five.

This is an exploratory check. The intervals range from one message to 92.
In 351 cases the last message is exactly five positions before the visible
context. Taking the latest five history messages without seeing the
question touches **366** intervals but contains only **eight** in full.
A span can include incidental text. Even a whole interval doesn't show
that a reader would answer correctly.

### Does the plugin suggest a reference?

At `1:8` the plugin suggested a source for **103 of 450 questions requiring
history** and **13 of 450 answerable from recent context**. The optional
`context: "deduplicate"` rule matched the default at each weight. Only
three checkpoints contained an identical full message on both sides.
Requiring a suggested passage to beat every visible message on word
overlap reduced those counts to 81 and 4. That would have suppressed
22 history triggers to avoid nine unnecessary suggestions.

The ranking above searched recent and prior messages together. To test
automatic recall we indexed **only the prior messages**, one note per
message. Each question started fresh. We supplied the 16 visible messages
to the plugin's prompt and context hooks. The [deduplication limits](../docs/recall.md#optional-selection-rules)
still apply. The overlap control used the full 16 messages.

History and recent count questions that triggered a suggestion. For
comparison with the source-choice rules, we also scored a suggestion
as a vote for history and silence as a vote for recent context. The agent
can still search after a silent turn. The last two columns count history
questions with **any / whole** interval coverage among the five candidates
and among the references actually suggested.

| Rule | History / 450 | Recent / 450 | Pairs / 450 | Accuracy | Candidates / 450 | Suggested / 450 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Default `1:8` | 103 | 13 | 100 | 60.00% | 365 / 190 | 92 / 0 |
| Overlap `1:8` | 81 | 4 | 80 | 58.56% | 365 / 190 | 75 / 0 |
| Default `1:100` | 104 | 17 | 100 | 59.67% | 370 / 206 | 93 / 0 |
| Overlap `1:100` | 82 | 4 | 81 | 58.67% | 370 / 206 | 76 / 0 |

At `1:8`, 92 of 103 history suggestions pointed into the interval.
No suggested set contained a whole interval. The plugin sends at most
two references, and 231 intervals cover more than two messages. An agent
can [open a reference](../docs/library.md#read-the-source) and keep
searching. We measured selection after successful lookups, independently
of live latency.

These are controls for [source selection](https://github.com/Jockeylove/MSBench/blob/d7daf8178791a1e2110beacc6dffb79bb05edd85/benchmark/generation/protocol.py#L40-L92).
We didn't run the authors' agent or answer models. The [release notes](https://huggingface.co/datasets/zzJockeylove/MSBench/blob/1acbdcfd77856bf675a8fcc6c5e0fbd1b4b3ca11/RELEASE_NOTES.md)
also describe changes to question wording and answers after evaluation.
We don't compare these scores directly with the paper.
MSBench questions and annotations are [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
The dialogues are adapted from [PersonaMem-v2](https://huggingface.co/datasets/bowen-upenn/PersonaMem-v2).

## Does an earlier user message help?

This experiment isolates the change from
[`eb9dc3e`](https://github.com/angristan/harkback/commit/eb9dc3e947527d23f980a9dc90f75a3439f0cb64)
to [`1faed8e`](https://github.com/angristan/harkback/commit/1faed8ef368c02f0c5ee861d492a895063221eb1).
For the newer ranking and semantic citations, see
[full-conversation results](multilingual.md).

We indexed both sides of each conversation through the OpenCode adapter
and replayed manual searches. Each session became a separate conversation,
without titles, dates, speaker prefixes or image captions. On LongMemEval
we kept the same 419 questions and scored the original user turns.
On [LoCoMo](selection.md#evidence-retrieval) we used speaker A as the user
and speaker B as the assistant. Only 699 of 1,297 questions have labeled
evidence from the user side.

The first three score columns count questions with **any / all** labeled
messages. The first includes all ordinary results: the winning passages,
any neighbors, alternate passage and second match. The next two add
`earlier_user` under the earlier or revised keyword rule. The remaining
columns count attached fragments and their extra UTF-8 bytes after
`JSON.stringify`. Arrows run from previous to revised. We used the
[daemon commands](../docs/daemon.md#serve-a-library-over-a-unix-socket)
with `1:8` for hybrid searches.

| Dataset | Daemon command | Ordinary | Previous | Revised | Fragments | Extra bytes |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| LoCoMo | `find` | 701 / 556 | 722 / 572 | 723 / 572 | 2,605 → 1,618 | 756,148 → 465,225 |
| LoCoMo | `find-hybrid` | 709 / 556 | 716 / 565 | 720 / 570 | 1,367 → 764 | 397,482 → 220,267 |
| LoCoMo | `explore-all` | 1,012 / 849 | 1,013 / 850 | 1,014 / 850 | 1,178 → 1,871 | 348,516 → 543,958 |
| LoCoMo | `explore-hybrid` | 889 / 733 | 890 / 735 | 893 / 739 | 863 → 1,506 | 252,870 → 435,699 |
| LongMemEval | `find` | 280 / 159 | 313 / 181 | 310 / 182 | 470 → 339 | 181,889 → 129,792 |
| LongMemEval | `find-hybrid` | 366 / 245 | 372 / 253 | 371 / 256 | 154 → 114 | 63,140 → 45,123 |
| LongMemEval | `explore-all` | 347 / 232 | 356 / 236 | 358 / 243 | 219 → 374 | 83,697 → 140,770 |
| LongMemEval | `explore-hybrid` | 391 / 298 | 392 / 299 | 393 / 302 | 96 → 190 | 39,590 → 74,560 |

After removing `earlier_user`, the ordered hits matched across versions
on all 6,864 searches, including scores and neighboring passages. The
daemon can skip this extra work near its deadline. Both versions ran
against the same index, alternating which ran first. Other replays shared
the encoder, so their timings can't isolate the cost of looking back.

On LoCoMo, `find-hybrid` gained four hits and five complete sets without
losing any, while sending 44% fewer earlier fragments. Of the 764 it
sent, 16 carried labeled message IDs. On the 699 questions with user
evidence, hits on a labeled **user** message went from 369 without the
field to 376 with the previous rule and 380 with the revised one.
Keyword search gained two hits and lost one. Exploration recovered it.

[Removing duplicate questions](selection.md#repeated-questions) left the
gains and losses unchanged for both `find` modes. On the 1,286 distinct
questions, revised keyword search reached 715 hits and 571 complete sets.
Hybrid reached 712 and 568. Keyword search rejected four queries and
hybrid rejected six, counted as misses.

On LongMemEval, keyword `find` gained one hit but lost four, three of
which `explore-all` recovered. Complete sets rose from 181 to 182. Broader
matching in `explore-all` reached 243 complete sets, up from 236, at the
cost of more text.

Hybrid `find` lost one hit, which `explore-hybrid` recovered, and
gained three complete sets without losing any. The two hybrid commands
each rejected three queries. `explore-hybrid` returned 190 earlier
fragments, up from 96. Only six of the 190 had a labeled message ID.
Use exploration when a promising hit needs more context.

A message ID can match even when the relevant words are elsewhere in
the message. We [opened](../docs/library.md#read-the-source) every
`earlier_user` citation returned by the four revised commands on both
datasets. We checked each byte range against the source, then called
`read --context` and followed every `next` cursor. All **6,776 citations**
matched the source and yielded the full user message across 6,780 pages.
That includes 20 citations to only part of a message. The same message
can appear in more than one result.

## Reproduce

Obtain the linked datasets separately. Use the same `msbench.jsonl` and
`scenes/` directory, `longmemeval_s_cleaned.json` and `locomo10.json`.
Each driver checks its inputs against the pinned release. Start a trusted
local encoder on port 9932, [build the CLI](../docs/build.md#build-the-cli)
and run from the checkout with Bun:

```sh
set -eu
umask 077
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch"
h="$(nix-build --no-out-link)/bin/harkback"
capture="$(nix-build --no-out-link --arg capture true)/bin/capture"
ms=/path/to/MSBench
long=/path/to/longmemeval_s_cleaned.json
bun bench/msbench.ts "$ms"
bun bench/msbench.ts "$ms" rank "$capture" 9932
bun bench/msbench.ts "$ms" suggest "$h" 9932 1:8
bun bench/msbench.ts "$ms" suggest "$h" 9932 1:100
for unit in session turn; do
  bun bench/longmemeval.ts "$capture" 9932 "$long" "$unit"
done
for weights in 1:1 1:8 1:100; do
  bun bench/languages.ts "$h" 9932 "$weights"
  bun bench/selector.ts "$h" 9932 "$weights" > "$scratch/selector"
  bun bench/compare.ts "$scratch/selector"
done
bun bench/earlier.ts "$h" locomo /path/to/locomo10.json --encoder 9932
bun bench/earlier.ts "$h" longmemeval "$long" --encoder 9932
```

These examples use the [EmbeddingGemma 2 port preset](../docs/search.md#embedding-profiles).
Every driver that takes an encoder also accepts `@profile.json` in place
of `9932`. Changing the encoder can change every result.

To check whether a release changes automatic recall, run the
[previous engine](https://github.com/angristan/harkback/commit/1faed8ef368c02f0c5ee861d492a895063221eb1)
and the [current one](https://github.com/angristan/harkback/commit/fcc145397c55531a6eb9c152b5fe1ec96735394c)
against the same index with the current plugin. `changedCandidates`
counts changes to the serialized candidate response, including scores,
metadata and field order. `changedSelections` compares the ordered
source IDs, excerpts and optional quotes. `sourceHit` credits any
selection containing the target conversation, even if the answer
is missing. Repeating this loop with the [Qwen3 profile](multilingual.md#encoders)
completes the 2,528 comparisons.

```sh
old=/path/to/previous/harkback
encoder=9932
for w in 1:1 1:8; do
  for n in 1 8; do
    bun bench/automatic.ts "$h" "$encoder" --baseline "$old" \
      --weights "$w" --collections "$n"
  done
done
```

For the [controlled session comparisons](#same-text-and-encoder), use a
server that accepts whole documents including the prefix. `--controlled`
asks for 100 candidates instead of 50. `--whole-bytes` adds the separate
whole-session vector ranking and caps every method. `--manual` runs
the daemon at both weights. To change only the question language, add
`--questions FILE` from the [aligned translations](multilingual.md#datasets).
Add `--original` to repeat exactly that subset in English.

```sh
bun bench/longmemeval.ts --controlled --whole-bytes 32000 --manual "$h" \
  "$capture" 9932 "$long" session
```

For [session feedback](#can-one-session-help-find-another), add
`--feedback` to that command and run once with `--fold dev` and once
with `--fold test`. `supportedVs`, `relatedVs` and `expandedVs` report
paired gains and losses. For example, `supportedVs["whole_coverage/all@5"]`
isolates the feedback step. `manualBalanced` is the manual `1:1` run.
`bench/earlier.ts` accepts the same folds for full conversations with
user labels. Omit `--fold` for the separate `--all-roles` check.

For the session-order check, keep `--feedback` and use a local copy of
the driver. After `longMemEval` verifies the file, pair each session
with its ID and parsed `haystack_dates` timestamp. Sort each history
oldest first, keeping file order for ties. Skip sessions without
nonblank user text, then keep the first occurrence of each ID. Pass
the aligned sessions and IDs to `evaluate`. Keep the dates out of the
indexed text. Check that all 794 labels remain. Compare each method's
any@5 and all@5 from `recalls` by question ID across the two runs.
For `supported`, also compare `ndcg(order, labels, 5)` by question ID.

For the [earlier-message comparison](#does-an-earlier-user-message-help),
use the `1faed8e` binary as the first argument of `earlier.ts` and add
`--baseline /path/to/eb9dc3e --verify-reads`. Both binaries must read the same
index. Omit `--encoder 9932` for keyword search alone. See
[multilingual replays](multilingual.md#reproduce) for the current commands.

Keep the output of `selector.ts` private. It contains questions and
passages. The scoring commands print aggregates only.
The suggestion drivers retry a timeout once on the same reader and
report each retry on stderr. A second failure stops the replay.

For the published rankings, use the unmodified ICM and MemPalace files
linked above. `--published` just rescores those files. Passing them
to the session run also measures paired gains and losses. If GitHub
changes the bytes during download, get the original blobs:

```sh
icm="$scratch/icm.json"
raw="$scratch/raw.jsonl"
gh api repos/rtk-ai/icm/git/blobs/1f4fe85e936877e433052f0286a27e8e64f0fec8 \
  --jq .content | base64 -d > "$icm"
gh api repos/MemPalace/mempalace/git/blobs/805c2542693d6e2dd0d10b3b9e497b2026781ce1 \
  --jq .content | base64 -d > "$raw"
bun bench/longmemeval.ts --published "$long" "$icm" "$raw"
bun bench/longmemeval.ts --published --fold test-unseen "$long" "$icm" "$raw"
bun bench/longmemeval.ts --controlled --manual "$h" \
  "$capture" 9932 "$long" session "$icm" "$raw"
```

### Blind reformulations

Use the [same reader setup](agent-recall.md#reproduce-the-results) for
both versions. This driver uses `1:8`. Run it in the private scratch
environment above and keep the requests and replies there:

```sh
bun bench/reformulate.ts "$h" 9932 > "$scratch/requests.json"
# Collect one decision per request, keyed by id, in decisions.json.
bun bench/reformulate.ts "$h" 9932 "$scratch/decisions.json"
```

Send each request's `system` and `prompt` to a fresh reader. We used
GPT-6.3 Astra Fast. Require `action` (`done`, `explore`, `retry` or
`stop`), `match` (one-based result or zero), `short` and `rewrite`
(strings). A `retry` uses `rewrite` in the `chosen` column. A `stop`
keeps the initial page for the visibility check. Identical requests can
reuse a decision. A change to the excerpts requires a new decision.
