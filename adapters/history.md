# Hermes and OpenClaw archives

Use one private cache per profile or agent. The examples use synthetic
databases. The cache stores plaintext, and old generations can retain it.

```sh
harkback sync ./hermes-cache adapters/hermes.lua ./fixtures/state.db
harkback sync ./claw-cache adapters/openclaw.lua ./fixtures/agent.sqlite
harkback search ./claw-cache tramway
```

Both adapters index user and
assistant messages, skip tool roles and join only `text` parts with
newlines. Inline `<think>` and `<thinking>` blocks are removed, including
an unfinished block at the end of a message. The byte offsets in citations
refer to this reconstructed text. These filters cannot identify private
material written as ordinary text.

## Hermes

[hermes.lua](hermes.lua) reads active messages from sessions with
`hidden = 0`, excluding flagged compression summaries. It supports plain
text and Hermes content prefixed with a NUL byte followed by `json:`.
Citations use the session ID and `messages.id`. Sessions remain separate across parent links.

To include preserved originals, copy the adapter and set
`local include_compacted = true`. This adds only rows marked inactive
and compacted with a nonempty message UID. Within a session, a live or
withdrawn row with that UID blocks recovery. For repeated compacted copies,
the earliest ID wins. The adapter does not infer identity from text or
merge absorbed UIDs.

Sync tracks eligible message IDs, timestamps, roles, active flags and UIDs
along with the session's transcript revision and rewind count.

## OpenClaw

[openclaw.lua](openclaw.lua) reads transcript events belonging to a session
window. Each source covers 256 sequence numbers so a long conversation can
be decoded in bounded groups. For example, `1:example` covers events
256–511 in session `example`. Citations use the original `transcript_events.seq`.
Sequence numbers must be nonnegative integers. The reader looks up all
256 possible keys in the requested group using the `(session_id, seq)`
index, so an insertion into a gap invalidates earlier citations in the group.
Exploration stops at group boundaries. Each selected row must have
one payload: plain `event_json` or a Zstandard frame in `event_zstd`.
Invalid payloads and disagreements between the stored and decoded roles
abort the scan before publication.

Sync tracks sequence, role, creation time and the byte lengths of both
storage columns. Run `rescan` after a same-size edit that preserves those
fields, or after editing Hermes content outside its revision mechanism.
