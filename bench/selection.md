# How often does a suggestion help?

On this replay, **calibration reduced false suggestions from 17 to 10**
on 1,307 unrelated questions without losing a labeled hit. Changing how
we weight words had mixed results. We kept both options off by default.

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
Automatic recall can abstain and sends at most two references. Combining
the two options gained 30 positives and lost 28 compared with the default.
On the separate 150-prompt development replay, continuous weighting found
86/120 correct sources versus 87/120 by default. Both got 16/16 identifiers,
9/20 translations and 8/30 negative prompts with suggestions.

In synthetic context checks, repeating a winning passage suppressed all
269 corresponding suggestions. Providing a different passage retained
all 269 winners. Repeating just a shorter quote suppressed the quote and
retained the reference in 248/248 cases. These checks cover literal repeats.

## What the reader saw

With both options and snippets enabled, 282 references carried a quote.
174 came from labeled utterances, 51 of those contained the literal answer
and one quote came from a negative control.

We ran two small probes with a stateless GPT-6.3 Astra Fast reader. Each
batch contained at most one question per conversation. We withheld labels,
method names and other versions of the same question.

**Opening a reference.** We sampled eight quoted references per conversation
by sorting the SHA-256 hashes of the questions. We asked whether to open
each reference, describing reads as cheap and irrelevant content as
distracting. With IDs alone, the reader opened all 64. Adding a snippet
kept all 33 labeled reads and reduced unlabeled reads from 31 to 29.
This sample gives little evidence of a change in reading behavior.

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

**Reranking.** With both options, only 66 of 2,604 prompts reached the
reranker with multiple eligible passages. The reranker can reorder those
passages but cannot recover rejected candidates. We verified fallback on
all 66 calls and tested the HTTP transport separately. We did not measure
a cross-encoder model.

## Reproduce the comparison

Use Bun, the [release binary](../docs/build.md#build-the-cli) and a trusted
local encoder on port 9932. Obtain the pinned dataset separately. Captures,
reader inputs and predictions can contain original text. Keep them private.

```sh
set -eu
umask 077
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
export TMPDIR="$scratch"
bun bench/selector.ts "$h" 9932 > "$scratch/dev"
bun bench/compare.ts "$scratch/dev"
bun bench/locomo.ts "$h" 9932 /path/to/locomo10.json > "$scratch/test"
bun bench/compare.ts "$scratch/test"
bun bench/decisions.ts "$scratch/test" > "$scratch/references"
bun bench/reader.ts "$scratch/test" > "$scratch/questions"
```

`compare.ts` also accepts a second argument, a file containing the
[reranker settings](../docs/recall.md#optional-selection-rules). Check its
call and response counts before interpreting the result.

For the reader probes, use each input line's `question` and `reference`
or `passages`. Keep `id` and `group` outside the model input. Sort each
group by ID and take one row per group per batch. Save each probe's
predictions as a JSON object keyed by ID: booleans for opening decisions
and strings for answers, with `""` for abstentions. Pass the corresponding
file as a second argument to `decisions.ts` or `reader.ts` to print totals.
Model predictions can vary between runs.
