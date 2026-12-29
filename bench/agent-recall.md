# When should an agent search?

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

## Scoring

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
When the history spans languages, repeat a weak search in the language
of the original exchange. If a later reply carries an `earlier_user`
fragment, check whether the agent opens the original with `context`
before relying on it. Reading `after` the reply skips that evidence.

## What happened in a trial?

We gave a stateless GPT-6.3 Astra Fast reader the plugin's registered tool
descriptions and asked it to choose the next action. It chose hybrid search
for the skier and export, and a direct answer for the repository and chart.
In separate simulations it chose exploration for a reply alone and a
contextual read when the reply included `earlier_user`.

We also tested one [cross-language question](retrieval.md#how-often-did-a-translated-question-find-the-source)
against the real daemon and the 20 fictional chats. We told the reader
the earlier discussion was in French. We ran the English `marche-fruits`
question from [translated.json](translated.json) verbatim with `1:8`
hybrid weights. The right source wasn't in the first five. We gave the
reader the results without the label and ran the actions it chose.
Its French query put the right source first. The answer was still outside
the returned passages. The reader opened `context` and answered with the
expected marker. This one case tests the sequence of actions. It doesn't
measure how often an agent will choose it.
