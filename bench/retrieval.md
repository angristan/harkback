# Finding evidence in conversation history

Harkback retrieved **all the required sessions for 378 of 419 questions**
in its first five hybrid results on LongMemEval-S. Finding the exact user
turns was harder: **306 of 419**. Both scores use `1:8` keyword-to-vector
weights. The CLI defaults to `1:1`.

A good search doesn't tell an agent when to run it. On MSBench, the
plugin suggested a reference for 103 of 450 questions that needed history.
See the [reader evaluation](selection.md#what-the-reader-saw) for what a
model could answer from the passages it received.

[Languages](#how-often-did-a-translated-question-find-the-source) ·
[Recent context](#when-does-recent-context-suffice) ·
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
a higher session all@5: **94.75%** (397/419) with `text-embedding-3-small`
and 90.45% with its blend. Its [user-only targets](https://github.com/hotdata-dev/hotmemory/blob/1bca56cd605f43f6a2849a6a9189eb66bf79e3f2/bench/data.py#L68-L131)
and [binary scoring](https://github.com/hotdata-dev/hotmemory/blob/1bca56cd605f43f6a2849a6a9189eb66bf79e3f2/bench/metrics.py#L38-L49)
match this metric. It orders sessions by date and deduplicates IDs.
We couldn't rescore its rankings because they aren't public. These
results don't establish a state-of-the-art score for Harkback.

### Ranking setup

We used Blood 0.0.26 (`--release --opt 3`) and the [pinned Tallyho library](../docs/build.md#build-the-cli).
For LongMemEval and MSBench we compared BM25, exact cosine and
[reciprocal rank fusion](../docs/search.md#hybrid-search) with the default
`1:1` and a vector-heavy `1:8` weighting. Within each method, the best
passage determines the document score. Fusion combines the two ranks for
the same document even when the winning passages differ. A document
over 1,536 UTF-8 bytes can span several passages. BM25 uses unique
literal query terms and omits unmatched documents.

The [EmbeddingGemma 2 port preset](../docs/search.md#embedding-profiles)
used 512 indexed dimensions, `i8` storage and the [same encoder](README.md#search-results-25-december-2026)
as the synthetic replay. All four methods searched the same text. The
vector and hybrid methods shared one query embedding. We didn't use a
reranker, generated summaries or an answer model.

## How often did a translated question find the source?

We indexed 20 [fictional chats](recall.json) from two [development sets](fusion.json)
as one OpenCode collection. The 68 passages are in English and French.
For each chat we asked a question in the [other language](translated.json)
and wrote [six more versions](languages.json). The same targets recur
in each group. These are synthetic paraphrases with no independent
translation review. Wording and the number of shared terms vary.

**Manual** counts how often `find` with hybrid search put the right chat
**first / in the top five**. **Suggested** counts how often the plugin
included it in automatic hybrid references. Each group has 20 questions.

| Question | Manual 1:1 | Manual 1:8 | Manual 1:100 | Suggested 1:1 | Suggested 1:8 | Suggested 1:100 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| English ↔ French | 0 / 6 | 6 / 13 | 20 / 20 | 1 | 9 | 13 |
| Spanish | 7 / 10 | 12 / 20 | 20 / 20 | 7 | 16 | 17 |
| Russian | 20 / 20 | 20 / 20 | 20 / 20 | 13 | 13 | 13 |
| Arabic | 19 / 20 | 19 / 20 | 19 / 20 | 8 | 8 | 8 |
| Hindi | 20 / 20 | 20 / 20 | 20 / 20 | 9 | 9 | 9 |
| Chinese | 19 / 20 | 19 / 20 | 19 / 20 | 12 | 12 | 12 |
| Japanese | 19 / 20 | 19 / 20 | 19 / 20 | 14 | 14 | 14 |
| Same language (control) | 18 / 20 | 20 / 20 | 19 / 20 | 16 | 18 | 18 |

With `1:8`, seven of the 20 English–French questions lost the best cosine
match before the plugin saw it. The chat ranked below the five candidates
returned by fusion. In all seven cases it was the right chat. A word shared
with the question can put an unrelated chat ahead.

With `1:100`, the largest keyword vote (`1/61`) is smaller than the gap
between consecutive vector votes through rank ten. When at least ten
matches have vectors, the first ten in this single collection follow
cosine order.

Finding the right chat often left the answer out of view. We checked
whether the first hit included the literal answer anywhere in the
returned text. When the source was correct but the answer was missing,
we repeated the query with `explore-all` in hybrid mode. The table
counts questions across the seven translated groups, excluding the
same-language control.

| Weights | Correct first / 140 | Answer in `find` | Extra from `explore-all` | Either |
| --- | ---: | ---: | ---: | ---: |
| `1:1` | 104 | 56 | 44 / 48 | 100 |
| `1:8` | 115 | 63 | 48 / 52 | 111 |
| `1:100` | 137 | 75 | 58 / 62 | 133 |

`earlier_user` alone added no markers here. The answers are in the
assistant's replies. Automatic recall included the right chat on 81/140
questions at `1:8`. The matching passage contained the marker in 53 of
those cases. None of the three settings suggested a wrong chat on these
140 positives. The plugin sends IDs by default, so the agent still needs
to [open the chat](../docs/library.md#read-the-source).

**Retrying in the archive's language.** For the 20 English–French
questions, we also wrote one version of each in the chat's own language
(`sourceLanguage` in the fixture). At `1:8`, the right chat ranked first
on **20 instead of six**. `find` showed the answer marker in 12 first
hits and `explore-all` exposed the remaining eight. The plugin suggested
the right source on 18 questions, up from nine. This control assumes
the agent knows the original language and can rephrase the question.
Harkback doesn't translate it automatically. See [one trial with a reader](agent-recall.md#what-happened-in-a-trial).

On the [150-prompt development replay](selection.md#evidence-retrieval),
which includes the 20 English–French questions, switching from `1:8` to
`1:100` raised automatic hits from 87 to 99 of 120. Both settings fired
on eight of 30 negatives and suggested the right source for all 16
identifiers. In manual hybrid search, two of those identifiers fell from
first to second. On [LongMemEval-S](#which-documents-did-search-find)
`1:8` retrieved more complete sets at five than cosine alone.

In each of the seven translated groups, we asked four questions about
familiar topics with missing answers and four about unrelated topics.
At `1:8` and `1:100`, automatic recall fired on 20/28 questions with
missing answers and 0/28 unrelated questions. At `1:1` those counts
were 16 and zero. These controls reuse the same eight intents. A
suggestion can be on topic even if the answer is absent.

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
`earlier_user` under the [previous rule](https://github.com/angristan/harkback/commit/eb9dc3e947527d23f980a9dc90f75a3439f0cb64)
or the [current rule](../docs/library.md#find-passages). The remaining
columns count attached fragments and their extra UTF-8 bytes after
`JSON.stringify`. Arrows run from previous to current. We used the
[daemon commands](../docs/daemon.md#serve-a-library-over-a-unix-socket)
with `1:8` for hybrid searches.

| Dataset | Daemon command | Ordinary | Previous | Current | Fragments | Extra bytes |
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
field to 376 with the previous rule and 380 with the current one.
Keyword search gained two hits and lost one. Exploration recovered it.

[Removing duplicate questions](selection.md#repeated-questions) left the
gains and losses unchanged for both `find` modes. On the 1,286 distinct
questions, current keyword search reached 715 hits and 571 complete sets.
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
`earlier_user` citation returned by the four current commands on both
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

For the manual comparison, add `--baseline /absolute/path/to/previous/harkback`
to `earlier.ts`, using the [previous release](https://github.com/angristan/harkback/commit/eb9dc3e947527d23f980a9dc90f75a3439f0cb64).
Both binaries must understand the same index. Omit `--encoder 9932`
for keyword search alone. Keep `selector.ts` output in the private
scratch directory. It contains questions and passages. The other
commands print aggregates only.

To check citations in all four modes against the source, run:

```sh
bun bench/earlier.ts "$h" locomo /path/to/locomo10.json --encoder 9932 --verify-reads
bun bench/earlier.ts "$h" longmemeval "$long" --encoder 9932 --verify-reads
```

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
bun bench/longmemeval.ts "$capture" 9932 "$long" session "$icm" "$raw"
```
