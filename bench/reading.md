# After search, should I read a source or explore the results?

**Read from the start** when you know which conversation to check and
the excerpt seems to start too late. [A contextual read](../docs/library.md#read-the-source)
starts at the cited message. **Explore** when you're unsure which
conversation matters or need pieces from several. It shows more of
up to five sources at once.

On English LongMemEval-S, reading the first source from the start and
exploring were almost tied: **146 vs 145** complete evidence sets in
205 questions. The read cost 7,655 extra JSON bytes per question on
average, versus 19,890 for exploration. On separate LoCoMo histories,
exploration led **762 vs 699** at 9,222 vs 3,144 bytes.

## What did one more action recover?

Each count includes the evidence from the initial hybrid search.
**Context**, **later users** and **start** read one page from the top
source. **Explore** repeats the query with more context. The last two
columns check the optional sixth source and two separate reads.

| Questions, English histories | Search | + context | + later users | + start | + explore | + explore with reserve | + two starts |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| LongMemEval development, 214 | 131 | 136 | 143 | 155 | 157 | 157 | 180 |
| Evaluation, 205 | 127 | 136 | 140 | 146 | 145 | 145 | 161 |
| [Less overlap](sessions.md#how-much-text-do-the-splits-share), 147 | 94 | 102 | 105 | 111 | 108 | 108 | 121 |
| Evaluation in Chinese, 205 | 96 | 105 | 107 | 129 | 138 | 139 | 155 |
| Evaluation in Korean, 205 | 79 | 89 | 95 | 114 | 122 | 123 | 143 |
| Evaluation in Hebrew, 13 | 2 | 4 | 6 | 9 | 4 | 4 | 10 |
| Assistant-only, 51 | 28 | 44 | 28 | 47 | 38 | 38 | 47 |
| Evaluation + assistant-only, both roles, 256 | 154 | 180 | 167 | 193 | 182 | 182 | 208 |
| All roles, 470 | 283 | 316 | 308 | 347 | 337 | 337 | 387 |
| LoCoMo separate, 1,297 | 576 | 638 | 654 | 699 | 762 | 803 | 739 |
| LoCoMo pooled, 1,297 | 573 | 642 | 654 | 693 | 753 | 778 | 721 |
| Separate, Chinese questions, 1,297 | 330 | 408 | 404 | 480 | 610 | 649 | 536 |
| Pooled, Chinese questions, 1,297 | 308 | 382 | 379 | 448 | 558 | 584 | 494 |

The near tie on English evaluation hides **17** questions completed only by
reading from the start and **16** only by exploring. The paired difference
was +0.49 percentage points (95% grouped interval −4.93 to +5.91).
On assistant-only questions the read gained ten and lost one. A later-user
read can never supply an assistant reply.

On separate English LoCoMo histories the read gained 22 and lost 85
(−4.86 points, −6.48 to −3.34). Pooled, it gained 23 and lost 83
(−4.63 points, −6.16 to −2.88). Exploration won in all eight histories
in both layouts. See the [paired outcomes and method](messages.md#check-the-paired-outcomes).

## How much does choosing the source matter?

On separate English LoCoMo histories, **51 of exploration's 63 net
gains** came from questions that needed just one session. We split
those questions by where the required session [ranked](rankings.md)
at `1:8` with eight collections:

| One session needed | Questions | Search | + start | + explore | Start only | Explore only |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Ranked first | 485 | 339 | 456 | 457 | 20 | 21 |
| Elsewhere or missing | 527 | 215 | 215 | 265 | 0 | 50 |

When the first hit was right, the two actions nearly tied. When it
was wrong, reading that source couldn't help. This breakdown uses
labels after the fact. A reader still has to judge which hit to trust.

How far could a single read go with perfect choices? For these ceilings
we let the labels choose a source or filter for each question. We include
already complete questions and consider only the first pages tested.

| English after search | Best filter on first hit | Start of best hit | Best hit and filter | Explore |
| --- | ---: | ---: | ---: | ---: |
| LongMemEval evaluation | 150 | 170 | 178 | 145 |
| LoCoMo separate | 718 | 783 | 810 | 762 |
| LoCoMo pooled | 717 | 771 | 800 | 753 |

Even perfect filter choice on the first LoCoMo hit fell short of
exploration. After exploration, 90 questions in the separate layout
still lacked text despite having all the right sources. **58 of 90**
needed text below rank one. Reading the first source with the best
filter could raise 762 to 790. Letting the labels choose the source
too reached 835. On LongMemEval the corresponding counts were
145, 165 and 185.

### With a single collection

These are English results at the [library default](../docs/search.md#how-results-are-ordered)
of `1:1` and the benchmark setting of `1:8`.

| After search | Start `1:1` | Explore `1:1` | Start `1:8` | Explore `1:8` |
| --- | ---: | ---: | ---: | ---: |
| LongMemEval evaluation | 144 | 145 | 146 | 144 |
| LoCoMo separate | 823 | 879 | 704 | 756 |
| LoCoMo pooled | 775 | 837 | 666 | 729 |

In the pooled `1:1` run, search retained one 294-byte `earlier_user`
message missing from exploration. That raised 836 to 837. Keeping both
pages matters even when their ranked sources agree.

For the next step, see [reads after exploration](multilingual.md#how-much-does-one-more-read-help)
and the [fixed-budget message experiment](messages.md).

## What counts as evidence?

A question counts once when the reader can see **every byte of every
labeled message**. We check the source, speaker, message ID, text and
UTF-8 offsets, then merge overlapping ranges. Seeing a message ID on
a fragment can still leave some text missing. An unparseable query
scores zero; an encoder failure or invalid citation stops the replay.
These counts measure what a reader could see. The [blinded reader
pilot](reader-results.md) checks answer quality and citation support
separately.

We used the [published engine](https://github.com/angristan/harkback/tree/28460166c795f7c649f5addbd28453bcb400024c),
[EmbeddingGemma 2](multilingual.md#encoders), eight collections, seed
`a` and keyword-to-vector weights `1:8` unless specified. Both speakers
were indexed.
LongMemEval-S uses [grouped user labels](sessions.md#how-much-text-do-the-splits-share)
by default. LoCoMo uses [the original labels](multilingual.md#locomo)
for both speakers in eight histories. The same 1,297 questions, including
11 repeats, were run separately per history and in one shared pool.
The layouts and translations reuse questions.

After search we keep up to five hits. Exploring repeats the query
and retains both pages, excluding the reserve unless indicated.
Each single read uses the top source and stops after the first page
(up to 16 fragments and 8,192 text bytes).
`context` and `after` use the first message of `earlier_user` when
available, otherwise the first message of the winning passage.
`context` starts there and includes up to one more exchange.
`after` skips to later user messages. `start` reads from the beginning
without a filter. The two-source control uses `start` twice.

Costs are compact UTF-8 JSON bytes for the extra response, including
citations, without socket framing or the client wrapper. A rejected
question costs zero bytes. Exploration uses another query embedding.
A read uses none. The benchmark holds the index fixed. A later live
read checks the current revision and can require a fresh search.

## Run the read comparison

[Build the CLI](../docs/build.md#build-the-cli), start a
[local encoder](../docs/search.md#embedding-profiles) and obtain the
[pinned files](multilingual.md#datasets). Run from the repository root.
Set `long` and `loc` to the cleaned LongMemEval-S and LoCoMo-10 JSON
paths. Use an absolute path for `h`. Replace `9932` with your port or
`@profile.json`.

```bash
h=$(nix-build --no-out-link)/bin/harkback
flags=(--encoder 9932 --weights 1:8 --collections 8 --partition-seed a --followups)
bun bench/earlier.ts "$h" longmemeval "$long" --fold test "${flags[@]}"
bun bench/earlier.ts "$h" locomo "$loc" "${flags[@]}"
bun bench/earlier.ts "$h" locomo "$loc" --pool "${flags[@]}"
```

Use `--fold test-unseen` for the [overlap check](sessions.md#how-much-text-do-the-splits-share).
For translated questions, pass `--questions FILE --compare-original`.
Use `--histories FILE` for Chinese LoCoMo histories. For a single
collection omit `--collections` and `--partition-seed`. Pass weights
explicitly.

Replace `--fold test` with `--all-roles` for all 470 questions. The
CLI doesn't combine these flags. In the [numeric results](results/evidence.json),
use `runs["roles/en"].afterSearch` for the 51 assistant-only questions.
Add `initial` and each `complete` count to the corresponding values in
`runs["test-all/en"].afterSearch` for the 256-question comparison.
`checks.oneSession` splits the 1,012 single-session questions by whether
the required hit ranked first. In `checks.single`, the one-collection
runs, `explore` counts exploration alone, `combined` retains search too,
and `retainedLabelBytes` measures the difference in visible labeled text.

Read `current["find-hybrid"].wholeAll` for initial search.
`current["explore-hybrid"]` reports `wholeAll` for exploration,
`combinedWholeAll` for both pages and `hitsBytes` for exploration
without the reserve. For multiple collections `expandedWholeAll`
includes the reserve on the exploration page alone. In these runs with
eight collections, search added no labeled bytes to that page.
Under `followups.current`, each group names its comparison in
`reference` and gives the count in `referenceCount`.

| Group | Evidence kept before the read | Compare the result with |
| --- | --- | --- |
| `search` | Search | Search + exploration |
| `explore` | Exploration | Exploration |
| `combined` | Search + exploration | Search + exploration |

`combined` uses exploration anchors even if search returned a different
`earlier_user`. Under `actions`, `context`, `after` and `start` read one
source. `two` reads the first page of each of the top two. `added` counts
newly complete sets over the kept evidence. `gains` and `losses`
compare with the reference, so a read can improve search and still
lose to exploration. `byHistory` gives net changes for each LoCoMo
history in file order. `addedLabelBytes` counts previously unseen
bytes of labeled messages. `reads`, `bytes` and `p95Bytes` charge
the reads alone, including both pages for `two`. A cache avoids
repeating identical reads within a fixed index. Every use pays the
full response cost. With paired runs, `followups.baseline` gives the
same breakdown for the other run.

Three **ceilings** let the labels choose a single read separately on each
question. `firstSourceCeiling` picks the filter on the first hit.
`anyStartCeiling` picks a hit and reads it from the start.
`anySourceCeiling` picks both the hit and the filter. They include
already complete questions. They never join two reads. The benchmark
skips lower hits with no labels when computing these bounds. The measured
actions always use their specified ranks, without looking at labels.
