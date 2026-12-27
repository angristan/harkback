# ChatGPT exports

Point Harkback at the original ZIP. The [Lua adapter](chatgpt.lua) handles
both `conversations.json` and numbered files starting at
`conversations-000.json`. The normal sync command does all the work:

```sh
umask 077
harkback sync ./chat-cache adapters/chatgpt.lua /absolute/path/to/export.zip
harkback search ./chat-cache "train"
```

For library searches, set `source` to the ZIP, `adapter` to `chatgpt.lua`
and `cache` to a private cache directory. Use absolute paths. Give each
independent export its own collection. If two exports cover the same chats,
searching both collections can return those chats twice.

To refresh a collection, replace the ZIP at the same path and sync again.
Keep the previous original if it contains conversations you want to retain:
sync removes chats absent from the replacement. Use `rescan` to force a
rebuild from the ZIP. Keep both the archive and the cache private.

## What appears in search and reads

The adapter follows `current_node` back to the root and reverses the path.
This preserves turn order across edits and regenerated replies. It keeps
the export's conversation and message IDs, titles, user and assistant
text, and existing voice transcripts. It includes archived chats. Times
are Unix milliseconds when available.

Alternate branches, hidden prompts, system and tool messages, reasoning,
unfinished replies and non-text attachments are excluded. A message without
text contributes no search hit or turn boundary. The original ZIP retains
all of these.

Mixed layouts, gaps in the sequence of numbered files, duplicate chat IDs
and broken parent chains abort sync. The [ZIP input limits](../docs/adapters.md#zip-archives)
apply to both layouts.
