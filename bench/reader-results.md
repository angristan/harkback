# Do extra excerpts improve cited answers?

Showing more of the same search results gave the reader **one more
correct, fully supported answer** on 32 RUMBA questions: **14 → 15**.
The gain was **3.125 percentage points** (paired 95% interval **0 to
9.375**). That falls short of the [threshold we set before the test](answers.md#blinded-answer-pilot):
the lower bound had to exceed five points.

Keep exploration optional. [Read the first hit](#when-is-reading-the-top-hit-better)
when you trust it and need the beginning. Explore when several hits
look plausible. If a natural-language query fails to parse, a
[semantic retry](#how-stable-is-retrieval-across-languages) often
finds the missing sessions.

## What changed for the reader?

Before retrieval we drew one answerable, atemporal question per history,
16 in Russian and 16 in English. We checked that the [sampler](answer-sample.ts)
reproduced that draw from the completed runs. Each question used a
history in the same language. With the default `1:1` hybrid ranking
held fixed, exploration raised the mean visible message text from
4,085 to 12,854 UTF-8 bytes. Two rejected queries stayed in the sample
with no excerpts.

| Primary RUMBA sample | Search | Search + explore |
| --- | ---: | ---: |
| Answer given, with valid citation IDs | 21 | 23 |
| Meaning agreed with the reference | 15 | 16 |
| Cited lines supported the answer | 18 | 22 |
| Both checks passed | 14 | 15 |
| Normalized exact match | 6 | 5 |
| Mean token F1 | 0.386 | 0.437 |

We used fresh GPT-6.3 Astra Fast calls without tools. One call checked
the answer against the reference. A separate call checked it against
the cited lines. Both saw the question. We hid the method, though input
length could give it away. Using the same model for reading and grading
leaves room for shared errors.

The reader went from abstaining to passing on one English question.
No passes were lost (two-sided sign-flip *p* = 1). English went from
8 to 9 passes and Russian stayed at 6. With only one changed outcome,
resampling these histories cannot tell us how often extra text hurts.

**Finding the sessions left a gap.** The top five contained all
labeled sessions for 23 questions. After exploration, 14 of those
passed, five drew abstentions, three had support but disagreed with
the reference, and one matched the reference without clear support.
One of the other nine passed with an incomplete set of sessions.

The reader abstained on all eight unanswerable controls in both
conditions. On eight repeated inputs, six answers were identical.
All eight kept the same citations and pass/fail result.

## When did the extra text matter?

We also drew questions based on what search and exploration showed.
These samples test particular situations. They don't estimate how
often exploration helps. Each row counts correct, supported answers.

| Diagnostic sample | Questions | Search | + explore | Gains / losses | 95% interval, points |
| --- | ---: | ---: | ---: | ---: | ---: |
| RUMBA: reference newly visible | 12 | 8 | 11 | 3 / 0 | 0 to +50 |
| LoCoMo: all labeled messages newly visible | 8 | 1 | 6 | 5 / 0 | +25 to +87.5 |
| LoCoMo: already visible | 8 | 6 | 6 | 0 / 0 | 0 to 0 |

All three RUMBA gains came from the six English questions. The
[percentile bootstrap](messages.md#check-the-paired-outcomes) resamples
whole histories. With just eight LoCoMo histories, five gains and no
losses gave a two-sided sign-flip *p* of 0.0625. The 0–0 interval in
the last row reflects no observed changes. All eight answers there
matched the reference in both conditions; two lacked clear support.

**What did the winning answers cite?** Across the primary and diagnostic
samples, nine answers passed only after exploration. We removed the
newly visible text from their chosen citations. Four had no cited text
left. None of the other five passed the support check.

In a separate check, [the byte ranges](results/citations.json) show
that opening the first hit, together with search, would have exposed
every cited byte for the primary gain, two of three RUMBA diagnostic
gains and four of five LoCoMo gains. One answer cited text beyond the
first page and one cited a lower-ranked hit. We didn't run the reader
on the first-page alternative.

## When is reading the top hit better?

With the default `1:1` weights, we kept the search excerpts and tried
one more action. **Read** opens the [first page](../docs/library.md#read-the-source)
of the first hit. **Explore** shows more of the same ranked sources.
The [counts](results/answers.json) measure visible evidence. The two
datasets use different labels.

| Evidence required | Questions | All sources in five | Search | + read | + explore |
| --- | ---: | ---: | ---: | ---: | ---: |
| FriendsQA: any annotated span | 1,201 | 1,061 | 657 | 877 | 822 |
| Original questions | 602 | 542 | 342 | 459 | 424 |
| Paraphrases | 599 | 519 | 315 | 418 | 398 |
| LoCoMo: all labeled messages | 1,297 | 973 | 670 | 823 | 879 |

**FriendsQA.** When the correct scene ranked first, reading showed
the answer **678/707** times versus **582/707** for exploration.
Of the 249 cases where search missed the answer in that first scene,
220 had an answer in its first 16 utterances. When the scene ranked
lower, exploration recovered 41 answers that reading the first hit
couldn't reach. Overall, exploring gained 60 and lost 115 (−4.58 points,
95% interval −6.64 to −2.62). Seven of eight episodes favored reading.
Excluding questions with any speaker-name annotation still favored
reading, 799 to 779 out of 1,095.

**LoCoMo.** When the only labeled session ranked first, the actions
nearly tied: **638/683** for reading and **639/683** for exploration.
Exploration gained 37 more on lower-ranked sessions and a net 18
on questions needing several. Overall it gained 86 and lost 30
(+4.32 points, +1.90 to +7.06). Seven histories favored exploration;
one tied. We used these histories in [earlier work](rankings.md).

The extra responses averaged **2,017 vs 4,996 JSON bytes** per
FriendsQA question (read vs explore). Both left about 1,510 unique
message bytes visible, including search. On LoCoMo the extra responses
averaged **3,167 vs 10,026 bytes**. We held the number of actions
fixed and let the response size vary.

## How stable is retrieval across languages?

We used **1,388** aligned [RUMBA](answers.md#independent-checks) question
pairs across 85 histories. For each pair we searched both questions
against both versions of their own history, up to the question date.
Each cell counts questions with **every labeled session in the first
five**. The two hybrid columns give keyword and vector weights. We
added keyword-only and semantic-only searches on the same indexes.

| History | Question | Hybrid `1:1` | Hybrid `1:8` | Keyword | Semantic |
| --- | --- | ---: | ---: | ---: | ---: |
| Russian | Russian | 1,075 | 1,156 | 891 | 1,210 |
| Russian | English | 1,079 | 1,149 | 122 | 1,224 |
| English | English | 1,064 | 1,103 | 951 | 1,156 |
| English | Russian | 1,045 | 1,055 | 58 | 1,117 |
| **All four combinations** | | **857** | **967** | **47** | **1,026** |

Similar totals can hide different misses. On Russian histories at
`1:1`, switching the question to English gained 107 complete results
and lost 103. On English histories the switch to Russian gained 96
and lost 115.

The last row is a supplemental check: a question has to succeed in
all four rows above it. Moving from `1:1` to `1:8` gained 117 and
lost seven (+7.93 points, 95% interval +6.32 to +9.61). We kept
translations together and resampled whole histories.

**Rejections change the comparison.** Hybrid search rejected 70 Russian
and 73 English questions, affecting 82 aligned pairs. Semantic search
succeeded in all four combinations for 70 of those 82. Among the
1,306 pairs that hybrid accepted in both languages, semantic search
scored **956** against **967** for `1:8` (eight gains, 19 losses).
The [rankings](results/rumba.json) preserve every rejection.

For a rejected natural-language question, try
[`--semantic`](../docs/search.md#embedding-profiles) on a vector index.
On same-language histories this manual retry found every labeled session
for **65/70** Russian and **69/73** English rejections. Keyword search
recovered 33 and 28. We kept the original misses in all hybrid scores
and reader inputs.

In a [post hoc check](answers.md#check-the-published-numbers), we kept
each accepted hybrid ranking and used the semantic ranking only for the
286 rejections in 5,552 searches per weight. The number of pairs that
succeeded in all four combinations rose from 857 to 928 at `1:1` and
from 967 to **1,037** at `1:8`. Against semantic search alone (1,026),
`1:8` with retries gained 19 pairs and lost eight. We didn't test
reader answers after retries.

The ordering changes on other data. On LoCoMo, `1:1` found all
labeled sessions 973 times, keyword search 942, `1:8` 849 and semantic search
805. On FriendsQA, semantic search found 14 more correct scenes than
`1:1` (1,075 vs 1,061) but put 49 fewer first (658 vs 707). Reading
the first hit then exposed 798 answers versus 877.

## What can the RUMBA labels tell us?

The [public files](answers.md#independent-checks) identify sessions.
They don't mark the words needed to answer. As a secondary check, we
looked for the verbatim reference inside a single message from a labeled
session. Even with **every** labeled message, this succeeded on only
188 Russian and 211 English questions out of 1,388. Of those references,
54 and 45 respectively had at most three characters. A match can be
incidental, and an answer can be correct without one.

| History | Question | First | Any in five | Verbatim on search | + read | + explore |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Russian | Russian | 968 | 1,218 | 72 | 121 | 114 |
| Russian | English | 940 | 1,233 | 59 | 118 | 108 |
| English | English | 956 | 1,216 | 119 | 158 | 152 |
| English | Russian | 901 | 1,198 | 96 | 150 | 151 |

**First** counts a labeled session at rank one, **any** at least one
in the top five. The last three columns check the reference in the
history language. All use `1:1`.
Increasing the vector weight to `1:8` found 81 more complete session
sets for Russian questions on Russian histories, but exposed just two
more verbatim references after exploration. For English on English the
changes were +39 and zero. In the primary pilot, none of the 15
passing answers after exploration had a visible verbatim reference
in a labeled session.

## What this establishes

The [RUMBA paper](https://arxiv.org/html/2607.21447v1#S4.SS2)
scores generated answers with language-specific judges and ten retrieved
memories. Our five-source counts and small reader sample can't establish
a lead over those systems. The [LoCoMo comparison](rankings.md) measures
session retrieval on histories we already knew.

[MemCompile](https://arxiv.org/html/2610.23313v1#S4.SS5) also compares
different presentations of fixed sources. [BFR](https://arxiv.org/html/2610.09348v1#A13)
grades evidence sufficiency with the reference in view. Here the support
judge saw only the question, proposed answer and cited lines. Removing
text tests whether those citations still justify the answer. It can't
tell us [what the reader relied on](https://arxiv.org/html/2412.18004v1#S3.SS2).

[Check the numbers](answers.md#check-the-published-numbers) ·
[Replay the searches](answers.md#run-the-comparison) ·
[Run the reader](answers.md#run-the-blinded-pilot)
