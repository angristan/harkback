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
