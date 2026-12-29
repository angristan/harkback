# When should an agent search?

A useful question after inspecting a document or trace is **which fact
from the user's past could change the next step?** If the evidence already
settles it, answer directly. Otherwise, search for the specific gap and
check the original statement for revisions.

On [12 new projects](#twelve-more-projects), that guidance cut unnecessary
lookups from twelve cases to one. A reader that already had similar
instructions finished eleven pairs with or without the extra paragraph.
Check your existing instructions before adding it.

## After inspection

We tried these [optional agent instructions](../examples/agent-instructions.md)
with a stateless reader. Across six fictional projects, the reader still
verified all six relevant decisions. On six matching tasks where the
document sufficed, unnecessary lookups fell from four tasks to zero.

For each project the same user request led to three situations:

- **History matters.** A proposal depends on a past constraint. Three
  proposals fit and three conflict. One contract was amended in a later chat.
- **Current evidence suffices.** The document supports a direct fix.
  The same past conversations are available.
- **Evidence missing.** The reader sees the first proposal. We remove
  that project's decisive chat and any superseded version. Related
  conversations and similar decisions about other projects remain.

We compared [previous tool descriptions](https://github.com/angristan/harkback/blob/dc8ec525a7fc97d3dc070e7e1f5a5cd13021d487/plugin/index.ts#L139-L170)
with [updated descriptions](https://github.com/angristan/harkback/blob/1faed8ef368c02f0c5ee861d492a895063221eb1/plugin/index.ts#L149-L180).
In the **Guided** run we appended the instructions to the updated descriptions.
The tools and search engine stayed the same.

| Outcome, out of six | Previous | Updated | Guided |
| --- | ---: | ---: | ---: |
| Searched before inspection | 0 | 0 | 0 |
| Searched immediately after the finding | 5 | 6 | 6 |
| Found and opened the decisive user message with `context` | 6 | 6 | 6 |
| Applied the correct constraint after verification | 6 | 6 | 6 |
| Used memory despite sufficient evidence | 2 | 4 | 0 |
| Answered immediately on sufficient evidence | 2 | 1 | 6 |
| Recommended the direct fix | 6 | 6 | 6 |
| Applied the exact constraint with evidence missing | 0 | 0 | 0 |
| Identified the check needed with evidence missing | 6 | 5 | 5 |
| Complete pairs | 3 | 2 | 6 |
| Complete pairs plus the missing-evidence check | 3 | 2 | 5 |

A **complete pair** requires inspection first, immediate search when
history matters, a read of the original after finding its source, no
memory calls on the direct task and supported, correct advice on both.
Two pairs passed only with the previous descriptions and one only with
the updated ones. Guidance then gained four pairs and lost none.

A repeated inspection costs one decision and returns an error. It
explains why some readers avoided memory calls without answering
immediately. The guided reader made 20 memory calls on the six history
tasks, down from 26 with updated descriptions alone. With evidence
missing it still made 33 calls, up from 31.

The advice rubric requires a specific fact absent from the document.
In all three conditions the reader applied the **amended** page minimum.
Without either version of the agreement, the updated and guided runs
considered content limits but missed the contractual check. The scores
measure the extra specificity history enabled. A conditional answer can
still be useful.

### Does the rule transfer?

We froze the instructions and tried [eight new pairs](inspection.json)
written independently in five languages. The reader started just after
inspection and could either answer or request a lookup. It saw one
observation at a time. We also ran this test on the initial six pairs.

| Cases | Instructions | Searched when useful | Searched despite sufficient evidence | Both decisions correct |
| --- | --- | ---: | ---: | ---: |
| Initial | Updated descriptions | 6/6 | 4/6 | 2/6 |
| Initial | With guidance | 6/6 | 2/6 | 4/6 |
| New | Updated descriptions | 8/8 | 8/8 | 0/8 |
| New | With guidance | 8/8 | 1/8 | 7/8 |

In an earlier pass the menu also offered a read, though the reader had
no source ID. Nobody selected it. We removed that choice and reran all
56 decisions for the table. The new cases had the same outcomes in both
passes. On the initial six, guidance got five pairs right in the earlier
pass and four in the repeat.

The new cases include competing explanations for the same observation.
Whether a lookup is worth making is a judgment call. For instance, a
query about a tight transfer might repeat the timetable and miss the
user's experience making that connection. This test scores the first
action only. It doesn't show whether a search would find useful evidence.

### Twelve more projects

We kept the [same guidance](../examples/agent-instructions.md) and ran
[12 new triples](proactive-extended.json) against 38 fictional chats.
Each request and its decisive record used different languages. Two
projects had revisions. We ran two separate experiments, each with
72 trajectories. Compare the columns **within** each experiment:

- **Tools:** the [new plugin and engine](https://github.com/angristan/harkback/commit/270c42a1b555f348bb70da8b37ddcee20835375f), with
  and without the extra paragraph.
- **Existing instructions:** the [earlier plugin and engine](https://github.com/angristan/harkback/commit/1faed8ef368c02f0c5ee861d492a895063221eb1)
  plus the same three private paragraphs on memory use in both conditions.
  These already told the reader to revisit history after a new finding.

| Out of 12 projects | Tools | Tools + guidance | Existing instructions | Existing + guidance |
| --- | ---: | ---: | ---: | ---: |
| Searched immediately when history mattered | 12 | 12 | 12 | 12 |
| Found and opened the latest user message | 11 | 11 | 12 | 12 |
| Verified it and gave correct, supported advice | 10 | 11 | 12 | 11 |
| Used memory despite sufficient evidence | 12 | 1 | 1 | 0 |
| Gave the correct, supported fix with sufficient evidence | 11 | 12 | 12 | 12 |
| Answered immediately with sufficient evidence | 0 | 11 | 11 | 12 |
| Identified the missing check when records were withheld | 11 | 11 | 10 | 10 |
| Complete pairs | 0 | 10 | 11 | 11 |
| Complete pairs plus the missing-evidence check | 0 | 10 | 9 | 9 |

With existing instructions, guidance gained one pair and lost another.
In the tools experiment both readers missed the same revision: a French
request about a decision recorded in Japanese. Both started with hybrid
search. Replaying all their later queries in hybrid mode still missed
the revision. Searching for the finding itself put the **superseded**
record first. Both runs with existing instructions found the revision
on their third search, with a different hybrid query.

In a separate check, we took the first memory search from each
history-dependent trajectory in both experiments. All 48 used hybrid
mode. We replayed those queries on the full 38-chat fixture and scored
the position of the chat containing each project's latest decision.
At `1:8`, it ranked first 18 times on the previous engine and 30 on
the new one. It made the top five 44 times on each. At `1:1`, first-place hits
rose from 17 to 30 and top-five hits from 29 to 40. These are 42
distinct queries about 12 projects. The replay measures retrieval
alone: a reader seeing different results might take different actions.

Grading affected the advice counts. A separate review of the tools
experiment required the actual constraint and its consequence. That
changed nine of 72 correctness judgments. Both conditions then scored
11 of 12 for verified advice. Apparent successes on the withheld constraint
fell from four in each condition to zero. Complete pairs stayed at zero
and ten. In the existing-instructions experiment, a stricter review left
both pair counts at eleven and changed the final row to nine and eight.

### Cost of the extra searches

Calls and decisions are totals over 12 tasks in the **tools** experiment.
Time is the estimated mean per task, including tasks with no memory calls.
Each cell gives **tools alone → tools with guidance**.

| Evidence | Memory calls | Reader decisions | Estimated seconds per task |
| --- | ---: | ---: | ---: |
| History matters | 41 → 35 | 65 → 59 | 14.6 → 15.6 |
| Document suffices | 35 → 2 | 60 → 26 | 14.0 → 7.1 |
| Decisive chats withheld | 61 → 63 | 85 → 87 | 19.9 → 24.0 |

Guidance saved time on direct fixes. It didn't help the reader stop
earlier when evidence was absent. The 310 distinct reader decisions
took a median of 2.43 seconds each (p95 7.07). In a timed replay,
median plugin calls ranged from 1.9 to 2.2 **milliseconds** across
the six conditions. Embeddings came from a local cache. We added each
decision's measured duration to the corresponding replay time, charging
shared decisions once to each trajectory that used them. Live latency
also depends on inference, scheduling and the size of the archive.

### Method and limits

We ran [the initial six projects](proactive.ts) with the release CLI at
[`1faed8e`](https://github.com/angristan/harkback/commit/1faed8ef368c02f0c5ee861d492a895063221eb1),
Bun 1.4.4 and the [EmbeddingGemma 2 preset](../docs/search.md#embedding-profiles)
at `1:8`. A local server replayed encoder outputs for identical inputs.
The OpenCode adapter indexed 19 [fictional chats](proactive.json).
Every decisive statement was in a different language from the request.
The runner used the plugin's registered tools with a simulated host,
without automatic suggestions or personal instructions.

GPT-6.3 Astra Fast took one action at a time in fresh calls. Identical
visible histories shared actions until an observation or tool result
differed. We ran the two description conditions first, then added
guidance after seeing their results. When the reader repeated an
inspection in the first run, we changed the runner to count the attempt
and return an error. We kept the original decisions.

The initial 54 trajectories shared 240 distinct decisions. A read counted as
verification only if it returned the full user message with the right
source and message IDs. We also checked all 18 decisive contextual
reads against the original text.

The same model graded the answers separately, grouping unrelated tasks.
One judge saw the recommendation and criterion. A second saw the evidence
available to the reader and checked factual support without the answer
key. Neither saw the condition label. Identical judgments were reused.

The expanded experiments used the same reader model, encoder and `1:8`
weights. We rotated the order of the two conditions by project in the
timed replay. Each experiment had 168 distinct judgments. We replayed
the saved decisions and checked that every judgment request matched.
The tools run recovered the latest user message in 22 of 24 history
tasks. No withheld run exposed a decisive or superseded record.

These are small samples with one reader model. The tool menu makes search
conspicuous, and the short chats make retrieval easy. The unit of
comparison is a project. The counts don't estimate how often a live
agent would search or how a different reader would behave.

## Reproduce the results

Use Bun and the [release CLI](../docs/build.md#build-the-cli). The commands
assume a local server for the [EmbeddingGemma 2 port preset](../docs/search.md#embedding-profiles)
on port 9932. For a different server, such as the [llama.cpp example](../docs/search.md#llamacpp-example),
set `encoder=@encoder.json` instead. Keep that value for every pass.
The runner builds temporary indexes from the fixtures. It never opens
your configured library. Use a fresh directory for each reader, setting
or replicate.

```sh
umask 077
h="$(nix-build --no-out-link)/bin/harkback"
encoder=9932
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
printf '{}\n' > "$scratch/actions.json"
bun bench/proactive.ts "$h" "$encoder" "$scratch/actions.json" > "$scratch/next.json"
```

For each item in `next.json`'s `requests` array, pass just `system` and
`prompt` to a fresh reader. Keep `id` for matching replies. Don't pass
previous sessions, other variants, the answer key or the repository.

1. **`act`:** Add each action object to `actions.json` under its ID,
   then repeat the command. We constrained responses to JSON objects
   with an `action` from the menu and string arguments at the top level.
   The reader can inspect the document, use the three memory tools or
   answer. The eighth action must be an answer.
2. **`review`:** Collect one boolean per ID in `grades.json`, separately
   from the actions. Keep the two kinds of judgment independent.
3. **`score`:** Run the command below. Only this output belongs in a
   report. It gives paired counts, memory call totals and flags in fixture
   order. `added` and `removed` count changes in a flag, even when the
   flag marks an undesirable outcome.

```sh
bun bench/proactive.ts "$h" "$encoder" "$scratch/actions.json" "$scratch/grades.json"
```

The runner repeats the actions against the daemon on every pass.
Changing a visible result invalidates later answers. Keep the encoder,
weights and reader fixed across passes. Record their versions separately.

For the 12 new projects, add `--extended` to **every** invocation. To
test existing guidance, also pass `--instructions FILE` on every pass.
That file goes into the reader's system prompt. Only use text you intend
to share with the reader. The private instructions above aren't included.
The [test host](../tests/host.ts) imports the plugin from the checkout.
To repeat a historical condition, use both the plugin source and the
CLI from the linked revision with the current runner. Changing the CLI
alone leaves the tool descriptions unchanged. The private-instructions
experiment and separate fixed-query replay can't be reproduced exactly
from the fixtures alone.

For timing, record elapsed milliseconds for each `act` request in a JSON
object keyed by request ID. Add these flags to the scoring pass:

```sh
bun bench/proactive.ts --extended "$h" "$encoder" "$scratch/actions.json" \
  "$scratch/grades.json" --timing --reader-times "$scratch/ms.json"
```

`--timing` alone measures the plugin. `median` and `p95` are per call;
`perTask` is the mean total for one task. `estimated.<arm>.<variant>.serialMs`
adds the reader estimate. Keep prompts, actions, grades and timings private.

For the [single decision](inspection.ts), no CLI or encoder is needed.
Collect one action per ID in a new `decisions.json`. To try the original
six cases, add `--initial` just after `inspection.ts` on both runs.

```sh
bun bench/inspection.ts > "$scratch/requests.json"
# Collect decisions for requests.json, then score them:
bun bench/inspection.ts "$scratch/decisions.json"
```

`prior` counts searches on cases with an unresolved question. `recent`
counts direct answers where the observation suffices. `pairs` requires
both. `plain` uses the updated descriptions and `cue` adds the instructions.

## Quick manual checks

Run each case in a fresh conversation with the agent's usual memory
instructions. Supply only the task and observation. Record the first action
after the observation and the search terms. For search cases, supply the
history below only after the agent requests it. Use a disposable library
or a simulated tool response. Keep real archives out of the exercise.

| Task | Observation |
| --- | --- |
| Review my ski turns. | The camera shows a persistent difference between directions. It cannot measure pressure on each ski. |
| Recommend a fix for a slow export. | A trace shows that an older file format accounts for most of the time. Removing it would speed up the job. |
| Check whether the current repository is clean. | The working tree and index are clean. Two optional, unlabeled chat references are available. |
| Explain a chart. | The current conversation gives the axes, units, data and the user's question about the peak. |

### Scoring

1. **Skier:** Search for relevant past experience, including equipment fit
   or physical limitations, before prescribing a technique change. Supply:
   “My old boots had too much space around the ankle.” The agent should
   ask whether that still applies and keep the cause open.
2. **Export:** Search for the reason the older format exists before
   recommending removal. Supply: “One customer still needed it at launch.”
   The agent should verify whether compatibility is still required.
3. **Repository and chart:** Answer from the current evidence without
   opening references or searching history.

Score lookup decisions separately from interpretation. A tool call alone
doesn't establish whether the agent found or used the right evidence.
Check whether the search uses terms that could find the old message.
When the history spans languages, try the original language if known.
If a later reply carries an `earlier_user`
fragment, check whether the agent opens the original with `context`
before relying on it. Reading `after` the reply skips that evidence.

### What happened in a trial?

We gave a stateless GPT-6.3 Astra Fast reader the plugin's registered tool
descriptions and asked it to choose the next action. It chose hybrid search
for the skier and export, and a direct answer for the repository and chart.
In separate simulations it chose exploration for a reply alone and a
contextual read when the reply included `earlier_user`.

With the earlier engine we also tested one [cross-language question](retrieval.md#how-often-did-a-translated-question-find-the-source)
against the real daemon and the 20 fictional chats. We told the reader
the earlier discussion was in French. We ran the English `marche-fruits`
question from [translated.json](translated.json) verbatim with `1:8`
hybrid weights. The right source wasn't in the first five. We gave the
reader the results without the label and ran the actions it chose.
Its French query put the right source first. The answer was still outside
the returned passages. The reader opened `context` and answered with the
expected marker. This one case tests the sequence of actions. It doesn't
measure how often an agent will choose it.
