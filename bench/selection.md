# How often does a suggestion help?

On LoCoMo, **calibration cut suggestions on unrelated questions from
17 to 10** out of 1,307. It kept the same 273 hits on 1,297 questions
with known evidence. Changing how we weight words had mixed results.
Both options remain off by default.

## Evidence retrieval

We used [LoCoMo-10](https://github.com/snap-research/locomo/blob/3eb6f2c585f5e1699204e3c3bdf7adc5c28cb376/data/locomo10.json)
([CC BY-NC 4.0](https://github.com/snap-research/locomo/blob/3eb6f2c585f5e1699204e3c3bdf7adc5c28cb376/LICENSE.txt)).
Each of eight conversations had its own index, with one note per utterance
containing the speaker and text. We omitted dates, captions and generated
memories. We used the EmbeddingGemma 2 port preset with 512 indexed
dimensions, `i8` storage and `1:8` keyword-to-vector weights.

- **Positive:** 1,297 questions from conversations 2–9 (zero-based),
  excluding category 5 and ten questions with missing or incomplete
  evidence IDs. A hit means at least one annotated utterance was returned.
  Complete means all were returned. Other utterances might also be useful.
- **Negative:** 1,307 questions from the next conversation, wrapping from
  9 to 2. We counted any suggestion. These controls can be easier than
  an unrelated prompt about the same people or a vague follow-up.
- **Calibration:** for each index, 233 questions from conversations 0–1
  supplied the distribution of maximum cosine scores. We used `risk: 0.05`.
  No test questions supplied calibration scores.

| Method | Hit | Complete | Unlabeled references on positives | Negatives with a result |
| --- | ---: | ---: | ---: | ---: |
| BM25, first two | 492 | 399 | 2,093 | 1,307 |
| Hybrid, first two | 625 | 485 | 1,943 | 1,307 |
| BM25, first five | 653 | 535 | 5,793 | 1,307 |
| Hybrid, first five | 833 | 660 | 5,565 | 1,307 |
| Default hybrid references | 273 | 224 | 227 | 17 |
| Calibration | 273 | 224 | 227 | 10 |
| Continuous weighting | 275 | 226 | 197 | 16 |
| Both | 275 | 226 | 197 | 9 |

The first four rows take candidates directly from the suggestion endpoints.
Automatic recall can abstain and sends at most two references. On the
1,297 positives, the default suggested something 487 times. On 214 of
those questions, neither the first nor an optional second reference
pointed to a labeled utterance.

Calibration kept exactly the same set of positive hits as the default.
Continuous weighting gained 30 questions and lost 28, with or without
calibration. The combined policy suggested a reference on 464 positives.
On the separate 150-prompt development replay, continuous weighting found
86/120 correct sources versus 87/120 by default. Both got 16/16 identifiers,
9/20 translations and 8/30 negative prompts with suggestions.

### Could the reader already see the evidence?

On 269 questions the first suggested passage carried a label. We placed
that passage in a preceding assistant message. `context: "deduplicate"`
suppressed all 269 repeats. When we showed the first unlabeled candidate
instead, the plugin retained all 269 winners. Showing just a shorter quote
suppressed the quote and retained the reference in 248/248 cases.

We also tested a rule that keeps suggestions only when one of the proposed
passages beats the visible message on [weighted word overlap](retrieval.md#when-does-recent-context-suffice).
It let one repeat through and kept only 220 of the 269 winners when the
other passage was visible. The plugin uses the literal check. On
[MSBench](retrieval.md#does-the-plugin-suggest-a-reference), recent context
often answered the question without repeating a passage.

### How much weight should cosine get?

Increasing the vector weight from `1:8` to `1:100` helped on the
[translated questions](retrieval.md#how-often-did-a-translated-question-find-the-source)
and raised development hits from 87 to 99. On LoCoMo it cost hits and
triggered more suggestions on negatives. At `1:100` the first five
candidates follow cosine order, but the plugin still checks keyword
evidence. Each setting used its own calibration scores.

| Method | Hit at `1:8` → `1:100` | Complete | Unlabeled references | Negative triggers |
| --- | ---: | ---: | ---: | ---: |
| Hybrid, first two | 625 → 598 | 485 → 464 | 1,943 → 1,971 | 1,307 → 1,307 |
| Hybrid, first five | 833 → 801 | 660 → 639 | 5,565 → 5,599 | 1,307 → 1,307 |
| Default selection | 273 → 264 | 224 → 216 | 227 → 208 | 17 → 20 |
| Continuous weighting and calibration | 275 → 267 | 226 → 219 | 197 → 183 | 9 → 10 |

We also replayed the default selector with the top two cosine matches
appended to the five `1:8` candidates if absent, using their ranks and
passages from the `1:100` capture. Development hits rose from 87 to 99.
On LoCoMo, hits rose from 273 to 275 and negative triggers from 17 to 20.
Keeping just the top two cosine matches and the first three other fused
results gave 274 hits and the same 20 negative triggers. We left the
shortlist unchanged.

### Repeated questions

One conversation contains 11 questions twice, with the same evidence and
answers. The main table counts the released rows. Keeping just the first
instance per conversation leaves 1,286 positives and 1,296 swapped
negatives. The default found 269 positives and both options found 271.
The paired gains and losses stayed at 30 and 28. Negative triggers stayed
at 17 and 9. With `1:100` the default and combined counts were 260 and 263
hits and 19 and 10 negative triggers. All 64 questions in the answer
probe below were distinct.

## What changes as the archive grows?

We held the **1,286 distinct positives and 1,296 swapped negatives**
fixed. Starting from each of the eight test conversations, we added
earlier conversations in reverse order, wrapping around. We kept each
negative control's conversation out of the index. The first two dataset
conversations supplied the same 233 calibration questions. Eight of
17,784 offline lookups timed out and succeeded on a single retry.

| Chats | Notes per index | Raw | Default | Fixed | Adjusted | Fresh | Continuous | Both |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 509–689 | 617 | 269 / 17 | 269 / 10 | 269 / 10 | 269 / 10 | 271 / 16 | 271 / 9 |
| 2 | 1,077–1,370 | 613 | 299 / 20 | 299 / 15 | 299 / 14 | 299 / 12 | 287 / 17 | 287 / 9 |
| 4 | 2,369–2,725 | 607 | 313 / 31 | 313 / 29 | 309 / 26 | 313 / 25 | 291 / 23 | 291 / 17 |
| 7 | 4,405–4,585 | 592 | 316 / 33 | 316 / 30 | 286 / 27 | 316 / 27 | 301 / 30 | 301 / 24 |

Raw counts questions with a hit in the first two hybrid candidates. Each
policy column shows **hits / negative triggers** after selection.
**Fixed** reuses the initial cosine threshold. **Adjusted** applies the
[plugin's growth estimate](../docs/recall.md#optional-selection-rules)
to that calibration. **Fresh** measures the same calibration prompts
again at each size. **Both** combines fresh calibration with continuous
weighting.

As the archives grew, raw hits fell from 617 to 592. The default
selector found more positives (269 to 316) and sent more unlabeled
references on positives (224 to 274). Selection uses collection-wide
word frequencies and can choose beyond the first two candidates.

At seven conversations, **fresh calibration kept 30 more hits than the
growth estimate** (316 vs. 286) at the same 27 negative triggers.
Fresh calibration returned all labeled evidence on 260 questions and
274 unlabeled references on positives. The growth estimate returned
238 complete sets and 244 unlabeled references. Combining fresh
calibration with continuous weighting gave 250 complete sets and
243 unlabeled references.

The cosine check is only one part of selection. The following counts are
negative questions whose highest returned cosine passed that check, out
of 1,296. Profile thresholds and the other selection rules still apply.
Exact lexical evidence can also qualify independently.

| Chats | Fixed | Adjusted | Fresh |
| --- | ---: | ---: | ---: |
| 1 | 85 (6.6%) | 85 (6.6%) | 85 (6.6%) |
| 2 | 249 (19.2%) | 204 (15.7%) | 163 (12.6%) |
| 4 | 406 (31.3%) | 312 (24.1%) | 252 (19.4%) |
| 7 | 474 (36.6%) | 293 (22.6%) | 258 (19.9%) |

Even with fresh calibration, 258/1,296 negatives (19.9%) cleared the
cosine check at seven conversations. These swapped questions and the
calibration questions come from different conversations. The configured
risk is no guarantee for a new question mix.

With 233 scores and `risk: 0.05`, the smallest tail probability the
plugin can measure is `1/234`. By seven conversations the indexes were
6.40–8.89 times their initial sizes. The growth estimate could then
accept only scores strictly above the largest calibration score. With
19 samples, even the first extra document can make the cutoff impossible
to meet. Measure again after growth. This rule assumes independent draws;
related passages and repeated topics can violate that assumption.

## What the reader saw

Across all 2,604 prompts, the default selector returned 518 references
on 504 prompts. It sends IDs alone by default. With
[`snippets: "per-reference"`](../docs/recall.md#optional-selection-rules),
281 references carried a quote. Of those, 163 pointed to labeled
utterances. Neither snippet setting changed the IDs or their order.

With continuous weighting, calibration and `snippets: true`, 282 references
carried a quote. Of these, 174 came from labeled utterances and 51 of
those contained the literal answer. One quote came from a negative
control. Allowing a quote per reference raised the total to 293 of 482.

We ran three small probes with a stateless GPT-6.3 Astra Fast reader. Each
batch contained at most one question per conversation. We withheld labels,
method names and other versions of the same question.

**Opening a reference.** We sampled eight quoted references per conversation
by sorting the SHA-256 hashes of the questions. We asked whether to open
each reference, describing reads as cheap and irrelevant content as
distracting. With IDs alone, the reader opened all 64. Adding a snippet
kept all 33 labeled reads and reduced unlabeled reads from 31 to 29.
This sample gives little evidence of a change in reading behavior.

**Opening two references.** The default selection rules returned two
references on just 14 questions. With `snippets: "per-reference"`, 11
pairs fit one quote, one fit both and two fit neither. Two of the 13
quotes came from labeled utterances. With continuous weighting and
calibration, nine pairs fit 11 quotes, five from labeled utterances.

We repeated the opening probe on all 13 distinct default pairs. The
reader chose each reference independently. It opened all seven labeled
references in both runs and 19 versus 18 unlabeled ones. Two questions
had identical inputs with and without quotes, so the 26 decisions per
arm used 24 distinct requests. This sample is too small to recommend a
change to the default.

LoCoMo note IDs are short. With two mixed-speaker chats, an eight-byte
library name and 30-byte source and message IDs, the plugin used in this
probe could fit one quote of up to 42 bytes, including JSON escaping.
The [current plugin](../docs/recall.md#hybrid-references) reserves both
`context` IDs first. Those two references take 276 of the 300 bytes,
leaving too little space for an attributed quote.

**Answering.** We independently selected the first eight category 4
questions per conversation by the same hash order, requiring one labeled
utterance. The reader gave the shortest supported answer or abstained.
Identical inputs shared a prediction. A missing passage scored zero.
Exact match and token F1 use lowercase Unicode words with repeated tokens
preserved, and one reference answer per question.

| Input | Questions with text / 64 | Exact / 64 | Mean token F1 |
| --- | ---: | ---: | ---: |
| Default references, opened | 33 | 7 | 0.187 |
| Both options, opened | 32 | 7 | 0.196 |
| Both options, snippet alone | 15 | 4 | 0.075 |
| BM25, first two passages | 64 | 10 | 0.332 |
| Hybrid, first two passages | 64 | 11 | 0.422 |

Opening means supplying the selected passage directly. A live agent can
search again, read neighboring turns or answer from current context.
This custom experiment uses different evidence budgets and a subset of
questions. It cannot establish leaderboard performance.

## What can a reranker change?

On the combined policy, **a local reranker gained 10 hits offline and
none within 500 ms**. Only 66 positive questions reached it, with 156
eligible passages between them. No negative did. The selection rules
had already rejected the other candidates. Four of the 66 calls were
for duplicate rows. Reranking results count all rows.

For each question, we tried every ordered pair of eligible passages in
the first two positions. The plugin then selected references as usual.
Choosing the best order per question could raise the hit count from 275
to 288. The worst could lower it to 253. The best complete count was 234.
These bounds use the labels after selection. The model saw only the
question and eligible texts.

| Recall budget | Replies / 66 | First result changed | Hit / 1,297 | Complete / 1,297 |
| --- | ---: | ---: | ---: | ---: |
| No reranker | — | 0 | 275 | 226 |
| Offline, 15 s | 66 | 21 | 285 | 233 |
| 1,000 ms | 6 | 0 | 275 | 226 |
| 500 ms | 0 | 0 | 275 | 226 |

Offline, the model gained ten hits and lost zero. The median request took
1,008 ms and the 95th percentile took 2,001 ms. Timed runs reused cached
search results and sent requests in sequence. The plugin reserves 30 ms
for fallback and finishing the turn. At 500 ms it waited a median 470 ms
to keep the original ranking. A separate 1,000 ms run got four replies
and gained one hit. Real searches consume part of that same budget.

We tested this [Qwen3-Reranker-0.6B Q8_0 conversion](https://huggingface.co/ggml-org/Qwen3-Reranker-0.6B-Q8_0-GGUF/tree/a02f48bb4f057028298c21fa033da2b30d7742d5)
(SHA-256 `22c9979ce4fbcdc5acdc310c6641c32797eff1aa980b8f7a2db8a8ea23429a48`)
with [llama.cpp build 12359](https://github.com/ggml-org/llama.cpp/commit/b1b770d90d94cad9e9ea5b993bdbc383a522fb28)
in an isolated CPU-only container. Two synthetic pairs with the relevant
document in opposite positions passed before replay. We couldn't verify
the original weights and converter revisions or establish equivalence
to the source model.

Serving settings: `/v1/rerank`, four CPU threads, one slot, 2,048 context
tokens, 1,024 batch and microbatch, F16 KV, prompt caching off and
`--no-jinja --chat-template chatml`. Timings depend on the machine,
serving configuration and request spacing.

## Reproduce the comparison

Use Bun, the [release binary](../docs/build.md#build-the-cli) and a trusted
local encoder on port 9932. You can substitute an [encoder profile](../docs/search.md#embedding-profiles).
Obtain the pinned dataset separately. Captures, reader inputs and
predictions can contain original text. Keep them private.

```sh
set -eu
umask 077
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch"
h="$(nix-build --no-out-link)/bin/harkback"
bun bench/selector.ts "$h" 9932 > "$scratch/dev"
bun bench/compare.ts "$scratch/dev"
bun bench/selector.ts "$h" 9932 1:100 > "$scratch/dev-vector"
bun bench/shortlist.ts "$scratch/dev" "$scratch/dev-vector"
bun bench/locomo.ts "$h" 9932 /path/to/locomo10.json > "$scratch/test"
bun bench/compare.ts "$scratch/test"
bun bench/growth.ts "$h" 9932 /path/to/locomo10.json
bun bench/locomo.ts "$h" 9932 /path/to/locomo10.json 1:100 > "$scratch/vector"
bun bench/compare.ts "$scratch/vector"
bun bench/shortlist.ts "$scratch/test" "$scratch/vector"
bun bench/decisions.ts "$scratch/test" > "$scratch/references"
bun bench/decisions.ts --pairs "$scratch/test" > "$scratch/pairs"
bun bench/reader.ts "$scratch/test" > "$scratch/questions"
```

The last argument to `selector.ts` or `locomo.ts` can set
[hybrid weights](../docs/search.md#hybrid-search). Both default to
`1:8` for these replays. The growth run uses `1:8` throughout.
The capture drivers retry a timed-out suggestion lookup once and report
the retry on stderr. A second failure stops the run. These experiments
measure selection given successful lookups, independently of live latency.

To compare with a trusted local reranker, pass a file containing its
[settings](../docs/recall.md#optional-selection-rules) and the recall
budget in milliseconds (32–1,000, default 1,000). `offline` allows up to
15 seconds for the replay and still calls the local endpoint. Live plugin
settings keep their usual limits.

```sh
bun bench/compare.ts "$scratch/test" reranker.json offline
bun bench/compare.ts "$scratch/test" reranker.json 1000
bun bench/compare.ts "$scratch/test" reranker.json 500
```

Check `rerank.responses` against `rerank.calls` before interpreting the
results. A fallback retains the original ranking.

For the reader probes, pass the `question` and `reference` or `passages`
to the model. Keep `id` and `group` outside the model input. Sort each
group by ID and take one row per group per batch. Save each probe's
predictions as a JSON object keyed by ID. Use one boolean per single
reference, an array of two booleans in rank order for `--pairs` and an
answer string (`""` for abstention) for the answer probe.

```sh
bun bench/decisions.ts "$scratch/test" /path/to/decisions.json
bun bench/decisions.ts --pairs "$scratch/test" /path/to/pairs.json
bun bench/reader.ts "$scratch/test" /path/to/answers.json
```

The scorers check the ordered questions and labels against the pinned
LoCoMo split. Model predictions can vary between runs.
