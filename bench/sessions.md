# Does the strongest turn help retrieve a session?

On LongMemEval-S, combining a whole session with its best-matching user
turn retrieved every required session in the first five on **399 of 419
English questions (95.23%)**. Using just the whole session with the
same term coverage and feedback reached 396. The largest gain came
from Korean questions about the same English histories: **362 → 387**.

This is a [benchmark](longmemeval.ts) over a complete candidate list.
The [manual search commands](../docs/search.md#how-results-are-ordered)
index passages. Neither the CLI nor automatic recall runs this experiment.

[English rankings](results/longmemeval-s.json) · [Check the counts](#check-the-counts-without-an-encoder) · [Run the comparison](#run-the-comparison)

## What changed?

We kept the [same questions, user text, labels and encoder](retrieval.md#same-text-and-encoder).
One space separates user turns. We clipped that string to 32,000 UTF-8
bytes **once** per session, then restored the turn boundaries in the
retained prefix. Four distractors were clipped. The driver checks that
joining the turns reconstructs the exact text. The ranker receives only
the question and the text in file order.

The [scorer](score.blood) uses one query vector. It scales each set of
query cosines independently to 0–1 within the history. A constant set
maps to zero. All four methods add the same [query term coverage](retrieval.md#can-one-session-help-find-another).

| Method | Cosine score before adding coverage | Feedback |
| --- | --- | --- |
| `supported` | Whole session | Yes |
| `chunk_mix` | Mean of whole session and best passage of the joined text | Yes |
| `joint_coverage` | Mean of whole session and best passage of an individual turn | No |
| `joint_supported` | Same as `joint_coverage` | Yes |

Feedback adds the unscaled cosine between each whole session and the
leader in that method's starting order. Ties use the string form of the
session position. A long turn can span several 1,536-byte passages.
Only its strongest passage contributes to the session score.

**Cost.** The English ranking benchmark used 419 query inputs, 19,875
nonblank whole sessions and 27,568 passages of joined text. `chunk_mix`
reuses those vectors. Individual turns added 104,782 passage inputs, or
**80,809 additional distinct strings** after reuse across representations.
These counts exclude the separate manual commands. Translated questions
can reuse the document vectors.

## How often did it help?

Each method scores one point per question with **all** labeled sessions
in the first five. The last column compares `joint_supported` with `supported` on
the same questions. We chose `joint_supported` as the primary method
before ranking individual turns. We also evaluated alternatives on both
splits. Earlier experiments had already used these public questions,
including the [grouped evaluation split](retrieval.md#can-one-session-help-find-another).

| Questions | Count | `supported` | `chunk_mix` | `joint_coverage` | `joint_supported` | Gained / lost |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| English, development | 214 | 203 | 203 | 201 | 205 | 2 / 0 |
| English, evaluation | 205 | 193 | 194 | 189 | 194 | 2 / 1 |
| Chinese, development | 214 | 195 | 195 | 194 | 200 | 6 / 1 |
| Chinese, evaluation | 205 | 190 | 190 | 186 | 193 | 3 / 0 |
| Korean, development | 214 | 179 | 187 | 192 | 196 | 17 / 0 |
| Korean, evaluation | 205 | 183 | 182 | 181 | 191 | 9 / 1 |

All four methods scored 16/18 on the Hebrew subset. In English,
`chunk_mix` tied `joint_supported` at 194 on the evaluation split,
each recovering one set the other missed. Against manual `1:1`,
`joint_supported` gained ten sets and lost none. The manual command
rejected one of the 205 questions, counted as a miss. Across both
English splits, manual `1:1` scored 377/419. `joint_supported` gained
22 sets and lost none.

The English evaluation gain over `supported` was **0.49 percentage
points** (95% interval −0.99 to +2.40). Korean gained **3.90 points**
(+0.99 to +7.14). We resampled the 198 groups of questions sharing
labeled text, keeping each group together, and divided the net change
by the number of questions in each draw. These are percentile intervals
from 10,000 draws with replacement (Python `Random(0)`, groups sorted
by smallest question ID). Two-sided exact sign tests on groups with
nonzero changes gave *p* = 1.0 and 0.0215 respectively. These exploratory
comparisons share histories and have no correction for multiple tests.

### How much text do the splits share?

The [split](longmemeval.ts) keeps questions that share labeled user
messages together. An unlabeled message in a development history can
still be a target in evaluation. This happened on **58 of 205** English
questions, covering 65 of 417 labeled user messages.

As a sensitivity check, `--fold test-unseen` drops an evaluation group
if any of its labeled user messages matches a user message anywhere in
development, byte for byte. It keeps **147 questions in 144 groups**.
On those questions `joint_supported` scored **142/147** and `supported`
**141/147**, with the same two gains and one loss as on the full split.
`chunk_mix` also scored 142. On this subset the [published rankings](#published-comparisons)
scored 137 for ICM v2 and 135 for MemPalace. At ten, ICM v2 and
`joint_supported` tied at 144. Hotmemory's aggregate scores don't
identify which questions it missed.

Every evaluation history shares at least one session with development,
matching the sequence of roles and message texts exactly. The check
covers exact user text only. It allows paraphrases, shared distractors
and matches in assistant replies.

### Published comparisons

The first two rows use the [published top ten](retrieval.md#comparisons-on-the-same-questions)
rescored on the same 419 English questions. Hotmemory provides
[aggregate rates](https://github.com/hotdata-dev/hotmemory/blob/1bca56cd605f43f6a2849a6a9189eb66bf79e3f2/docs/benchmarks.md#L3-L69).
We converted its rounded recall rates to counts.

| Session ranking | Any@1 | Any@5 | All@5 | nDCG@5 | All@10 |
| --- | ---: | ---: | ---: | ---: | ---: |
| MemPalace raw | 331 | 402 | 358 | 0.8615 | 393 |
| ICM v2 | 364 | 407 | 377 | 0.9153 | 403 |
| Hotmemory vector | 368 | 412 | 397 | 0.9375 | 416 |
| `supported` | 376 | 415 | 396 | 0.9467 | 410 |
| `joint_supported` | 381 | 415 | 399 | 0.9549 | 412 |

At five, `joint_supported` gained 23 complete sets and lost one against
ICM, and gained 47 and lost six against MemPalace. The published
[mnem top five](https://github.com/Uranid/mnem/blob/2a8a36985dbcf107378a76daeeef7154691220e7/benchmarks/results/v0.1.0/jsonl/longmemeval-500q.jsonl)
matched MemPalace raw in order on all 500 questions. We counted that
ranking once.

Against Hotmemory, the two-question lead at five reverses at ten.
Hotmemory used `text-embedding-3-small` with an 8,191-token limit.
Its [per-question rankings](https://github.com/hotdata-dev/hotmemory/blob/1bca56cd605f43f6a2849a6a9189eb66bf79e3f2/bench/README.md#L47-L50)
are unavailable, but its [category scores](https://github.com/hotdata-dev/hotmemory/blob/1bca56cd605f43f6a2849a6a9189eb66bf79e3f2/docs/benchmarks.md#L60-L69)
show where the difference came from.

| English questions | Count | Hotmemory vector all@5 | `joint_supported` all@5 | Difference |
| --- | ---: | ---: | ---: | ---: |
| Single session, user | 64 | 62 | 64 | +2 |
| Single session, assistant | 5 | 5 | 5 | 0 |
| Single session, preference | 30 | 30 | 29 | −1 |
| Multi-session | 121 | 114 | 113 | −1 |
| Knowledge update | 72 | 72 | 71 | −1 |
| Temporal reasoning | 127 | 114 | 117 | +3 |

Even with the greatest possible overlap within each category,
`joint_supported` must have gained at least five sets and lost at
least three. Every other possible count of disagreements adds equal
numbers of gains and losses. Treating questions as independent, the
smallest possible two-sided exact McNemar *p* is
`2 × (1 + 8 + 28 + 56) / 256 ≈ 0.727`. The actual overlap is unknown
and some questions share labeled text. These results don't establish
a state-of-the-art lead or measure answer quality.

Our main comparison used [EmbeddingGemma 2](multilingual.md#encoders)
at 512 indexed dimensions and `i8` storage. As a sensitivity check,
English all@5 was 399 with 512 dimensions and `f64`, 401 with 768
and `i8`, and 400 with 768 and `f64`. Both 768-dimensional runs scored
392 in Chinese, down one. Sorting by date and deduplicating sessions
at the original settings preserved every question's any@1, any@5, all@5,
nDCG@5 and all@10 for `joint_supported` in all four languages.

## Which messages would a reader see?

We held the five `joint_supported` sessions fixed and selected up to
two passages from distinct turns per session. A question counted only
when every labeled user message was visible in full. Two of the 417
English evaluation labels spanned multiple passages, so this rule could
never show those messages in full.

**Matched** ranks passages by query cosine scaled across all turn
passages in the history, plus the same term coverage using session
frequencies. **Opening** takes the first feasible combination in text
order, matching the count in each session without exceeding the matched
text bytes there. **Random** is the expected count under a uniform
choice among those feasible combinations, independently per session.
**Cosine** uses query cosine alone, with the same count and no byte
constraint.

| Evaluation questions, out of 205 | Matched | Opening | Random | Cosine | Mean matched text bytes per question |
| --- | ---: | ---: | ---: | ---: | ---: |
| English | 157 | 111 | 35.29 | 149 | 2,762 |
| Chinese | 150 | 107 | 33.30 | 147 | 2,415 |
| Korean | 135 | 104 | 33.25 | 136 | 2,318 |

English gained 57 complete sets and lost 11 against opening. With one
passage per session, it reached 107 vs 66. The byte ceiling allowed
different amounts of text: in English, opening used 2,257 bytes per
question on average and random used 2,223 in expectation.

We then let a reader take any number of messages from the start of
each selected session, using **at least as many text bytes** as the
matched passages there. We counted message text only and rounded up
to a complete UTF-8 character. That exposed all labels on **108** English,
**104** Chinese and **105** Korean evaluation questions. Finishing the
last message in each prefix brought the counts to 143, 141 and 139,
respectively, using 4,566, 3,632 and 3,360 bytes on average. In Korean,
the longer read beat the matched selection.

These are offline selections from the clipped histories.
[Actual exploration and follow-up reads](multilingual.md#how-much-does-one-more-read-help)
return different text and include citations.

### Does it transfer to dialogue?

We repeated the scoring offline on [LoCoMo](multilingual.md#locomo),
keeping both speakers' text and labels and omitting speaker prefixes.
The same 1,297 questions recur in every row. Each pair shows complete
source sets at five, `supported` → `joint_supported`. Pooling puts all
234 sessions into one candidate list.

| Question → history | Eight histories searched separately | Pooled |
| --- | ---: | ---: |
| English → English | 989 → 1,003 | 980 → 987 |
| Chinese → English | 743 → 805 | 698 → 761 |
| English → Chinese | 761 → 825 | 643 → 691 |
| Chinese → Chinese | 734 → 757 | 697 → 731 |

On separate English histories, `joint_supported` gained 44 complete
sets and lost 30, with net changes of −3, +2, +2, +1, +3, +6, +2 and +1.
`chunk_mix` reached 1,016 and `joint_coverage` 1,015. The extra turn
vectors and feedback didn't always pay off. For the manual commands,
see the [comparison with published LoCoMo rankings](rankings.md).

With English questions and histories, selecting two matching passages
per session exposed all labeled messages on **589** questions. Reading from
the start with the same byte allowance reached **145**, or **204** when
finishing the last message. The matched selection recovered more complete
sets in each of the eight histories.

In a separate experiment, we averaged `supported` on up to 32,000 bytes
with a second score on the full dialogue. The second score used the
[index's passage boundaries](https://github.com/angristan/tallyho/blob/24b1dac0b150db1a98844a642a8bd817570979b2/tallyho/passage_split.blood#L124-L158)
and no session cap. Each message from speaker A started a new passage.
We added term coverage to the best passage cosine, then used the
normalized mean of each session's passage vectors for feedback. We
calculated coverage separately for the two inputs. Keeping the full
dialogue fixed and giving `supported` speaker A, B or both yielded
991, 989 or 1,009 complete sets on separate English histories.

On LongMemEval, averaging the user-only and full-dialogue scores reached
400/419 on user labels. The 58 sessions without user text ranked below
the top ten. That method sees replies, so we excluded it from the
user-only comparison.

## Check the counts without an encoder

Run from the checkout with Bun. Set `long` to the
[cleaned LongMemEval-S file](retrieval.md#which-documents-did-search-find).
Each [ranking row](results/longmemeval-s.json) starts with the zero-based
question position in that file. The arrays that follow give the first
ten zero-based session positions in `methods` order. They preserve the
original numbering, including gaps for skipped questions and sessions.

```sh
bun -e '
  import assert from "node:assert/strict"
  import { examples, longMemEval, retrievalFold, retrievalGroups } from "./bench/longmemeval"
  const data = await longMemEval(Bun.argv[1])
  const split = name => retrievalFold(data, data, name)
  const dev = split("dev"), test = split("test"), subset = new Set(split("test-unseen"))
  const groups = retrievalGroups([...subset]).questions
  const key = session => JSON.stringify(session.map(t => [t.role, t.content]))
  const sessions = new Set(dev.flatMap(q => q.haystack_sessions.map(key)))
  const users = q => q.haystack_sessions.flat().filter(t => t.role === "user")
  const texts = new Set(dev.flatMap(q => users(q).map(t => t.content)))
  const labels = q => users(q).filter(t => t.has_answer)
  const reused = t => texts.has(t.content)
  console.log({
    sharedSessions: test.filter(q => q.haystack_sessions.some(s => sessions.has(key(s)))).length,
    direct: test.filter(q => labels(q).some(reused)).length,
    reused: test.flatMap(labels).filter(reused).length, targets: test.flatMap(labels).length,
    excluded: test.length - subset.size, groups: new Set(groups.values()).size,
  })
  const { methods, rows } = await Bun.file("bench/results/longmemeval-s.json").json()
  const hits = methods.map(() => 0)
  const unseen = methods.map(() => 0)
  let used = 0
  for (const [i, question] of data.entries()) {
    if (question.question_id.includes("_abs")) continue
    const { labels, documents } = examples(question, "session")
    if (!labels.length) continue
    const [position, ...orders] = rows[used++]
    assert.equal(position, i)
    assert.equal(orders.length, methods.length)
    for (const [j, order] of orders.entries()) {
      assert.equal(order.length, 10)
      assert.equal(new Set(order).size, 10)
      assert(order.every(id => Number.isInteger(id) && documents[id]?.trim()))
      if (labels.every(id => order.slice(0, 5).includes(id))) {
        hits[j]++
        if (subset.has(question)) unseen[j]++
      }
    }
  }
  assert.equal(used, rows.length)
  console.log({ questions: used, subset: subset.size })
  console.table(methods.map((method, j) => ({ method, all: hits[j], unseen: unseen[j] })))
' "$long"
```

## Run the comparison

Use the [build and encoder setup](retrieval.md#reproduce). Replace `9932`
with your local port or `@profile.json`. To change the question language,
add `--questions FILE` from the [aligned translations](multilingual.md#datasets).
Omit `--fold` to run both splits together.

```sh
for fold in dev test; do
  bun bench/longmemeval.ts --controlled --whole-bytes 32000 --feedback \
    --turns --manual "$h" --fold "$fold" "$capture" 9932 "$long" session
done
```

Read `counts["joint_supported/all@5"]` and `jointVs["supported/all@5"]`.
`manualBalanced` is the manual `1:1` run. The driver reports aggregate
and paired session scores. The passage selection and dialogue checks
above were separate simulations.
