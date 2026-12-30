# Do extra excerpts help a reader answer?

A conversation in the top five can still hide the message a reader needs.
On [LoCoMo](rankings.md), search found all required sessions for 973
questions but showed every labeled message for only 670. Keeping search
and exploring the same hits raised that to 879. Does a reader use the
new evidence? Can the extra text also hurt?

## Comparison

Freeze the [engine](https://github.com/angristan/harkback/tree/598eeb29d701d343c7e43c0757fb0271d18ad061)
and [EmbeddingGemma 2](multilingual.md#encoders) at 512 dimensions, `i8`,
one collection per history and the default `1:1` keyword-to-vector
weights. Compare **search** with **search + exploration**. Keep up to
five hybrid hits in the same order, excluding the reserve. Stop on a
changed ranking, an invalid citation or a service error. Count a rejected
query as a miss. As a third option, measure what the first
[read from the start](reading.md) of the top hit makes visible.

Count each visible UTF-8 byte once per message. Merge overlapping and
adjacent fragments, preserving gaps. Show the reader the speaker, session
and turn positions and the visible text, in source rank and then turn
order. Omit dates, image captions, scores and method names. Measure
unique text bytes separately from the cost of the extra JSON response.

## Independent checks

We inspected file structure, alignment and reference formats before
choosing these checks. Neither corpus informed Harkback's ranking.

- **[RUMBA](https://arxiv.org/abs/2607.21447)**: the
  [Russian and English files](https://github.com/ai-forever/RUMBA/tree/da9cf5baf5ccc43ec098d00df2355e07b2964372/evaluation/data)
  describe the same 85 histories. Keep both speakers and only sessions
  dated at or before the question. Of 1,543 pairs, omit one with different
  session labels (zero-based history 31, question 14). Separate the 154
  abstention questions. On the other 1,388, count how often all labeled
  sessions rank in the first five. The release labels sessions, so also
  check whether the exact reference occurs inside one visible message
  in a labeled session. Use the reference in the history's language
  and report how often it occurs there even with the whole text. This
  is a case-sensitive substring check; reasoning and paraphrases can escape it.
  Run both question languages on each history language. Repeat at `1:8`
  to check sensitivity to the weights.
- **[FriendsQA](https://aclanthology.org/W19-5923/)**: use all 1,201
  questions in the [pinned `friendsqa_tst.json`](https://github.com/emorynlp/FriendsQA/blob/9ce6c98a6acf13c87d96b6811e4409b5de43bdfe/dat/friendsqa_tst.json).
  The file contains 113 scenes from episodes 21–22 across four seasons.
  The [README](https://github.com/emorynlp/FriendsQA/blob/9ce6c98a6acf13c87d96b6811e4409b5de43bdfe/README.md#statistics)
  calls those episodes development. Use the file as an external span
  check. Give each episode its own index, each scene a source and each
  utterance a user message with the speaker names joined by `, ` and
  followed by `: ` and the original utterance. Count any
  fully visible annotated answer span, including speaker answers.
  Check the original questions separately from the paraphrases.
- **LoCoMo**: reproduce the [published English comparison](rankings.md)
  on the eight previously studied histories. Require all labeled messages
  in full. Keep these results separate from the independent checks.

## Blinded answer pilot

The primary sample comprises **32 RUMBA histories**, one answerable
atemporal question per history, chosen before retrieval. Use Russian
for 16 and English for 16, always with the history in the same language.
Draw eight abstention controls in other histories, four per language.
Repeat one input for each of the first eight primary questions to
measure reader variation: search, expanded, expanded, search, twice.

Use two separate diagnostic samples:

- Up to six more RUMBA histories per language where only expansion
  exposes the literal reference in a labeled session. Require an
  answerable atemporal question and no exact reference in the question
  or in any message fragment on the search page.
- Up to two distinct category 4 questions per LoCoMo history: one where
  exploration completes the labels and one already complete on search.

Use zero-based history and question positions in the original files
(histories 2–9 for LoCoMo). For each draw, sort by the SHA-256 digest of
compact JSON `["reader-v1", draw, history, question]`, omitting the question
for history draws. Use `natural`, `abstain`, then `gap` for RUMBA, skipping
used histories. Alternate languages starting with Russian, taking the
first eligible history and then its first eligible question in hash order.
For LoCoMo use `gained` and `complete` within each history. Keep the
first eligible occurrence of identical wording within each history and
draw. Never reuse a LoCoMo question across the two draws.
Report shortfalls. Never replace a question because of a reader's answer.

Use fresh, stateless GPT-6.3 Astra Fast calls with fixed instructions. Mix the
two conditions across batches. Never show two versions of a question
or two items from the same history together. Request a short answer
with supporting line IDs, or an empty answer. Hide references, evidence
labels and other responses. Input length can still reveal the condition.

**Primary outcome: correct and supported.** Grade meaning against the
reference without seeing excerpts. In a separate call, check whether
the cited visible lines support every material claim without showing the
reference. Accept equivalent wording, require all requested items and
reject unsupported additions. An abstention on an answerable question,
uncertain judgment or invalid citation cannot pass. Reuse identical
grading inputs. Report [normalized exact match and token F1](reader.ts)
as secondary checks. For expanded-only
wins, recheck support after removing the newly visible parts of the
citations. This checks only the lines the reader chose to cite.

Report paired gains and losses with [grouped intervals](messages.md#check-the-paired-outcomes)
by history. Require the lower 95% bound on the primary sample to exceed
five percentage points before calling an improvement material. Keep
controls and diagnostics out of that estimate. These probes test one
reader given fixed excerpts. They do not measure whether an agent would
decide to explore, or whether automatic recall should trigger.

## Check the published numbers

The [results](reader-results.md) use the protocol above. Run these
checks from the repository root with Bun. They need no encoder or model.

The [reader outcomes](results/reader.json) contain question positions
and scores. `before` and `after` describe label visibility. `valid`
means the reader supplied an answer and cited only visible IDs, with at
least one citation. `pass` requires both meaning and support, except
on the abstention controls. `retained` records support after removing
newly visible text: `empty` means no cited fragments remained. The
summary keeps each draw separate and excludes repeat calls.

```bash
bun bench/answer-pilot.ts summarize bench/results/reader.json
```

For each answer that passed only after exploration, the
[citation positions](results/citations.json) give the visible parts of
the lines it cited. Join on `dataset`, `history` and `index`. Source
rank, session and turn start at one. Ranges are zero-based UTF-8 byte
offsets within the turn, with the end excluded. `start` and `expanded`
both include search. In a separate check after grading, we asked if
every `expanded` range fit inside a `start` range on the same line.
The reader never saw the `start` alternative. To count the cases
where opening the first hit would have shown every cited byte:

```bash
bun -e '
  const rows = await Bun.file("bench/results/reader.json").json()
  const wins = await Bun.file("bench/results/citations.json").json()
  const covers = line => line.expanded.every(([a, b]) =>
    line.start.some(([lo, hi]) => lo <= a && b <= hi))
  for (const [draw, group] of Map.groupBy(rows, r => r.draw)) {
    const gains = group.filter(r => r.retained)
    if (!gains.length) continue
    const covered = gains.filter(r => wins.find(w => w.dataset === r.dataset &&
      w.history === r.history && w.index === r.index).lines.every(covers))
    console.log(draw, covered.length, "of", gains.length)
  }
'
```

In the [retrieval results](results/answers.json), `runs` holds the
[reports below](#run-the-comparison) without individual cases.
`bothWeights` gives `[history, all, expanded]` counts where **both**
weights succeeded. The command prints exploration versus reading at
`1:1`, then `1:8` versus `1:1` for complete sources and for visibility
after exploration. Replace `en local` with `ru cross`, `friends local`
or `locomo local` to change the comparison.

```bash
bun -e '
  import { pairedCounts } from "./bench/paired"
  const { runs, bothWeights } = await Bun.file("bench/results/answers.json").json()
  const [dataset, mode] = Bun.argv.slice(1)
  const at = weights => runs.find(r => r.dataset === dataset && r.weights === weights)[mode].histories
  const a = at("1:1"), b = new Map(at("1:8").map(row => [row[0], row]))
  const overlap = new Map(bothWeights[dataset][mode].map(([h, ...counts]) => [h, counts]))
  console.log(pairedCounts(a.map(([, size, , , , , start, expanded, both]) =>
    ({ size, gains: expanded - both, losses: start - both }))))
  for (const [i, field] of [3, 7].entries()) {
    console.log(pairedCounts(a.map(row => {
      const [h, size] = row, shared = overlap.get(h)[i]
      return { size, gains: b.get(h)[field] - shared, losses: row[field] - shared }
    })))
  }
' en local
```

To rescore [RUMBA rankings](results/rumba.json), set `ru` and `en` to
the two [pinned files](#independent-checks). Each row begins with a
zero-based history and question index. The remaining columns follow
`methods` in `history language/question language/search mode` order.
Session positions start at one. Both languages share the same labels
after the exclusion above. For each method, the four-way total counts
pairs where **all four** searches found every labeled session. The next
count restricts that total to pairs that hybrid search accepted in both
languages. The two weights had identical rejections.

The final two lines compare manual retries with semantic search alone.
Only a rejection (`null`) triggers a retry. The calculation keeps empty
results (`[]`) and any accepted ranking for the other language.

```bash
bun -e '
  import assert from "node:assert/strict"
  import { rumba } from "./bench/answer-data"
  const [ru, en] = Bun.argv.slice(1)
  const { methods, rows } = await Bun.file("bench/results/rumba.json").json()
  const targets = new Map()
  for (const { history, probes } of await rumba(ru, en, "ru")) {
    for (const p of probes) {
      if (!p.category.startsWith("Abstention,")) targets.set(`${history}/${p.index}`, p.sources)
    }
  }
  const counts = methods.map(method => ({ method, first: 0, any: 0 }))
  const rejected = methods.map(() => new Set())
  const complete = methods.map(() => new Set()), accepted = new Set()
  for (const [h, i, ...ranks] of rows) {
    const key = `${h}/${i}`, gold = targets.get(key)
    assert(targets.delete(key) && ranks.length === counts.length)
    if (ranks.every((list, j) => !methods[j].endsWith("/1:1") || list !== null)) accepted.add(key)
    ranks.forEach((list, j) => {
      const found = (list ?? []).map(n => `session_${n}`), r = counts[j]
      if (list === null) rejected[j].add(key)
      r.first += Number(gold.includes(found[0]))
      r.any += Number(gold.some(s => found.includes(s)))
      if (gold.every(s => found.includes(s))) complete[j].add(key)
    })
  }
  assert.equal(targets.size, 0)
  console.table(counts.map((row, j) => ({
    ...row, rejected: rejected[j].size, all: complete[j].size,
  })))
  console.log("Accepted in both languages:", accepted.size)
  const groups = Map.groupBy(methods.keys(), j => methods[j].split("/")[2])
  const common = sets => sets.reduce((a, b) => a.intersection(b))
  for (const [mode, cols] of groups) {
    const shared = common(cols.map(j => complete[j]))
    console.log(mode, shared.size, "overall,", shared.intersection(accepted).size, "among accepted")
  }
  const semantic = common(groups.get("semantic").map(j => complete[j]))
  for (const mode of ["1:1", "1:8"]) {
    const cols = groups.get(mode)
    const retried = common(cols.map(j => {
      const k = methods.indexOf(methods[j].replace(mode, "semantic"))
      return complete[j].union(rejected[j].intersection(complete[k]))
    }))
    const retries = cols.reduce((n, j) => n + rejected[j].size, 0)
    const gains = retried.difference(semantic).size, losses = semantic.difference(retried).size
    console.log(mode, retries, "retries,", retried.size, "overall,",
      gains, "gains and", losses, "losses vs semantic")
  }
' "$ru" "$en"
```

## Run the comparison

The [protocol](https://github.com/angristan/harkback/commit/bba994f20928744310b6a4ed02ed85a4944ca1b0)
precedes the independent results. Use the engine above and a
[local encoder](../docs/search.md#embedding-profiles). Set `h` to the
absolute CLI path. Replace `9932` with your port or `@profile.json`.
Use the linked data files: `ru` and `en` point to `data_locomo_format.json`
and `data_locomo_format_en.json` in RUMBA, `friends` to `friendsqa_tst.json`
and `loc` to the [original LoCoMo-10 file](selection.md#evidence-retrieval).
The [loaders](answer-data.ts) check the file contents. The
[benchmark revision](https://github.com/angristan/harkback/tree/3ffe6f56eb94ecbbf2e6e4da0fcef4b58159b7b3/bench)
also runs keyword and semantic comparisons on the pinned public questions.
Omit `--baselines` to skip those extra searches.

```bash
umask 077
work=$(mktemp -d)
for lang in ru en; do
  bun bench/answers.ts "$h" 9932 "$lang" "$ru" "$en" --baselines --save "$work/$lang.positions"
  bun bench/answers.ts "$h" 9932 "$lang" "$ru" "$en" --weights 1:8
done
bun bench/answers.ts "$h" 9932 friends "$friends" --baselines
bun bench/answers.ts "$h" 9932 friends "$friends" --weights 1:8
bun bench/answers.ts "$h" 9932 locomo "$loc" --baselines --save "$work/locomo.positions"
bun bench/answers.ts "$h" 9932 locomo "$loc" --weights 1:8
```

`local` uses questions in the history language. `cross` switches only
the question. `all` counts complete source sets. `eligible` counts
questions with at least one target span. `partial` means some target
bytes were visible but the question failed the visibility rule.
`unique` and `repeated` count message bytes across the retained responses.
`cost` counts compact JSON bytes of the individual response, including
citations and any `literal` flag, excluding the reserve. A rejected
query costs zero. `histories` contains rows of
`[history, n, rejected, all, eligible, search, start, expanded, both]`;
the last four count visibility, with `both` the intersection of `start`
and `expanded`. `location` uses labels to split single-source hits by
rank. The reader never sees this split.

Add `--cases` to include one row per answerable question in `local.cases`
and, for RUMBA, `cross.cases`. Match runs on `(history, index)`, both
zero-based. `ranks` lists one-based session or scene positions in the
order returned. A rejection gives `null`, an empty result `[]`. The
remaining flags record complete source coverage (`all`), whether a
target span exists (`eligible`) and visibility after each action. These
rows describe the original hybrid search unless nested under `baselines`.

To limit the extra searches, replace `--baselines` with `--retry-rejected`.
On `invalid_query` only, replay the identical question by keyword and
with `--semantic`. The latter passes the public question on the CLI.
`afterRejection` counts each alternative separately, including the
evidence after reading or exploring its own results. The primary scores
and saved reader inputs still treat the original rejection as a miss.

To compare all three methods on the same index, use `--baselines`.
This includes `afterRejection` and runs the alternatives on accepted
questions too. `baselines.keyword` and `baselines.semantic` report the
same metrics for their own rankings, including `cases` when requested.
Only hybrid search uses the weights. These extra runs leave the reader
inputs unchanged.

### Run the blinded pilot

`--save` writes just positions for the pilot. The next steps create
private files with text. Keep them out of source control. The
[driver](answer-pilot.ts) prepares requests and scores responses. It
makes no model calls. For each row below, run the command, then process
the request files before moving on.

| `bun bench/answer-pilot.ts` arguments | Request → response in `$work` |
| --- | --- |
| `draw "$work" "$ru" "$en" "$loc"` | `read.json` → `answers.json` |
| `judge "$work"` | `meaning.json` → `correct.json`; `support.json` → `supported.json` |
| `check "$work"` | `retained.json` → `checked.json` |

Use the file's `instructions` as the system message. For each entry in
`tasks`, send its value alone as compact JSON in a fresh call without
tools. Save an object mapping the opaque task keys to the returned
objects. Use `{}` for an empty batch. Keep complete responses, including
abstentions and bad citations. Retry only missing or malformed responses.
The scorer checks the keys and reuses matching judgments. When removing
new evidence leaves no cited text, support fails without another call.

```bash
bun bench/answer-pilot.ts score "$work" > "$work/outcomes.json"
bun bench/answer-pilot.ts summarize "$work/outcomes.json"
```

The outcome file contains positions and scores. New model calls can
give different answers and grades. The published files let you rescore
the recorded decisions. Checking the underlying judgments requires the
original responses, which we don't publish. Delete the private directory
after checking the results.
