# Finding a source across languages

Start in the language you have. If you see the right conversation but
the answer is missing, [explore the same results](../docs/library.md#find-passages).
If the results look unrelated, [try fewer distinctive words](retrieval.md#should-the-agent-translate-a-weak-query).
Translating the question can recover evidence or lose a good match.

The [new manual ranking](../docs/search.md#how-results-are-ordered) keeps
a strong semantic match when it has little help from keywords. With
the default `1:1` weights, English questions found the right French EU
passage first **220 times out of 271**, up from **177**.

[Splitting the archive](#when-the-whole-question-is-one-clause) revealed
a separate problem. A weak first result from one collection could tie
a strong one from another. After the fix, Chinese questions about
English histories split across eight collections found every required
LongMemEval session **389 times out of 419**, up from **271**. With
a single collection the same count went from 382 to 383.

[French passages](#french-passages) · [Mixed languages](#one-collection-with-six-source-languages) ·
[LoCoMo](#locomo) · [LongMemEval](#longmemeval) · [Cosine](#when-does-cosine-alone-help) ·
[Fictional cases](#fictional-conversations) · [Notes](#short-notes) ·
[Multiple collections](#multiple-collections) · [Two winning passages](#when-keyword-and-vector-search-choose-different-passages) ·
[Filtered results](#replacing-a-hidden-result) · [One more source](#asking-for-one-more-source) ·
[Follow-up reads](#how-much-does-one-more-read-help) ·
[Timings](#warm-search-times) · [Reproduce](#reproduce)

## How to read the results

An arrow usually compares manual `find-hybrid` on the
[previous engine](https://github.com/angristan/harkback/commit/1faed8ef368c02f0c5ee861d492a895063221eb1)
and the [engine frozen for the holdout](https://github.com/angristan/harkback/commit/270c42a1b555f348bb70da8b37ddcee20835375f).
Both used the same text and encoder. Paired runs reopened the same
index. The [direct comparison](#direct-comparison-across-eight-collections)
combines two later changes: [comparing vector matches](#when-the-whole-question-is-one-clause)
and [replacing a hidden result](#replacing-a-hidden-result). We tested
[agreement across passages](#when-keyword-and-vector-search-choose-different-passages)
separately.

A single number in a comparison column means the total stayed the same.
Individual results can still differ. The weights are **keyword : vector**.
We used [EmbeddingGemma 2](#encoders) unless a row names Qwen3.

- **First** counts questions where a labeled source ranked first.
  **Any / all** count questions with at least one or every required
  source in the first five. For one target, both equal **top five**.
- **Any / all messages** count questions with at least one or every
  labeled message ID in the hits, including alternate passages and
  `earlier_user`. A fragment can match an ID without containing the
  answer. **Visible** requires the literal answer in the right source.
- **Explore** repeats the query with `explore-hybrid`. In the paired
  replays we checked the order of the sources. On LoCoMo, LongMemEval
  and the fictional conversation pairs, we also checked `earlier_user`
  citations against the original UTF-8 bytes and followed contextual
  reads through the last page.
- `invalid_query` counts as a rejection and a miss. Several invalid
  inputs map to that code. Other failures stop the run.

These are retrieval checks. [A separate test](agent-recall.md)
measured whether a reader verified evidence and gave sound advice.

## French passages

We combined the French gold paragraphs from two CLEF ResPubliQA
training sets into **267 distinct documents**. We searched that same
collection with each English question and its paired French version.

| Encoder | Weights | English first | English top five | French first | French top five |
| --- | ---: | ---: | ---: | ---: | ---: |
| EmbeddingGemma 2 | `1:1` | 177 → 220 | 221 → 250 | 246 → 245 | 258 |
| EmbeddingGemma 2 | `1:8` | 210 → 240 | 258 | 247 → 249 | 262 |
| Qwen3 | `1:1` | 174 → 215 | 223 → 252 | 249 → 246 | 259 |
| Qwen3 | `1:8` | 210 → 238 | 260 | 253 | 263 → 262 |

At `1:1` with EmbeddingGemma 2, the new engine put the right French
paragraph first on 47 additional English questions and lost first place
on four. Top-five gains and losses were 30 and one. For Qwen3 they were
29 and zero. At `1:8` the English top-five totals held steady. Both
engines rejected seven English questions and eight French ones.

On the 200 questions with exact answers, the new engine showed the
answer on 185 English searches at `1:1` and 193 at `1:8`, with either
encoder. Every hit on the right paragraph exposed the answer.

The first edition contributed 71 French-original questions with English
translations. We dropped one damaged record and restored the quotation
marks represented by `%quot%`. The second contributed 200 questions
with a French paragraph and an exact answer. We verified each answer
in its paragraph. Five answers also occur elsewhere, so a match in a
different paragraph gets no credit. The 2009 release provides paragraph
labels only. A second XML parser independently reproduced the selected
text, questions and document mapping.

These are real EU texts in a small pool of known answer paragraphs.
Translators could see the evidence. Searching the full EU collection or
spontaneous questions could give different results.

## One collection with six source languages

We put all 499 usable original paragraphs from ResPubliQA 2009 in one
collection: 95 English, 86 Romanian, 85 Spanish, 81 Bulgarian, 81 Italian
and 71 French. Each has a question in nine languages. We withheld the
language labels from search. The scorer matched each translation against
the same paragraph as the source-language version.

Each language row excludes questions already in the paragraph's
language. **Cross-language** pools the eight translations per paragraph.
The last row counts each original question once. The 71 French
paragraphs also appear in the previous test.

| Question language | Queries | First `1:1` | Top five `1:1` | First `1:8` | Top five `1:8` | Rejected now |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Bulgarian | 418 | 12 → 182 | 25 → 232 | 25 → 254 | 248 → 315 | 40 |
| German | 499 | 260 → 351 | 340 → 417 | 323 → 391 | 429 → 432 | 36 |
| English | 404 | 17 → 204 | 44 → 283 | 51 → 303 | 311 → 358 | 17 |
| Spanish | 414 | 36 → 237 | 91 → 363 | 123 → 345 | 373 → 397 | 5 |
| Basque | 499 | 94 → 172 | 215 → 225 | 169 → 179 | 261 | 18 |
| French | 428 | 40 → 112 | 93 → 179 | 119 → 301 | 383 → 399 | 2 |
| Italian | 418 | 32 → 153 | 66 → 216 | 79 → 276 | 306 → 338 | 48 |
| Portuguese | 499 | 127 → 364 | 193 → 432 | 286 → 421 | 452 → 451 | 34 |
| Romanian | 413 | 48 → 212 | 85 → 287 | 90 → 285 | 311 → 341 | 35 |
| **Cross-language** | 3992 | 666 → 1987 | 1152 → 2634 | 1265 → 2755 | 3074 → 3292 | 235 |
| Source language | 499 | 447 → 455 | 461 → 465 | 451 → 457 | 465 | 33 |

At `1:1`, 1,494 translations gained a top-five hit and 12 lost one.
At `1:8`, 222 gained and four lost one. One previously rejected French
question became searchable. The 3,992 comparisons share just 499
targets.

Switching to the known source-language question at `1:8` recovered 523
misses and lost 95 hits. The reader would need both the correct language
and an equivalent formulation to reproduce this comparison.

### Can the results tell us which language to try?

We simulated one retry in the language of the first hit, or in a
language shared by at least three of the five hits. Both rules skip
a retry when the language is unchanged or there's no qualifying hit.
We used the recorded language of each returned paragraph and the
dataset's own translations. A live agent has to infer the language
and write a new question.

The table covers the 3,992 cross-language queries. **Gains / losses**
compare the two pages at five. Keeping both pages would retain the
gains without the losses, but the reader would need to check more text.
**Uniform** is the expected count on the same retries if we choose
uniformly among the collection's languages other than the question's.
We averaged every option and rounded once.

| Language of | Weights | Retries | After a miss | Right language on those misses | Gains / losses | Uniform gains / losses |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| First hit | `1:1` | 2,624 | 423 | 79 | 246 / 116 | 243 / 561 |
| Majority | `1:1` | 1,000 | 264 | 36 | 138 / 131 | 155 / 196 |
| First hit | `1:8` | 3,307 | 312 | 55 | 225 / 102 | 229 / 191 |
| Majority | `1:8` | 868 | 144 | 17 | 103 / 30 | 104 / 42 |

At `1:8`, only **52 of the 225** recoveries from following the first
hit used the target's language. Another translation often helped.
Using the first hit preserved more existing matches than choosing a
language at random, but found about as many missing ones. Among the
499 source-language controls, the first-hit rule never retried. The
majority rule retried once at `1:1` and nine times at `1:8`, with no
gains and one loss at `1:8`.

Harkback leaves translation to the caller. See also the
[blind test of shorter queries and reader translations](retrieval.md#should-the-agent-translate-a-weak-query).

## LoCoMo

Each of the [eight evaluation conversations](selection.md#evidence-retrieval)
had its own index, with one chat per session, speaker A as the user
and B as the assistant. We kept both sides and omitted names as speaker
prefixes, dates, titles and captions. We aligned the same **1,297**
questions and evidence IDs across the English and Chinese releases.
For session-level comparisons with [published English rankings](rankings.md),
we also checked the number of sessions each question required.

### EmbeddingGemma 2

| Questions → history | Weights | First | Any source | All sources | Any message | All messages |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| English → English | `1:1` | 758 → 833 | 1115 → 1138 | 952 → 973 | 824 → 844 | 659 → 670 |
| English → English | `1:8` | 606 → 614 | 992 → 1012 | 831 → 849 | 720 → 739 | 570 → 586 |
| English → Chinese | `1:1` | 468 → 576 | 952 → 951 | 788 → 787 | 553 → 552 | 398 → 397 |
| English → Chinese | `1:8` | 548 → 578 | 956 | 793 | 554 | 400 |
| Chinese → English | `1:1` | 479 | 899 | 733 | 455 | 331 |
| Chinese → English | `1:8` | 479 → 478 | 899 | 733 | 455 | 331 |
| Chinese → Chinese | `1:1` | 452 → 451 | 831 | 675 | 405 | 299 |
| Chinese → Chinese | `1:8` | 452 → 451 | 831 | 675 | 405 | 299 |

For English questions on English histories at `1:1`, 97 questions
gained a first-place hit and 22 lost one. Net gains by history were
**9, 11, 9, 7, 4, 20, 11 and 4**. Top-five hits were less consistent:
the changes were **5, 3, −2, 0, 6, 8, 4 and −1**. The 1,297 questions
share just eight histories and include 11 repeats.

English questions about Chinese histories show why the cutoff matters.
At `1:1`, first-place hits rose by 108 across the eight histories.
Top-five hits fell by one. With Chinese questions, just two ordered
pages changed on English histories and one on Chinese histories at
`1:1`. In a single collection, the [new fusion rule](../docs/search.md#how-results-are-ordered)
needs at least two parsed clauses.

### Qwen3

| Questions → history | Weights | First | Any source | All sources | Any message | All messages |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| English → English | `1:1` | 709 → 783 | 1086 → 1118 | 921 → 952 | 797 → 815 | 629 → 651 |
| English → English | `1:8` | 550 → 572 | 910 → 942 | 747 → 778 | 662 → 687 | 511 → 534 |
| English → Chinese | `1:1` | 429 → 521 | 885 → 884 | 714 → 713 | 484 → 485 | 348 |
| English → Chinese | `1:8` | 489 → 523 | 887 → 888 | 716 | 485 → 486 | 348 → 349 |
| Chinese → English | `1:1` | 546 → 547 | 948 | 766 | 551 | 396 |
| Chinese → English | `1:8` | 546 | 948 | 766 | 551 | 396 |
| Chinese → Chinese | `1:1` | 506 | 861 | 690 | 462 | 329 |
| Chinese → Chinese | `1:8` | 506 | 861 | 690 | 462 | 329 |

At `1:1` with English questions and histories, Qwen3 gained first-place
hits in seven histories and tied in one. Net changes were **0, 13, 8,
13, 12, 19, 4 and 5**. Both encoders had six rejected English questions
and two rejected Chinese questions on the new engine.

### Searching all eight histories together

In a second run we searched **234 sessions** from all eight histories
at once. We qualified repeated session and message IDs by history and
kept the text unchanged. All 1,297 questions were in English. We still
counted only the supplied evidence for each history, so a similar
conversation could look relevant and receive no credit.

| Encoder | History | Weights | First | Any source | All sources | All messages |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| EmbeddingGemma 2 | English | `1:1` | 707 → 747 | 1063 → 1078 | 915 → 925 | 624 → 632 |
| EmbeddingGemma 2 | English | `1:8` | 604 → 583 | 970 → 982 | 817 → 822 | 548 → 551 |
| EmbeddingGemma 2 | Chinese | `1:1` | 282 → 531 | 827 → 862 | 670 → 703 | 349 → 364 |
| EmbeddingGemma 2 | Chinese | `1:8` | 507 → 534 | 900 | 742 | 379 |
| Qwen3 | English | `1:1` | 677 → 728 | 1058 → 1066 | 891 → 909 | 610 → 622 |
| Qwen3 | English | `1:8` | 552 → 550 | 917 → 913 | 755 → 746 | 507 → 504 |
| Qwen3 | Chinese | `1:1` | 270 → 485 | 757 → 796 | 599 → 637 | 292 → 308 |
| Qwen3 | Chinese | `1:8` | 465 → 487 | 846 → 847 | 679 | 329 |

At `1:1`, English questions about the pooled Chinese conversations
gained first-place hits in all eight histories with each encoder.
With pooled English conversations, `1:8` lost first-place hits for both
encoders. EmbeddingGemma 2 gained 36 and lost 57. Qwen3 gained 41 and
lost 43, and its top-five hits also fell by four.

### What if the source language is known?

We replaced the cross-language question with the supplied version in
the archive's language on the **new** engine. A gain means moving
from no labeled source in the first five to at least one. A loss is
the reverse. Retaining both pages costs an extra request and more text.

Cells give **top-five gains / losses** for the switch shown.

| History | Question switch | Weights | EmbeddingGemma 2 | Qwen3 |
| --- | --- | ---: | ---: | ---: |
| English | Chinese → English | `1:1` | 279 / 40 | 216 / 46 |
| English | Chinese → English | `1:8` | 167 / 54 | 81 / 87 |
| Chinese | English → Chinese | `1:1` | 56 / 176 | 83 / 106 |
| Chinese | English → Chinese | `1:8` | 52 / 177 | 80 / 107 |
| French (CLEF) | English → French | `1:1` | 14 / 6 | 14 / 7 |
| French (CLEF) | English → French | `1:8` | 7 / 3 | 5 / 3 |

Use care with automatic translation. With EmbeddingGemma 2, English
questions ranked a labeled source first more often in every LoCoMo
history, even with Chinese text. With Qwen3, the direction varied by
history. These pairs differ in wording and translation direction as
well as language.

## LongMemEval

Each question has its own English history. We indexed full sessions,
including assistant turns, and asked the paired questions in different
languages. All results use the real manual commands. For the separate
[comparison to other rankers](retrieval.md#same-text-and-encoder), we
indexed only the user turns.

### User evidence

Here we count only the labeled **user** messages and the sessions
containing them. Of 500 questions, 30 are abstentions and 51 have no
labeled user message. This leaves 419 questions. Just 18 of them have
Hebrew translations. Compare Hebrew with the paired English row.

The last column counts questions with **all** labeled messages after
exploration. A single question can need several messages in one session.

| Question language | Weights | All sources | Any message | All messages | All after exploration |
| --- | ---: | ---: | ---: | ---: | ---: |
| English (419) | `1:1` | 376 → 378 | 368 → 369 | 254 → 253 | 298 → 296 |
| English (419) | `1:8` | 389 → 392 | 371 → 372 | 256 → 257 | 302 → 303 |
| Korean (419) | `1:1` | 383 → 384 | 302 → 310 | 158 → 172 | 249 → 253 |
| Korean (419) | `1:8` | 384 | 303 → 310 | 159 → 172 | 253 → 255 |
| Chinese (419) | `1:1` | 382 → 383 | 324 → 328 | 186 → 189 | 260 → 262 |
| Chinese (419) | `1:8` | 389 | 327 → 329 | 189 → 192 | 269 |
| Hebrew (18) | `1:1` | 16 | 8 | 3 | 7 |
| Hebrew (18) | `1:8` | 16 | 8 | 3 | 7 |
| Paired English (18) | `1:1` | 18 | 14 | 8 | 10 |
| Paired English (18) | `1:8` | 18 | 14 | 8 | 10 |

With English questions at `1:8`, the new engine retrieved all labeled
sessions **392 times out of 419**. It showed every labeled user
message 257 times in search and 303 times in exploration. For Korean,
the session total stayed at 384, but complete message coverage in
search rose from 159 to 172. English message coverage fell slightly
at `1:1`, including after exploration.

The earlier-message check verifies the excerpt, even when it comes
from a distractor. For English LoCoMo and LongMemEval at `1:8`, we
verified all **6,808** such citations through **6,812** contextual
read pages on the new engine. This includes keyword and hybrid search
and both exploration commands. Nineteen citations covered only part
of the original user message. A valid citation can still be irrelevant.

### Both speakers

Counting all labeled messages, including the assistant's, changes both
the target set and the eligible questions. This includes all 470
non-abstentions and all 57 translated Hebrew questions. This table uses
the same indexing rules as the one above.

| Question language | Weights | All sources | Any message | All messages | All after exploration |
| --- | ---: | ---: | ---: | ---: | ---: |
| English (470) | `1:1` | 424 → 426 | 406 → 407 | 289 → 288 | 345 → 343 |
| English (470) | `1:8` | 437 → 440 | 409 → 410 | 291 → 292 | 349 → 350 |
| Korean (470) | `1:1` | 434 → 435 | 328 → 336 | 181 → 195 | 294 → 298 |
| Korean (470) | `1:8` | 435 | 329 → 336 | 182 → 195 | 298 → 300 |
| Chinese (470) | `1:1` | 433 → 434 | 355 → 359 | 215 → 218 | 308 → 310 |
| Chinese (470) | `1:8` | 440 | 358 → 360 | 218 → 221 | 317 |
| Hebrew (57) | `1:1` | 50 | 29 | 24 | 37 |
| Hebrew (57) | `1:8` | 50 | 29 | 24 | 37 |
| Paired English (57) | `1:1` | 54 | 44 | 38 | 46 |
| Paired English (57) | `1:8` | 54 | 44 | 38 | 46 |

### Switching to English

Here we compared two questions on the new engine, using the same
English history and labels. Each cell gives **gains / losses** when
replacing the translated question with the English original. The
Hebrew rows use the paired subsets above.

| Question switch | Weights | User labels: all sources | User labels: all messages | Both roles: all sources | Both roles: all messages |
| --- | ---: | ---: | ---: | ---: | ---: |
| Korean → English | `1:1` | 14 / 20 | 92 / 11 | 14 / 23 | 106 / 13 |
| Korean → English | `1:8` | 14 / 6 | 93 / 8 | 14 / 9 | 107 / 10 |
| Chinese → English | `1:1` | 14 / 19 | 75 / 11 | 14 / 22 | 87 / 17 |
| Chinese → English | `1:8` | 8 / 5 | 75 / 10 | 8 / 8 | 87 / 16 |
| Hebrew → English | `1:1` | 2 / 0 | 5 / 0 | 4 / 0 | 15 / 1 |
| Hebrew → English | `1:8` | 2 / 0 | 5 / 0 | 4 / 0 | 15 / 1 |

Switching from Korean to English at `1:1` lost more complete session
sets than it gained. Yet the same switch exposed all labeled user
messages on 92 additional questions and hid at least one on eleven.
Finding the right session and finding the relevant part of it can
lead to different advice about when to search again.

## When does cosine alone help?

We also ran [`find --semantic`](../docs/search.md#semantic-and-hybrid-search)
on the same index as both hybrid searches. The CLI accepts the whole
question without parsing keyword syntax. In the first four rows we
searched EU paragraphs. In the next four we searched each LoCoMo history
separately. The last four use full English LongMemEval histories with
user labels. Each method column gives **first / any source in five**.
The last column counts **cosine hits among questions rejected by hybrid**.

| Question → source | Queries | Hybrid `1:1` | Hybrid `1:8` | Cosine | Cosine hits / rejections |
| --- | ---: | ---: | ---: | ---: | ---: |
| English → French | 271 | 220 / 250 | 240 / 258 | 249 / 266 | 7 / 7 |
| French → French | 271 | 245 / 258 | 249 / 262 | 254 / 268 | 8 / 8 |
| Mixed, cross-language | 3992 | 1987 / 2634 | 2755 / 3292 | 3077 / 3548 | 212 / 235 |
| Mixed, source language | 499 | 455 / 465 | 457 / 465 | 488 / 496 | 32 / 33 |
| English → English | 1297 | 833 / 1138 | 614 / 1012 | 563 / 965 | 5 / 6 |
| English → Chinese | 1297 | 576 / 951 | 578 / 956 | 581 / 961 | 5 / 6 |
| Chinese → English | 1297 | 479 / 899 | 478 / 899 | 479 / 899 | 1 / 2 |
| Chinese → Chinese | 1297 | 451 / 831 | 451 / 831 | 451 / 832 | 1 / 2 |
| LongMemEval English | 419 | 371 / 404 | 377 / 410 | 375 / 413 | 3 / 3 |
| LongMemEval Korean | 419 | 363 / 408 | 364 / 408 | 366 / 410 | 2 / 2 |
| LongMemEval Chinese | 419 | 358 / 410 | 365 / 409 | 363 / 409 | 1 / 1 |
| LongMemEval Hebrew | 18 | 16 / 16 | 16 / 16 | 16 / 16 | 0 / 0 |

For the mixed-language paragraphs, cosine recovered 212 of 235 rejected
translations. In a separate check, we matched the rejection flags
to the normalized XML questions. Of the 350 questions with ASCII double
quotes, 241 were rejected. Of the 4,141 others, 27 were rejected.
The error code doesn't identify which character caused a rejection.

On English LoCoMo the balance reversed. Hybrid `1:1` found a labeled
source 209 times when cosine missed and lost 36 hits that cosine found.
With Qwen3, those counts were 258 and 22. In the [development chats](retrieval.md#development-questions),
cosine ranked 14 of 16 identifier targets first with EmbeddingGemma 2
and 13 with Qwen3. Hybrid kept all 16 first at both weights.

The CLI's semantic mode is worth trying for a natural-language question
that hybrid search rejects. If operators matter, correct the syntax.
The [OpenCode plugin](../plugin/README.md#setup) offers semantic mode
when it calls the CLI with an encoder. Its socket mode supports keyword
and hybrid search. Neither automatically changes a rejected hybrid
search into cosine search.

## Fictional conversations

We used [two separately written sets](transfer.json). Each has one
question in another language and one in the source language per target.
We checked that the answer occurs in just one message, written by the
user, and that neither query contains it.

- **Holdout.** We fixed the ranking code before scoring these 23 pairs.
  The index contains 24 three-message chats, three each in Arabic,
  Chinese, English, French, German, Japanese, Russian and Spanish.
  We excluded one ambiguous question before scoring and kept the chat as
  a distractor. Fourteen of the 23 cross-language questions use English.
- **Long.** Eight conversations have eight to eleven messages each.
  We used them during development to check whether the right passage
  appeared when the conversation contained competing matches.

The table uses the **cross-language** questions. Visibility counts
answers in the first result or anywhere in the first five. The last
column counts them anywhere after exploration.

| Set | Encoder | Weights | First | Top five | Visible in first | Visible in five | After exploration |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Holdout (23) | EmbeddingGemma 2 | `1:1` | 2 → 9 | 14 → 22 | 1 → 4 | 8 → 11 | 14 → 22 |
| Holdout (23) | EmbeddingGemma 2 | `1:8` | 3 → 14 | 22 | 1 → 5 | 11 | 22 |
| Holdout (23) | Qwen3 | `1:1` | 3 → 9 | 14 → 20 | 1 → 5 | 8 → 11 | 14 → 20 |
| Holdout (23) | Qwen3 | `1:8` | 5 → 13 | 22 | 1 → 6 | 11 | 22 |
| Long (8) | EmbeddingGemma 2 | `1:1` | 0 → 4 | 8 | 0 → 4 | 5 | 8 |
| Long (8) | EmbeddingGemma 2 | `1:8` | 1 → 5 | 8 | 0 → 4 | 5 | 8 |
| Long (8) | Qwen3 | `1:1` | 1 → 4 | 8 | 1 → 4 | 6 | 8 |
| Long (8) | Qwen3 | `1:8` | 1 → 5 | 8 | 1 → 5 | 6 | 8 |

The best first-place gain on the holdout came with EmbeddingGemma 2
at `1:8`: 11 gained and none lost. Yet the answer appeared in the first
hit on just five questions. Exploration showed it on 22 pages. On the
23 same-language controls, both encoders kept every target in the
first five. EmbeddingGemma 2 lost one first-place hit at both weights.
The small holdout covers just one topic per chat.

## Short notes

The [Tallyho notes fixture](https://github.com/angristan/tallyho/blob/24b1dac0b150db1a98844a642a8bd817570979b2/tests/recall/notes-blind.json)
has three independent collections of 32 fictional notes. We built a
fresh index per collection and engine, using each title, a newline and
the body. Of 96 test queries, 75 have one labeled target. We used those
75 to measure ranking. This leaves out 21 cases with no relevant note,
so the results say nothing about abstention.

| Encoder | Weights | English ↔ French first (24) | English ↔ French top five | All first (75) | All top five |
| --- | ---: | ---: | ---: | ---: | ---: |
| EmbeddingGemma 2 | `1:1` | 4 → 19 | 6 → 23 | 38 → 55 | 54 → 71 |
| EmbeddingGemma 2 | `1:8` | 6 → 22 | 10 → 23 | 47 → 64 | 58 → 71 |
| Qwen3 | `1:1` | 3 → 19 | 6 → 22 | 38 → 54 | 53 → 70 |
| Qwen3 | `1:8` | 6 → 21 | 9 → 23 | 48 → 63 | 57 → 71 |

Every run put 10 of 12 identifier targets first and 11 in the first
five. Each run rejected one identifier and two historical questions.

## Multiple collections

Splitting an archive can change the results because each collection
has its own keyword statistics and returns a limited list. We assigned
sessions to collections by a hash of the session ID. We used the same
nonempty collections for both versions and checked each generation.
The first comparisons use the frozen engine from the holdout. That
version could displace the fifth hit. [We removed this behavior](#replacing-a-hidden-result)
after checking its effect on longer histories.

For English LoCoMo, splitting each history **separately** into two, four
or eight collections changed no ordered source lists between versions.
Top-five hits at `1:1` were 1,023, 1,014 and 984 respectively. At `1:8`
they were 1,009, 1,011 and 983. Both versions use a separate
[cross-collection ranking rule](../docs/search.md#how-results-are-ordered).
The frozen engine could promote one close assistant reply from a
collection missing from the first five. Its source had to lead that
collection by cosine, with support from a separate user-only passage.

In the **pooled** run, dividing the 234 sessions among eight collections
also left every source order unchanged between versions. English
questions found at least one labeled English session 957 times at `1:1`
and 953 times at `1:8`. They found at least one labeled Chinese session
901 times at either weight. The LoCoMo exchanges are short. These runs give
little evidence about the effect of the fifth-place rule.

### Full LongMemEval histories

We tested the frozen engine’s fifth-place rule and earlier citations on
longer conversations. Each row uses 419 questions with user labels. Both
weights gave the same totals shown here except for the first row's
**all sources**, where `1:1` / `1:8` differ by one. **Changed order**
counts queries whose ordered list of sources changed.

| Questions | Collections | First | Any source | All sources | All messages | Changed order |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| English | 2 | 371 | 410 | 391 / 392 | 255 | 0 |
| English | 4 | 372 | 411 | 393 | 256 | 2 |
| English | 8 | 368 | 412 | 396 → 397 | 260 | 27 |
| Korean | 4 | 364 | 408 | 384 → 383 | 159 → 173 | 7 |
| Korean | 8 | 364 | 408 | 384 → 382 | 159 → 172 | 40 |
| Chinese | 4 | 258 | 409 | 340 | 177 → 179 | 1 |
| Chinese | 8 | 239 | 371 | 271 | 147 → 149 | 8 |

Across these seven settings, 85 pages changed at each weight. The
first-place and any-source counts stayed the same. One English
question gained a complete set of sources with eight collections.
Korean lost one complete set with four collections and two with eight.
The evidence shown in a result can also change without moving it.
At each weight, 33 searches gained full message coverage and two lost
it. These are repeated measurements on the same questions.

### What did the fifth slot contribute?

We separated the ranking change from the extra citations. In a copy
of the [frozen engine](https://github.com/angristan/harkback/commit/270c42a1b555f348bb70da8b37ddcee20835375f),
we moved `out.hits.truncate(LIBRARY_HITS)` just before the call to
`unseen_reply` in `search_library`. That kept earlier user evidence
available on the top five hits and made it impossible to swap in
another source.

We compared the three versions at `1:1` on 419 LongMemEval questions
in English, Korean and Chinese, each split three ways (eight collections,
seeds `a`, `b`, `c`). These are **3,771 repeated comparisons**. The first
row compares the frozen engine with the swap disabled to the previous
engine. The second isolates the swap. Cells give **gains / losses**.

| Change | Source orders changed | Any source | All sources | Any message | All messages |
| --- | ---: | ---: | ---: | ---: | ---: |
| Frozen engine, swap disabled | 0 | 0 / 0 | 0 / 0 | 41 / 0 | 54 / 0 |
| Enable the swap | 243 | 0 / 1 | 3 / 7 | 0 / 3 | 0 / 2 |

### When the whole question is one clause

An unquoted question without spaces can parse as one clause. When
there are no keyword matches, each collection's leading vector match
gets the same reciprocal-rank score, however weak the match. The
collection name can then decide which answer appears first.

We made a [separate change](https://github.com/angristan/harkback/commit/1aef9b121b66adc6232a490e9063fa4748a9f251)
after seeing this effect. For a plain term or unquoted compound, the
engine compares cosine scores across collections if every local page
contains only vector matches. One keyword hit on any page keeps local
fusion scores for all of them. This requires vectors in every collection
and at least as much vector as keyword weight. It needs no language
detector or additional encoder call.

Here arrows compare the [frozen holdout engine](https://github.com/angristan/harkback/commit/270c42a1b555f348bb70da8b37ddcee20835375f)
with that follow-up. All questions in the table are in Chinese. LoCoMo
has 1,297 questions across eight histories searched separately.
LongMemEval has 419 questions about English histories with user
labels. The totals shown were identical at `1:1` and `1:8`.

| Dataset | History | Encoder | Collections | First | Any source | All sources | All messages | All sources: gains / losses |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| LongMemEval | English | Gemma | 2 | 307 → 361 | 411 → 410 | 378 → 389 | 192 → 194 | 12 / 1 |
| LongMemEval | English | Gemma | 4 | 258 → 361 | 409 → 410 | 340 → 389 | 179 → 194 | 50 / 1 |
| LongMemEval | English | Gemma | 8 | 239 → 361 | 371 → 410 | 271 → 389 | 149 → 194 | 119 / 1 |
| LoCoMo | English | Gemma | 2 | 311 → 480 | 877 → 898 | 702 → 732 | 316 → 330 | 63 / 33 |
| LoCoMo | English | Gemma | 4 | 227 → 480 | 845 → 898 | 673 → 732 | 300 → 330 | 113 / 54 |
| LoCoMo | English | Gemma | 8 | 170 → 480 | 709 → 898 | 538 → 732 | 238 → 330 | 250 / 56 |
| LoCoMo | Chinese | Gemma | 8 | 161 → 451 | 694 → 831 | 537 → 675 | 230 → 299 | 203 / 65 |
| LoCoMo | English | Qwen3 | 8 | 186 → 547 | 760 → 948 | 570 → 766 | 285 → 396 | 249 / 53 |
| LoCoMo | Chinese | Qwen3 | 8 | 154 → 505 | 687 → 861 | 522 → 690 | 243 → 329 | 219 / 51 |

In the four eight-collection LoCoMo runs, all eight histories gained
complete source sets with each encoder and each history language.
Individual questions still lost evidence. On LongMemEval with two
collections, 12 questions gained all their sources and one lost
complete coverage. One fewer question found any source at all.

We also pooled the 234 LoCoMo sessions before splitting them into eight
collections. With the same Chinese questions, complete source sets on
English histories rose from 442 to 669 with EmbeddingGemma 2 and from
467 to 703 with Qwen3. On Chinese histories the corresponding results
were 421 → 637 and 452 → 660. The follow-up left every source order
unchanged for the English LoCoMo questions we checked and the English,
Korean and Hebrew LongMemEval controls.

We compared the changed scores with `find --semantic`. At each weight,
1,284 Chinese questions per LoCoMo run and 201 per LongMemEval run had
changed scores. On every such page the previous top two results had
tied, and a keyword-only search returned no hits. The new scores matched
cosine search at every rank. One four-collection LongMemEval page
differed in its fifth source ID at the same score. The passage text
and evidence scores were identical.

### Does the partition matter?

We repeated the comparison at `1:1` with three assignments of sessions
to eight collections (seeds `a`, `b`, `c`). With seed `c`, one LoCoMo
history with 153 questions occupied only seven collections. Each cell
below counts **complete source sets** for Chinese questions. We repeated
the same questions, so the three runs share their evidence.

| Dataset and history | Encoder | Before, by seed | After, by seed |
| --- | --- | ---: | ---: |
| LoCoMo, English | Gemma | 538 / 475 / 381 | 732 / 732 / 732 |
| LoCoMo, Chinese | Gemma | 537 / 443 / 359 | 675 / 675 / 675 |
| LoCoMo, English | Qwen3 | 570 / 498 / 400 | 766 / 766 / 766 |
| LoCoMo, Chinese | Qwen3 | 522 / 449 / 368 | 690 / 690 / 690 |
| LongMemEval, English | Gemma | 271 / 285 / 267 | 389 / 389 / 389 |

First-place and any-source totals also agreed across seeds after the
change. The actual evidence can still vary. On LongMemEval, the search
page showed all labeled messages on 194, 193 and 195 questions.

We then kept seed `a` and the indexes fixed and reversed **only the
collection names** (`c0` ↔ `c7`, `c1` ↔ `c6`, and so on). With Chinese
questions on English LoCoMo histories, this changed the first result
and the set of five sources on **1,284 of 1,297 questions** with each
encoder before the fix. After it, no source order changed. Equal
cosine scores can still need a tie-breaker.

### Direct comparison across eight collections

We replayed the [previous engine](https://github.com/angristan/harkback/commit/1faed8ef368c02f0c5ee861d492a895063221eb1)
and the [engine with the reserve](https://github.com/angristan/harkback/commit/fcc145397c55531a6eb9c152b5fe1ec96735394c)
directly on the same indexes, with eight collections and seed `a`.
LongMemEval has 419 questions with user labels. LoCoMo has 1,297,
with each history searched separately. Only the five ranked hits
count here.

The first four measures use **`1:1`**. Gains and losses count
questions where only one engine retrieved **all** the required
sources. The last column repeats the coverage check at `1:8`.

| Dataset | Question → history | Encoder | First | All sources | Gains / losses | All messages | All sources at `1:8` |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| LongMemEval | English → English | Gemma | 368 | 396 | 0 / 0 | 260 | 396 |
| LongMemEval | Korean → English | Gemma | 364 | 384 | 0 / 0 | 159 → 174 | 384 |
| LongMemEval | Chinese → English | Gemma | 239 → 361 | 271 → 389 | 119 / 1 | 147 → 194 | 271 → 389 |
| LoCoMo | English → English | Gemma | 572 | 822 | 0 / 0 | 553 | 821 |
| LoCoMo | Chinese → English | Gemma | 170 → 480 | 538 → 732 | 250 / 56 | 238 → 330 | 538 → 732 |
| LoCoMo | Chinese → Chinese | Gemma | 161 → 451 | 537 → 675 | 203 / 65 | 230 → 299 | 537 → 675 |
| LoCoMo | English → English | Qwen3 | 521 | 732 | 0 / 0 | 493 | 732 |
| LoCoMo | Chinese → English | Qwen3 | 186 → 547 | 570 → 766 | 249 / 53 | 285 → 396 | 570 → 766 |
| LoCoMo | Chinese → Chinese | Qwen3 | 154 → 505 | 522 → 690 | 219 / 51 | 243 → 329 | 522 → 690 |

Across the 18,078 repeated comparisons at both weights, we followed
all 11,660 `earlier_user` citations from the newer engine's ranked
search and exploration results. We recovered every full user message
in 11,670 contextual read pages. This checks the references, including
those in unrelated results.

### Replacing a hidden result

The [reserve change](https://github.com/angristan/harkback/commit/fcc145397c55531a6eb9c152b5fe1ec96735394c)
keeps the first five hits in order. A client can use a separate
[reserve](../docs/search.md#filtering-a-page) when it hides a source,
as the OpenCode plugin does for the active chat. The engine normally
offers the next candidate it retained. A close reply with independent
support from an earlier user message can take its place. The ranked
hits get priority for citations.

We simulated a vacancy on LongMemEval in English, Korean and Chinese
with eight collections and seeds `a`, `b`, `c`. After ranking, we hid
the first session without a source label. We compared leaving the slot
empty, taking the next candidate by score and using the reserve. The
ranked hits and their citations matched before filtering. The labels
served only to score the pages and pick the session to hide.

Of 3,771 pages per weight, 18 queries were rejected and 43 pages had
only labeled sources. The **3,710** remaining pages had a slot to fill.
This measures what a replacement can add *given a vacancy*. It cannot
tell us how often the active chat would appear in actual use.

| Weights | Complete coverage | Empty slot | Next by score | Current reserve |
| --- | --- | ---: | ---: | ---: |
| `1:1` | Sources | 3,477 | 3,529 | 3,530 |
| `1:1` | Messages, search | 1,890 | 1,894 | 1,894 |
| `1:1` | Messages, exploration | 2,478 | 2,485 | 2,485 |
| `1:8` | Sources | 3,476 | 3,528 | 3,529 |
| `1:8` | Messages, search | 1,890 | 1,894 | 1,894 |
| `1:8` | Messages, exploration | 2,486 | 2,493 | 2,493 |

Most of the gain came from filling the slot. At either weight, the
extra check changed the choice on 231 pages. Compared with taking
the next result by score, it gained two complete source sets and lost
one. No page gained or lost coverage of all labeled message IDs.

We repeated the check on LoCoMo, crossing both encoders, both weights,
English and Chinese histories and questions, and separate and pooled
searches. We used eight collections and seed `a`. Across 41,504
repeated comparisons, 41,362 pages had an unlabeled session to hide.
The two policies chose the **same source every time**. Filling the slot
raised complete source sets from 23,031 to 24,420. Complete message
coverage rose from 12,267 to 12,823 in search and from 19,631 to 20,665
in exploration.

By default the next retained candidate gets no extra search for
earlier messages. In a separate experiment we gave that candidate
the same citation checks as a ranked hit. That exposed all the labeled
messages on five more LoCoMo search pages and three more exploration
pages. On LongMemEval it helped on one exploration page at `1:1`.

A reserve adds text even when the client won't need it. We estimated
about **20%** more JSON by serializing the hits with and without the
reserve on both datasets. By default the plugin sends only the hits
it keeps.

### Asking for one more source

Even with all five hits visible, the [OpenCode plugin](../plugin/README.md#tools)
can show one more source. Call `memory_explore` with `mode: "hybrid"`
and `includeReserve: true`. An unused `reserve` appears alongside `hits`
when available. The five ranked hits and the match count stay the same.

We used all 50 [replacement test settings](#reproducing-the-replacement-tests)
without hiding a source. The arrows show how many queries covered
**all** labeled sessions or message IDs before and after adding the
extra source. Questions recur across settings. Rejected queries count
as misses.

| Dataset | Encoder | Weights | Queries | Reserve available | All sources | All messages |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| LongMemEval | Gemma | `1:1` | 3,771 | 3,753 | 3,505 → 3,565 | 2,484 → 2,491 |
| LongMemEval | Gemma | `1:8` | 3,771 | 3,753 | 3,504 → 3,564 | 2,492 → 2,499 |
| LoCoMo | Both | Both | 41,504 | 41,376 | 23,031 → 24,420 | 19,631 → 20,665 |

On LongMemEval the extra source completed 60 sets of sessions per
weight, but only seven sets of message IDs.

The option was unavailable during the [reader experiment](agent-recall.md#twelve-more-projects).
We later replayed its 48 first searches on the same 38 chats split
across eight collections. With EmbeddingGemma 2, the latest user
message was visible in **44 of 48** queries with or without the extra
source. All four misses concerned the same revised decision. This held
at `1:1` and `1:8` with seeds `a`, `b` and `c`.

In a separate replay, the [Bun test host](../tests/host.ts) ran the
plugin handlers over a socket with a fresh session ID. Across 48,882
successful pairs of requests, the largest response grew from 29,671
to 35,431 bytes including the warning. All fit under OpenCode's
[default 50 KiB limit](https://github.com/anomalyco/opencode/blob/e78283a2217c8c7501c5b45a4687ab1781f8e8c2/packages/core/src/tool-output.ts#L14-L15).
Other archives or lower client limits can still cause truncation.

#### Would a reader ask for it?

We gave a stateless GPT-6.3 Astra Fast reader a question, its first
hybrid search result and the plugin's tool descriptions and input
schemas. The schema describes `includeReserve`. We asked for one next
action, then repeated each case in a fresh call with [one sentence from
the plugin guide](../plugin/README.md#tools) added to the instructions:
“If the five hits miss the user's words, call `memory_explore` with
`mode: "hybrid"` and `includeReserve: true`.”

We chose 18 cases from **three** LoCoMo histories. Each had one labeled
user message. We hid the labels from the reader and ran its chosen calls.
Each bullet gives the results **without → with** the extra instruction:

- **Only the extra source had the target session.** The reader requested
  it **0 → 6** times out of six. The next response showed the labeled
  message **1 → 6** times. We chose these cases because requesting the
  extra source would work.
- **Neither the five hits nor the extra source had the session.** The
  reader requested the extra source **0 → 4** times out of six. The
  next response showed the message **1 → 0** times.
- **The message was already visible.** Neither run requested the extra
  source. Both opened the labeled message with `context` in five of six
  cases.

The 18 next responses totaled **28,628 → 97,146 bytes** of JSON. This
includes the different actions the reader chose. It doesn't isolate
the cost of `reserve`. The pilot measures one decision on selected
cases. It can't estimate live demand or tell us how the advice changed.

### When keyword and vector search choose different passages

On English LoCoMo, keyword and vector search sometimes chose different
passages from the same source. Giving that source credit for
[the terms covered by both passages](../docs/search.md#how-results-are-ordered)
recovered **31 to 45 more complete source sets** across the eight runs
below. The scoring step reuses the passages already retrieved and
requires no index lookups or encoder requests.

We compared the [previous ranking](https://github.com/angristan/harkback/commit/5e5fb40cbcad80941071845e3d0960b89cd60b34)
with [the revised ranking](https://github.com/angristan/harkback/commit/b3fba2bfa583f52866bb4261f0710f3a87596086)
on the same indexes, using Blood 0.0.28 and EmbeddingGemma 2. Each row
reuses the same 1,297 questions. We split each history separately or
pooled all 234 sessions first, then assigned sessions to eight collections.
**Sources** counts questions with all required sources in the first
five. **Search** and **explore** require every byte of every labeled
message in those hits, merging overlapping [citation ranges](evidence.ts).
These columns exclude the reserve.

| Histories | Seed | Weights | Sources | Gained / lost | Search | Explore |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| Separate | `a` | `1:1` | 822 → 853 | 41 / 10 | 553 → 577 | 740 → 766 |
| Separate | `a` | `1:8` | 821 → 852 | 41 / 10 | 552 → 576 | 738 → 762 |
| Separate | `b` | `1:1` | 823 → 855 | 41 / 9 | 561 → 585 | 744 → 771 |
| Separate | `b` | `1:8` | 823 → 855 | 41 / 9 | 561 → 585 | 743 → 768 |
| Pooled | `a` | `1:1` | 796 → 841 | 48 / 3 | 542 → 576 | 719 → 755 |
| Pooled | `a` | `1:8` | 792 → 837 | 48 / 3 | 538 → 573 | 715 → 753 |
| Pooled | `b` | `1:1` | 793 → 835 | 51 / 9 | 535 → 563 | 716 → 747 |
| Pooled | `b` | `1:8` | 792 → 833 | 49 / 8 | 534 → 561 | 714 → 743 |

With separate histories, seed `a` and `1:8`, first hits rose from
572 to 611 and source [nDCG@5](retrieval.md#which-documents-did-search-find)
from 0.6175 to 0.6420. The net changes in complete exploration results
by history were **−2, +1, +5, +5, +4, +3, +1, +7**. The first history
lost ground under both seeds. Counts of complete sources and messages
held steady in all three language combinations involving Chinese at
seed `a`. For English questions over separate Chinese histories, nDCG@5
slipped from 0.6028 to 0.6027.

We tried several scoring rules on the eight-way splits before fixing
this one. We then checked two and four collections, an uneven split
with about half the sessions in one collection, and a pooled index
partitioned by history. Across these English layouts and both weights,
complete sources gained 20–49 and complete exploration gained 19–45.
The layouts share questions and histories.

**LongMemEval-S.** With both sides indexed and only user labels scored,
English complete sources stayed at 205/214 in development and rose
from 191 to 192/205 in [evaluation](retrieval.md#can-one-session-help-find-another)
at seed `a`, eight collections, both weights. At `1:8` exploration held
at 145/205. At `1:1` it gained one. Evaluation sources also gained one
at seed `b` (two gains, one loss). At `1:8` and seed `a`, Chinese,
Korean and Hebrew evaluation totals stayed at 188/205, 183/205 and
11/13. Chinese lost one first hit in development. Scoring both roles
on all 470 answerable questions gave 444 → 445 complete English source
sets at `1:8`, with 337 complete exploration results in both runs.

**Checks and cost.** The 40 paired replays covered 31,190 queries,
including repeats and 123 hybrid rejections. We followed 27,212
`earlier_user` citations in the revised hybrid hits and 378 in reserves.
Automatic candidates and selected excerpts matched in 1,264 separate
comparisons with one or four collections. All 16 identifier controls
stayed first. A separate check paired 55,512 searches and explorations
on the same indexes. Encoder call counts matched throughout. The
largest reserialized page including the reserve was 35,321 bytes.

The extra work is tokenizing the retained passages when the two
methods disagree. We timed one repeated two-term query with ten
two-passage sources per collection and a stub encoder. Median warm
`find-hybrid` time at `1:8` rose from 1.45 to 3.26 ms with eight
collections (64 samples per engine) and from 5.04 to 12.51 ms with
32 (36 samples each).

### How much does one more read help?

For the choice **immediately after search**, see the
[comparison of reading and exploring](reading.md). The table below
starts one step later, with exploration already open.

We kept the revised five hits at `1:8`, seed `a`, eight collections.
Each `+` column adds a separate action to `explore-hybrid` and counts
questions with every labeled message visible in full. **Reserve** adds
the optional sixth source. The [read commands](../docs/library.md#read-the-source)
use the first result and only the first response page. We anchored
`--context` and `--after` on `earlier_user` when available, otherwise
on the winning passage's first message. **From start** reads the source
without a filter.

| English questions | Explore | + reserve | + context | + later user messages | + from start |
| --- | ---: | ---: | ---: | ---: | ---: |
| LongMemEval evaluation, 205 | 145 | 145 | 152 | 155 | 163 |
| LoCoMo separate, 1,297 | 762 | 803 | 765 | 777 | 786 |
| LoCoMo pooled, 1,297 | 753 | 778 | 755 | 768 | 777 |

LongMemEval favors reading from the start. It cost about 7,655 extra
JSON bytes per question on average, versus 1,132 for `--after`. On
separate LoCoMo histories, the reserve recovered 41 complete sets at
1,832 extra bytes per question. Reading the first page of each of the
top two sources recovered 40 at 6,261 bytes.

For English LoCoMo, keeping the initial search alongside exploration
added no labeled bytes in either layout. Some passages appeared twice
even within one hit, for instance as both a neighbor and a second match.
Replacing exact repeats with an ordinal reference in a copy of the results
would save 1,261,217 of 11,961,345 JSON bytes on separate histories
and 1,372,848 of 12,046,613 pooled (10.5% and 11.4%). The public
response still includes the full passages.

We also tested adding up to two unseen exchanges from the five hits,
within 1,536 extra JSON bytes. We chose intact passages starting with
a user message by cosine, using the fifth strongest retained source
cosine as the floor. A control took the earliest eligible passage from
each chosen source within the same byte allowance, without the floor.
On English evaluation questions both recovered 14 sets, with three
unique to each. In Chinese the counts were 10 vs 11 and in Korean
20 vs 13. Only 18 of 233 extra English exchanges carried a missing
label. On separate English LoCoMo histories, the prototype recovered
six complete sets. The earliest passage recovered four and the passage
closest in the conversation to an existing match recovered eight.
The inconsistent gains and extra text kept this prototype out of
exploration. We then tried [adding individual messages](messages.md)
to the same five hits. [Ranking sessions by their strongest turns](sessions.md#which-messages-would-a-reader-see)
is a separate offline experiment.

### A private archive

We replayed four English and four French queries against a frozen
copy of eleven indexes. They all sought **one previously missed
message in French**. We used it during development. For each match
we verified the message ID, role and cited UTF-8 bytes against the
original. At `1:1` and `1:8`, the CLI and socket returned the same pages.

These counts compare the [previous engine](https://github.com/angristan/harkback/commit/1faed8ef368c02f0c5ee861d492a895063221eb1)
with the [engine and plugin using the reserve](https://github.com/angristan/harkback/commit/fcc145397c55531a6eb9c152b5fe1ec96735394c)
**after active-chat filtering**. Search and exploration gave the same
counts.

| Weights | English, previous → reserve | French, previous → reserve |
| --- | ---: | ---: |
| `1:1` | 0 → 3 | 2 → 2 |
| `1:8` | 0 → 4 | 2 → 2 |
| `2:1` | 0 → 0 | 4 → 4 |

At `1:1` and `1:8` the plugin hid the active chat on all four English
queries. The reserve brought the original message into fifth place
three times at `1:1` and four times at `1:8`. The unfiltered top five
and the ordinary next candidate both missed it every time.

The French queries left no vacancies. At both weights, the reserve
contained the two missing matches. By default the plugin kept the
full page. An earlier experiment replaced the fifth hit and recovered
both. We dropped that rule because
[it lost evidence on public histories](#what-did-the-fifth-slot-contribute).

We also gave the plugin a fresh session ID and ran it through the CLI.
With no result to hide, keyword, cosine and `1:8` hybrid search all
missed the target chat on the four original English queries. Shorter
English queries found the **chat** three times with hybrid search
and four times with cosine. Neither showed the **message** in search.
Exploration exposed it once with each method. On the four original
French queries, keyword search showed the message all four times.
Both engines gave these results.

We then [requested the extra source](#asking-for-one-more-source) on
the eight original queries in a fresh chat. Each count is the number
of queries that exposed the original **message**, out of four.

| Weights | English, default → expanded | French, default → expanded |
| --- | ---: | ---: |
| `1:1` | 0 → 3 | 2 → 4 |
| `1:8` | 0 → 4 | 2 → 4 |
| `2:1` | 0 → 0 | 4 → 4 |

The CLI and socket agreed. When the plugin filtered out the chat that
prompted the search, it had already used the reserve on the English
queries. Those scores stayed at 3 and 4 for `1:1` and `1:8`. French
scores still rose from 2 to 4. All eight queries concern the same
development example.

For a second check, we added two collections of fictional conversations
to the eleven indexes. We ran 276 probes, filtering the active chat
after ranking. On the 140 translated development questions, the
[one-clause change](#when-the-whole-question-is-one-clause) raised
first-place hits from **91 to 129** and top-five hits from **134 to 136**
at both `1:1` and `1:8`. All 16 identifiers stayed first. Answer markers
appeared on 74 search pages with either engine. Exploration exposed
the answer on 133 pages, up from 131. The reserve filled 11 of the
13 vacancies across all 276 probes at each weight. It left these scores
unchanged. At `2:1` neither change affected the rankings. The background
texts are private, so the fixtures alone cannot reproduce these checks.

#### Warm search times

We interleaved two local daemons at `1:8`, with indexing disabled and
exact cached embeddings. We timed socket transport, search and parsing
the response, including any reserve. This excludes live inference and
the agent's reading time. Each cell covers six passes over the eight
original queries. Each engine went first three times per query. We
used nearest-rank percentiles.

| Command | Previous p50 / p95 (ms) | With reserve p50 / p95 (ms) |
| --- | ---: | ---: |
| `find-hybrid` | 95.7 / 107.8 | 94.9 / 106.2 |
| `explore-hybrid` | 106.1 / 118.0 | 106.2 / 123.6 |
| `suggest-hybrid` | 86.6 / 89.7 | 86.7 / 90.1 |

All 288 calls in this table succeeded. The automatic candidate
responses matched. We also sent 16 reformulations (15 distinct) to
`find-hybrid` and `explore-hybrid` only. We excluded them from the
table. Seven included standalone Unicode punctuation. The previous
engine rejected those seven on every pass; the new one accepted all
16. The two commands accounted for 384 extra calls, including 84
rejections. Neither engine timed out.

Timings depend on the archive and host. A filtered vector search can
scan a whole collection. The daemon checks the remaining budget before
starting it but can't interrupt the scan.

## Datasets

Obtain these files separately. The drivers check their fingerprints.

- [ResPubliQA 2009](https://nlp.uned.es/clef-qa/repository/resources/ResPubliQA/2009/Training_data/Gold_Standard/Gold_Standard_2009.xml)
  and [2010](https://nlp.uned.es/clef-qa/repository/resources/ResPubliQA/2010/Trainig_Data/Gold_Standard/Gold_Standard_2010.xml)
  ([CC BY-NC-SA 4.0](https://nlp.uned.es/clef-qa/repository/pastCampaigns.php)).
  See the [2009](https://ceur-ws.org/Vol-1175/CLEF2009wn-QACLEF-PenasEt2009.pdf)
  and [2010](https://ceur-ws.org/Vol-1176/CLEF2010wn-MLQA10-PenasEt2010.pdf)
  task descriptions.
- [Tallyho notes](https://github.com/angristan/tallyho/blob/24b1dac0b150db1a98844a642a8bd817570979b2/tests/recall/notes-blind.json).
  Use the raw JSON file from that revision.
- [LoCoMo-10](selection.md#evidence-retrieval) and
  [the Chinese translation](https://huggingface.co/datasets/justis-xu/memory-eval-zh/blob/e209267490c686980b29c1bd9571a01edcde1877/locomo/locomo10_zh.json).
  We checked speaker roles, message IDs, categories and evidence in the
  eight evaluation histories. The two unused development histories have
  three speaker discrepancies.
- [LongMemEval-S, cleaned](retrieval.md#which-documents-did-search-find)
  and question translations in
  [Korean](https://huggingface.co/datasets/NAMJOON/longmemeval-oracle-ko/blob/b575d8945430cf66122fb8f6fead1006359a4a31/data/train.jsonl),
  [Chinese](https://huggingface.co/datasets/shiliu-memory/longmemeval-cn/blob/0d10ff5baeb220237d264f74e25c3f55e9da1f46/results.jsonl)
  and [Hebrew](https://github.com/kolivritech/longmemeval-memoreal-benchmark/blob/d94ccc2a09027f9a01d07605b656183a385f54f4/datasets/longmemeval_hebrew_102.jsonl).
  We matched original question IDs and types, checking English wording
  and target sessions where supplied. We kept the original English
  histories, positions and labels, dropping 45 unchanged English
  controls from the Hebrew release. Alignment checks can't verify
  translation quality.

## Encoders

We cached outputs by the exact prefixed input string for each model.
All indexes used `i8` storage. We used the same parser and ranking
code for both encoders.

- [EmbeddingGemma 2](README.md#search-results-25-december-2026):
  the [port preset](../docs/search.md#embedding-profiles) retains 512 of
  768 coordinates. On the local server, overflow used chunk averaging.
- [Qwen3-Embedding-0.6B](https://huggingface.co/Qwen/Qwen3-Embedding-0.6B-GGUF/tree/370f27d7550e0def9b39c1f16d3fbaa13aa67728):
  `Q8_0`, llama.cpp on CPU, last-token pooling, 4,096-token context,
  1,024 coordinates, no document prefix. Only public or fictional text
  went to this model. Use your server's alias and port in this profile:

```json
{
  "port": 18456,
  "model": "test-embed",
  "revision": "Q8_0-370f27d7550e0def9b39c1f16d3fbaa13aa67728",
  "dimensions": 1024,
  "queryPrefix": "Instruct: Given a question, retrieve relevant passages that answer the question\nQuery: "
}
```

## Reproduce

Use Bun and [build the CLI](../docs/build.md#build-the-cli). For the
main tables, set `old` to the [previous engine](https://github.com/angristan/harkback/commit/1faed8ef368c02f0c5ee861d492a895063221eb1)
and `h` to the [frozen engine](https://github.com/angristan/harkback/commit/270c42a1b555f348bb70da8b37ddcee20835375f).
Build each revision separately. Use absolute CLI paths and the current
benchmark drivers. The replay uses temporary indexes. Pass weights
explicitly: the commands here otherwise default to `1:8` for
historical comparisons. Replace `9932` with `@profile.json` to test
a different compatible server.

```sh
set -eu
umask 077
h=/path/to/frozen/harkback
old=/path/to/previous/harkback
notes=/path/to/notes-blind.json
encoder=9932
loc=/path/to/locomo10.json
zh=/path/to/locomo10_zh.json
long=/path/to/longmemeval_s_cleaned.json
he=/path/to/longmemeval_hebrew_102.jsonl

for w in 1:1 1:8; do
  for set in holdout long; do
    bun bench/transfer.ts "$h" "$encoder" "$set" "$w" --baseline "$old"
  done
  bun bench/respubliqa.ts "$h" "$encoder" \
    Gold_Standard_2009.xml Gold_Standard_2010.xml "$w" --baseline "$old"
  bun bench/respubliqa.ts "$h" "$encoder" --mixed Gold_Standard_2009.xml \
    "$w" --baseline "$old"
  for cli in "$old" "$h"; do
    bun bench/notes.ts "$cli" "$encoder" "$notes" "$w"
  done
  bun bench/earlier.ts "$h" locomo "$loc" --encoder "$encoder" \
    --weights "$w" --baseline "$old" --verify-reads
  bun bench/earlier.ts "$h" longmemeval "$long" --encoder "$encoder" \
    --weights "$w" --baseline "$old" --verify-reads
done
```

For LoCoMo, add `--histories "$zh"` to translate the conversations
or `--questions "$zh"` to translate the questions, or both. Add
`--pool` to search all eight histories together. For LongMemEval
use `--questions "$he"` or another translation; add
`--original` for its paired English subset. Use `--all-roles` for
the separate sensitivity analysis. For user labels, `--fold test-unseen`
excludes [groups whose labeled user text appeared in development user messages](sessions.md#how-much-text-do-the-splits-share).

For either dataset, `--collections 8` splits sessions into up to eight
collections. `--partition-seed` changes the assignment (default `a`).
Empty partitions are omitted. `questionsByCollections` gives the
number of questions by actual collection count. `tiedLeaders` counts
hybrid pages where the first two hits come from different collections
and have equal scores.

To isolate the one-clause change, set `before` to the CLI at
[`270c42a`](https://github.com/angristan/harkback/commit/270c42a1b555f348bb70da8b37ddcee20835375f)
and `after` to the CLI at
[`1aef9b1`](https://github.com/angristan/harkback/commit/1aef9b121b66adc6232a490e9063fa4748a9f251).

```sh
for seed in a b c; do
  bun bench/earlier.ts "$after" locomo "$loc" --questions "$zh" \
    --encoder "$encoder" --weights 1:1 --baseline "$before" --verify-reads \
    --collections 8 --partition-seed "$seed"
done
```

For the [direct comparison](#direct-comparison-across-eight-collections),
set `h` to the [engine with the reserve](https://github.com/angristan/harkback/commit/fcc145397c55531a6eb9c152b5fe1ec96735394c)
and repeat the first `earlier.ts` commands with `--collections 8` and
the specified question and history languages. Keep `--baseline "$old"`,
use the default seed and search each history separately.

For the [two-passage comparison](#when-keyword-and-vector-search-choose-different-passages),
set `before` and `after` to the two CLIs linked in that section. Run
the following with the current driver. Read `sourceAll`, `sourceNdcgAt5`
and `wholeAll` under `baseline` and `current` for `find-hybrid` and
`explore-hybrid`. Paired results include `byHistory` for LoCoMo.

On exploration pages, `combinedWholeAll` counts complete sets across
the initial search and exploration, `combinedWhole` counts whole
labeled messages, and `combinedCoveredBytes` counts their labeled
bytes, including partial messages. All three merge overlapping ranges
and exclude the reserve. `explore.hybrid.combinedWholeAll` reports
paired gains and losses. Within each exploration hit, `repeatedPassages`
counts exact repeats after the first copy. `repeatedTextBytes` counts
their raw text bytes. `referenceSavings` estimates the reduction in
`hitsBytes` if each repeat were replaced by its ordinal alone.

Add [`--followups`](reading.md#run-the-read-comparison) with `--encoder`
to score first-page reads. `--verify-reads` separately follows cursors
to check whether each `earlier_user` citation leads back to the original.

```sh
for seed in a b; do
  for w in 1:1 1:8; do
    set -- --encoder "$encoder" --weights "$w" --baseline "$before" \
      --verify-reads --collections 8 --partition-seed "$seed"
    bun bench/earlier.ts "$after" locomo "$loc" "$@"
    bun bench/earlier.ts "$after" locomo "$loc" "$@" --pool
    for fold in dev test; do
      bun bench/earlier.ts "$after" longmemeval "$long" "$@" --fold "$fold"
    done
  done
done
```

### Reproducing the replacement tests

For [unfiltered exploration](#asking-for-one-more-source), use the
18 LongMemEval and 32 LoCoMo settings below. You can omit `--baseline`
for this table. Inspect `current["explore-hybrid"]` in each report.
When you request more than one collection, `reserveOffered` counts
pages with an extra source. Compare `sourceAll` with `expandedSourceAll`
and `enrichedComplete` with `expandedMessageAll`. Use `n` as the
denominator, even when a query was rejected or only one partition had
data. `expandedSourceAny` and `expandedMessageAny` count pages with
at least one match.

With more than one nonempty collection, `filterable` counts hybrid
pages with a non-target to hide. `filled` counts successful replacements.
`filteredSources` and `filledSources` count pages covering every target
before and after filling the slot. `filteredMessages` and
`filledMessages` do the same for message IDs. `--verify-reads` counts
additional `earlier_user` checks separately in `reserveVerified` and
`reservePages`. Only `hits` contribute to the main retrieval scores.

For each successful hybrid page across multiple collections, `hitsBytes`
counts the UTF-8 bytes of the reserialized `{"hits":[…]}` object.
`reserveBytes` counts the extra bytes with `reserve` included, whether
or not a client needs it. Sum each across the runs before dividing
`reserveBytes` by `hitsBytes` to estimate the overhead. This excludes
error responses, transport framing and the plugin's warning.

To check the largest plugin response separately, use the socket
passed to the [`withIndex` callback](capture.ts) in [the replay](earlier.ts).
Register the handlers with `await manual({ socket, hybridSocket: socket })`
from [the test host](../tests/host.ts). Call `memory_explore.execute`
twice per accepted query in hybrid mode, first with the default input
and then with `includeReserve: true`. Use a session ID absent from the
index and compare the maxima of `Buffer.byteLength(result.content)`.

For the [reader pilot](#would-a-reader-ask-for-it), use EmbeddingGemma 2,
`1:8`, eight collections and seed `a`. Search the second through fourth
evaluation histories separately, with English questions on Chinese
histories and vice versa. For each history and direction, take the
first question in dataset order for each of the three conditions.
Require one labeled message, written by speaker A, five hits and an
available reserve.
For the first condition, require that the reserve shows the full labeled
message. For the third, require the full message in both search and
ordinary exploration. The 18 cases cover 12 underlying question
positions. We selected the six cases where the reserve also lacked the
labeled session after testing the other two groups.

Use the question verbatim for `memory_search`. Give the reader the
question, call and result. Ask it to answer if the evidence suffices or
choose a tool and its arguments. Keep the two sets of instructions
separate. Run the chosen actions and check the message ID, user role
and exact text in the next response. We checked the same responses
with the plugin in isolated OpenCode 2.6.7 and 2.7.0 hosts.

To isolate the [choice of replacement](#replacing-a-hidden-result),
build a control from the [same revision](https://github.com/angristan/harkback/commit/fcc145397c55531a6eb9c152b5fe1ec96735394c)
without the three-line `if corroborate && unseen_reply` block in
`app/library.blood`. This leaves the next retained candidate as the
reserve. Pass this CLI as `--baseline`. `replacements` compares only
filterable pages with identical ranked hits, including citations.
`comparable` counts those pages. `changedChoice` counts changes to the
replacement collection or source, including a change between an empty
slot and a filled one. The report omits source IDs and excerpts.

```sh
h=/path/to/engine-with-reserve/harkback
control=/path/to/ordinary-reserve/harkback
ko=/path/to/train.jsonl
cn=/path/to/results.jsonl
for w in 1:1 1:8; do
  for seed in a b c; do
    for questions in original "$ko" "$cn"; do
      set --
      if [ "$questions" != original ]; then set -- --questions "$questions"; fi
      bun bench/earlier.ts "$h" longmemeval "$long" --encoder "$encoder" \
        --weights "$w" --baseline "$control" --collections 8 \
        --partition-seed "$seed" --verify-reads "$@"
    done
  done
done
```

For the LoCoMo replacement test, pass `--baseline "$control"` and
`--collections 8` to the LoCoMo command above. Run the four combinations
of English and Chinese questions and histories with each encoder and
weight, once with `--pool` and once without it. Keep the default seed.

### Comparing languages and search modes

To compare languages on one engine, replace `--baseline "$old"` with
`--compare-original` and pass `--questions FILE`. Here `baseline`
means English questions, `current` means translated questions, and
`gains` counts successes unique to `current`. Reverse gains and losses
when switching **to** English. `byHistory` gives net changes in dataset
order. `changedSources` counts changes to ordered source IDs;
`changedPrimary` also detects scores and excerpt changes outside
`earlier_user`.

For the [cosine comparison](semantic.ts), run the same probes through
the semantic CLI and the hybrid daemon at both weights. This driver
passes public or fictional questions in CLI arguments. It prints only
aggregate scores.

```sh
bun bench/semantic.ts "$h" "$encoder" development
bun bench/semantic.ts "$h" "$encoder" notes "$notes"
bun bench/semantic.ts "$h" "$encoder" clef Gold_Standard_2009.xml Gold_Standard_2010.xml
bun bench/semantic.ts "$h" "$encoder" mixed Gold_Standard_2009.xml
bun bench/semantic.ts "$h" "$encoder" locomo "$loc" --histories "$zh"
bun bench/semantic.ts "$h" "$encoder" longmemeval "$long"
```
