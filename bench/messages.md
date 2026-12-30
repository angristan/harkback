# Which missing messages fit in 1,536 bytes?

**We kept exploration unchanged.** On English LongMemEval-S, adding
carefully chosen messages to the same five hits raised complete evidence
sets from **145 to 173** out of 205. Ordering by position reached 168.
Passage cosine alone also reached 173, did better on LoCoMo and needed
no new document vectors. Simple controls won on assistant-only questions.

We measured [complete messages on exploration pages](reading.md#what-counts-as-evidence)
in two offline studies. The main runs covered 11,843 cases, including
44 rejected queries. Translations and layouts reuse questions. We didn't
grade answers or change automatic recall or response formats.

## Where did the gains come from?

Of the 60 incomplete English evaluation results, 13 lacked a required
source. Of the other **47**, one needed more than the byte allowance.
Seven had enough labeled text within budget but needed messages outside
the candidate pool. Our rule recovered 28 of the 39 remaining sets.

The missing text was earlier than the winning passage in 28 cases,
later in 15, mixed in three and part of a message already visible in one.
When a source's first message was missing, the positional rule completed
21 of 26 sets and our rule completed 17. On the other 21 questions, our
rule completed 11 and position completed two.

Each column adds to the unchanged exploration page. **Selected** and
**position** were chosen on development. **Opening** and **nearest**
consider one source at a time. **Passage** and **message** rank by
cosine alone. The table gives totals, including rejected queries as misses.

| LongMemEval-S | Explore | Selected | Position | Opening | Nearest | Passage | Message |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| English development, 214 | 157 | 188 | 184 | 181 | 173 | 185 | 186 |
| English evaluation, 205 | 145 | 173 | 168 | 165 | 157 | 173 | 175 |
| [Less overlap](sessions.md#how-much-text-do-the-splits-share), 147 | 108 | 130 | 123 | 126 | 118 | 128 | 128 |
| Chinese evaluation, 205 | 138 | 169 | 167 | 164 | 151 | 166 | 166 |
| Korean evaluation, 205 | 122 | 154 | 154 | 146 | 133 | 163 | 163 |
| Hebrew evaluation, 13 | 4 | 7 | 4 | 9 | 7 | 7 | 7 |
| Assistant-only, English, 51 | 38 | 44 | 44 | 46 | 47 | 43 | 43 |

Against position, the selected rule gained ten and lost five in English
evaluation (+2.44 percentage points, 95% grouped interval −0.99 to +6.31,
*p* = 0.302). Against passage cosine it gained three and lost three.
On the smaller overlap check it gained nine and lost two against
position (+4.76 points, +0.68 to +9.40, *p* = 0.065).

Scoring **both roles** on the 205 questions gave 144 → 173 with the
selected rule. Adding the 51 assistant-only questions gave 182 → 217
of 256, and including development gave 337 → 404 of 470. Only three of
470 questions had labels on both sides; the rule recovered two. Eleven
assistant-only questions had labeled text in development distractors.
On assistant-only questions the rule lost three to nearest (−5.88 points),
failing our [acceptance criterion](#how-we-chose-messages).

### LoCoMo

Each row reuses the same 1,297 questions. Here the numbers are **newly
complete sets**, with separate histories first and pooled histories second.

| Question → history | Selected | Position | Opening | Nearest | Passage | Message |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| English → English | 41 / 40 | 18 / 11 | 14 / 12 | 26 / 28 | 49 / 46 | 49 / 48 |
| Chinese → English | 50 / 34 | 19 / 14 | 20 / 16 | 37 / 33 | 63 / 55 | 52 / 46 |
| English → Chinese | 46 / 40 | 13 / 10 | 19 / 19 | 34 / 34 | 57 / 46 | 46 / 38 |
| Chinese → Chinese | 45 / 40 | 21 / 20 | 28 / 25 | 42 / 41 | 58 / 55 | 48 / 45 |

English rose from 762 to 803 separately and 753 to 793 pooled.
Against position, the rule gained 30 and lost seven across separate
histories (+1.77 points, +0.77 to +3.23). Pooled, it gained 31 and
lost two (+2.24 points, +1.22 to +3.54). Seven and eight histories
improved respectively. Dropping exact repeats left net gains of 22 and 28.
Against nearest, five histories improved in each layout.

The gains also held with fewer candidates. Applying the same
score to the position-only pool recovered 46 / 44 sets. The unrestricted
closest-first control recovered 27 / 28. With seeds `a` and `b` and
weights `1:1` and `1:8`, passage cosine beat the selected rule in all
eight English LoCoMo runs. Across those four settings on LongMemEval,
the selected rule gained 27–28, position 22–24 and passage cosine 27–28.

## What did the extra text cost?

On English evaluation, 42 of 754 added messages carried a missing label.
The rule used 296,028 extra JSON bytes (1,444 per question), including
210,890 on pages already complete. On separate English LoCoMo histories
only **66 of 8,732** additions carried a missing label. Other messages
could still help a reader.

Capping position at the bytes the selected rule used on each question
left the selected rule five sets ahead. Reversing the cap left it four
ahead. Giving opening the selected rule's sources and capping both bytes
and messages per source recovered **29 vs 28**, spending 262,024 bytes.
Opening used fewer bytes on 133 questions and fewer messages on 18.
This comparison shares the selected rule's source choices.

| Newly complete sets | 768 bytes | 1,536 bytes | 3,072 bytes | At most two | Reuse repeats | Random order |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| English evaluation | 22 | 28 | 28 | 22 | 24 | 8.07 |
| LoCoMo separate | 19 | 41 | 64 | 13 | 21 | 12.71 |
| LoCoMo pooled | 17 | 40 | 64 | 13 | 18 | 12.34 |

The last three controls use at most 1,536 bytes. Reusing the space from
[duplicate passages](multilingual.md#how-much-does-one-more-read-help)
is hypothetical. For random order, we shuffled the bounded pool 256
times per question and averaged the gains after packing.

On 56 [fictional questions](multilingual.md#fictional-conversations)
without a target, the selected rule still added 347 messages and 59,139
bytes. Across both seeds and weights, the unchanged engine kept all 322
target sources in the top five and all 16 identifiers first. Repeating
automatic suggestions before and after the offline calculation gave
identical results for all 378 questions in each run.

## Does embedding each message help?

We held the candidates and query vectors fixed. For each short message
we replaced its passage cosine with its own cosine, using the same
512-dimensional `i8` document format. On English evaluation this gained three
and lost one (+0.98 points, −0.97 to +2.96, *p* = 0.625). In the eight
cases where a missing short message shared a passage with another message,
the count rose from three to five. In the 85 such cases on separate
English LoCoMo it rose from 46 to 47. On Chinese questions about those
English histories the overall count fell by eleven.

Indexing both speakers' messages up to 1,536 UTF-8 bytes would add
**76,040 distinct encoder inputs** to 211,574 indexed passage inputs.
We counted all 470 LongMemEval-S histories and the eight LoCoMo
histories in both English and Chinese. The increases were 66,356,
4,844 and 4,840 respectively. This assumes we reuse identical inputs
across histories and translations.

Only 13,577 new inputs were needed for the bounded candidates across
all questions. We encoded 15,515 in total to cover the unrestricted
pool as well. Longer messages kept their passage scores. The extra
cost and inconsistent gains give us little reason to add message vectors.

## How we chose messages

We used the [same engine and encoder](reading.md#what-counts-as-evidence),
eight collections, seed `a` and `1:8` weights. We kept the original
hybrid exploration page intact, excluding the reserve. Each candidate
adds one whole message or all the pieces needed to finish one.

The allowance is **1,536 bytes across all five hits** per question,
even on complete pages. In score order, take each candidate that fits
the remaining budget. Break ties by source rank, then message position.
Show the additions in source order. Charge the growth in compact UTF-8
JSON: 15 bytes per affected hit for the `additional` array, plus each
piece's serialized length and one byte for a separator. Each piece
contains the passage `ordinal`, its single citation in `parts` and
the escaped fragment in `text`.

The scores use no labels, speaker features or question types. A
translated question is scored without its original wording.

For each source, take the first two message positions and up to two
messages with unseen text on either side of every visible message.
This is the position-only pool. Add messages with unseen pieces in
the two highest-cosine passages that have any text left to show.
This limits how many messages we rank. Finding those passages offline
still requires scanning the source.

We compared 16 query-based orderings in that pool and 18 positional
or length orderings in the position-only pool or across all messages.
For each family we maximized the sum of newly complete sets on English,
Chinese and Korean development questions. We broke ties by English
gains, total newly complete labeled messages, lower total cost, then
declaration order. The three languages cover the same 214 questions.
We froze both choices before comparing them on evaluation.

- `selected` sums four terms: the best cosine of a passage containing
  an unseen piece, query-term coverage, the source score and
  `1 / (1 + distance to the nearer end of the source)` in messages.
  Scale cosine and source score separately to [0, 1] over that question's
  candidates, mapping a constant to zero.
- For coverage, take distinct runs of Unicode alphabetic characters
  or numbers with simple lowercasing. Give a term found in `df` of `N`
  candidates weight `ln((N + 0.5) / (df + 0.5))`. Sum the weights of
  matching query terms in the unseen text. Divide by the total for query
  terms found in any candidate, with a minimum denominator of one.
- `position` sorts the position-only pool by message index, then source
  rank. This changes both pool and ordering. The second source's first
  message comes before the first source's second message.
- `opening` and `nearest` exhaust each source in rank order, considering
  all remaining messages chronologically or by distance to visible text.

On development, `selected` gained 124 (31, 48, 45) and `position`
gained 113 (27, 47, 39) complete sets. Before evaluation we required:

- At least five more English completions than both the positional winner
  and the stronger of opening and nearest, with no reversal when capping
  each method at the other's actual cost.
- Net gains on both English LoCoMo layouts, with gains in at least five
  histories in each.
- No loss over one percentage point against those controls on translated
  or assistant-bearing groups of at least 50 questions.

Earlier work had already used these public evaluation questions.
A default change would also need positive grouped uncertainty bounds,
independent validation, blinded reader tests and timing checks.

## Check the paired outcomes

The [numeric results](results/evidence.json) let you check the comparisons
without an encoder. The [read comparison](reading.md) runs end to end.
For the offline selectors the file starts **after selection**. It contains
no prompts, message text, embeddings or capture code. It lets you rescore
the paired outcomes. Recreating the candidate lists and their ordering
requires implementing the methods above.

Keys identify the histories and split before `/` and the question language
after it. `loc` and `pool` use separate and pooled LoCoMo histories. A `zh`
suffix before `/` means translated histories. LongMemEval's `dev` and `test`
use user labels. `-all` scores all labels on those same questions, `-mixed`
keeps only questions with labels on both sides, and `roles` contains the
additional assistant-only questions. `longmemeval.groups` lists only
non-singleton groups. For `unseen`, filter the test lists by the positions
in `longmemeval.unseen` and use the totals under `unseen[language]`.
Intersect with `longmemeval.hebrew` for the smaller Hebrew subset.
`locomo.repeats` lists positions to drop when counting identical
questions just once per history.

Each `added` list gives the zero-based positions where a method completed a
previously incomplete set. Positions refer to the original LongMemEval-S
file, or the 1,297 eligible LoCoMo questions in history order. Add the list
length to `explore` for the total. `bytes` counts the extra serialized
bytes over all questions before any savings. `selected` also gives
message and text totals. These aggregates cannot verify individual
page budgets.

`sources` counts questions where all required sources came back.
The difference `sources − explore` counts the sets that more text from
those sources could complete. `fit` counts how many would fit with
perfect choices. `pool` further requires every missing message to be
a candidate.

`afterSearch` gives the initial count, totals, action costs and ceilings
from the [read comparison](reading.md). `startOnly` and `exploreOnly`
list the two sets of disagreements; `expanded` includes the reserve.

`missing` describes all `sources − explore` questions:

- `before`, `after`, `same` and `mixed` partition them by the position
  of the missing messages relative to the primary passage in each source.
  `same` covers unfinished messages inside the passage.
- `beforeAll` and `afterAll` require every missing message to fall
  outside the entire visible range in its own source.
- `someFirst` means at least one missing message is the first in its
  source. `top` means the highest-ranked source alone contains every
  missing message. Other required messages may already be visible elsewhere.
- `shared` means a fully unseen labeled message of at most 1,536 UTF-8 bytes
  shared an indexed passage with another message. `long` means some
  missing message was partially visible or exceeded 1,536 bytes.

Additional keys in `added`:

- `cosine`, `coverage` and `both` use passage cosine, term coverage or
  scaled cosine plus coverage. `message` replaces passage cosine with
  message cosine for messages up to 1,536 UTF-8 bytes. Longer messages
  keep the passage score. `BySource` puts source rank first, and `all`
  expands the pool to every remaining message. `selectedPositionPool`
  applies the selected scoring rule to the position-only pool. Changing
  the pool also changes the scaling and term weights.
- `byPosition`, `byDistance` and `shortest` order all messages across
  sources by position, distance to visible text or serialized size
  before the shared per-source field charge.
- `positionAtCost` caps `position` at the bytes `selected` actually
  spent on each question. `selectedAtCost` reverses the comparison.
  `openingWithinSource` and `nearestWithinSource` cap each source at
  the count and bytes `selected` spent there. Caps can go unspent.
- `small`, `large` and `two` rerun `selected` with 768 bytes, 3,072
  bytes or up to two messages within 1,536 bytes. `saved` caps that
  allowance at the [estimated savings from exact repeats](multilingual.md#how-much-does-one-more-read-help).
- `readContext`, `readAfter`, `readStart` and `readTwo` are the actual
  [first-page reads](reading.md) after exploration. They have no
  selector budget. See `--followups` for their costs.

`checks` gives **aggregate** sensitivities, without per-question choices:

- `partitions` and `fictional` use `seed/weights` for eight collections.
  `partitions` gives the initial source and exploration counts, then
  newly complete sets for each ordering.
- In `controls`, divide `shuffleGains` by `shuffles` for the random-order
  result. `openingFewerBytes` and `openingFewerMessages` count questions
  where `openingWithinSource` used less than its allowance.
- `inputs` counts distinct document inputs for indexed passages and
  the additions for all short messages (`eager`), the bounded pool
  (`bounded`) or all candidates (`allCandidates`).
- `oneSession` and `single` cover the [read comparison](reading.md).

Use the [paired scorer](paired.ts) from the checkout. It resamples whole
groups with replacement, dividing each net change by the number of
questions in that draw. The 95% interval uses the 2.5th and 97.5th
percentiles of the full bootstrap distribution. For the two-sided
*p* value, flip the sign of each group's net change independently and
count totals at least as large in absolute value. The procedures can
disagree. These comparisons are exploratory, without multiplicity
correction. The 205 questions form 198 groups connected by identical
labeled user messages, with singletons for unlinked questions. These
groups can still [share other text](sessions.md#how-much-text-do-the-splits-share).
LoCoMo has eight histories.

```sh
bun -e '
  import { paired } from "./bench/paired"
  const { longmemeval: long, locomo: loc, runs } = await Bun.file("bench/results/evidence.json").json()
  const linked = new Map(long.groups.flatMap(g => g.map(i => [i, g[0]])))
  const histories = loc.sizes.flatMap((n, i) => Array(n).fill(i))
  for (const name of ["test/en", "loc/en", "pool/en"]) {
    const { added, afterSearch } = runs[name]
    const dialogue = name !== "test/en"
    const ids = dialogue ? [...histories.keys()] : long.test
    const group = i => dialogue ? histories[i] : linked.get(i) ?? i
    const groups = [...Map.groupBy(ids, group).values()]
    console.log(name, {
      position: paired(groups, added.selected, added.position),
      passage: paired(groups, added.selected, added.cosine),
      message: paired(groups, added.message, added.cosine),
      start: paired(groups, afterSearch.startOnly, afterSearch.exploreOnly),
    })
  }
'
```
