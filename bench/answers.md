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

## Run the comparison

The [protocol](https://github.com/angristan/harkback/commit/bba994f20928744310b6a4ed02ed85a4944ca1b0)
precedes the independent results. Use the engine above and a
[local encoder](../docs/search.md#embedding-profiles). Set `h` to the
absolute CLI path. Replace `9932` with your port or `@profile.json`.
Use the linked data files: `ru` and `en` point to `data_locomo_format.json`
and `data_locomo_format_en.json` in RUMBA, `friends` to `friendsqa_tst.json`
and `loc` to the [original LoCoMo-10 file](selection.md#evidence-retrieval).
The [loaders](answer-data.ts) check the file contents.

```bash
umask 077
work=$(mktemp -d)
for lang in ru en; do
  bun bench/answers.ts "$h" 9932 "$lang" "$ru" "$en" --save "$work/$lang.positions"
  bun bench/answers.ts "$h" 9932 "$lang" "$ru" "$en" --weights 1:8
done
bun bench/answers.ts "$h" 9932 friends "$friends"
bun bench/answers.ts "$h" 9932 locomo "$loc" --save "$work/locomo.positions"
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

For a separate diagnostic, add `--retry-rejected` to the `1:1` runs.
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

The outcome file contains positions and scores. Delete the private
directory after checking the results.
