# Search synthetic Codex and Vibe exports

Give each adapter a separate cache and a directory containing only its
synthetic inputs. Search hits cite a source and a message ID. For complete histories, see
[session directories](../docs/sessions.md). Text ranges count UTF-8 bytes after joining visible blocks with newlines.

```sh
harkback sync ./codex-cache adapters/codex.lua ./synthetic-codex
harkback sync ./vibe-cache adapters/vibe.lua ./synthetic-vibe
harkback search ./vibe-cache Montmartre
```

## Codex

[The adapter](codex.lua) selects `rollout-*.jsonl` and `rollout-*.jsonl.zst`
recursively. When both exist, the plain file wins. The source ID comes from the
session header and survives compression or a rename.

Each rollout starts with `session_meta`. Legacy `user_message` and
`agent_message` events use `record:N` (one-based JSONL position). Completed
`UserMessage` and `AgentMessage` items use `item:ID`. Appending records
preserves earlier citations. A file mixing legacy and completed user events
is rejected because counting both can leave rolled-back text searchable. A `thread_rolled_back` event drops the last
N user turns, including attachment-only requests. The adapter strips the
IDE prefix through `## My request for Codex:` wherever that marker occurs.

Only UI events contribute text. Model-facing `response_item` records can
duplicate messages or include injected context. Rollouts containing only
those records yield no hits. Internal and subagent sessions, messages with
moderation metadata, tools, reasoning and attachments are excluded. Export
one active rollout per thread: the adapter cannot resolve historical forks
or superseded rollouts across files.

See Codex's [event persistence policy](https://github.com/openai/codex/blob/f8cc658d4616a071489aa0d2d67a04b57cb20412/codex-rs/rollout/src/policy.rs),
[item types](https://github.com/openai/codex/blob/f8cc658d4616a071489aa0d2d67a04b57cb20412/codex-rs/protocol/src/items.rs)
and [compression rules](https://github.com/openai/codex/blob/f8cc658d4616a071489aa0d2d67a04b57cb20412/codex-rs/rollout/src/compression.rs).

## Vibe

[The adapter](vibe.lua) accepts one self-contained unified store v1
projection per session plus its optional recovery journal. For example:

```text
a/generations/0000000000000009/projection-state.json
a/journal/0000000000000008.jsonl
```

Here the projection's `snapshot_sequence` is 7, so the journal starts at
8. The generation directory can carry a different number. Export the
generation selected by `CURRENT` and its matching journal together. The
adapter sees filenames during discovery and cannot read `CURRENT` or the
manifest to select among generations. It rejects ambiguous sets, orphan
journals, visible chunk pools and segmented logs. A detached snapshot copied
without its chunks can look empty. Legacy `messages.jsonl` and target
session stores are outside this adapter's scope.

Replay starts with `snapshot.history.entries`. `projection_advanced`
replaces that state. `projection_delta` and `session_relocated` apply
append, replace, remove, history reset and envelope operations in order.
Only visible user and assistant text from the resulting history is indexed.
Citations use the projection path and the original entry ID, including
for entries added by the journal. Replacing the generation changes the path.

Unknown operations, duplicate entry IDs, missing targets, sequence gaps,
broken digest links and decreasing watermarks abort sync. The adapter
checks links between stored hashes, without recomputing hashes from raw
bytes. A missing journal is treated as a snapshot-only export. Neither
adapter can detect loss of complete trailing records from an otherwise
valid export.

Format reference: `mistralai_vibe_local_harness/vibe/_storage.py` and
`_projection.py` in the [Mistral Vibe 3.2.9 distribution](https://pypi.org/project/mistral-vibe/3.2.9/#files).
