<p align="center">
  <img src="docs/brand/harkback.svg" width="192" height="128" alt="">
</p>

<h1 align="center">Harkback</h1>

Harkback is a local memory layer for AI agents.
Bring your own data sources, use your own clients.

Index conversations and notes from different apps once. Any agent can
search them and follow a match back to the original text.

[Get started](docs/build.md) · [Configure a library](docs/library.md) ·
[Connect OpenCode](plugin/README.md) · [Benchmarks](bench/README.md)

## Architecture

![Lua adapters read databases, exports and notes. Harkback builds one Tallyho index per collection. Clients query them via the CLI or a Unix socket.](docs/architecture.svg)

The [core](app/) is written in [Blood](https://github.com/anomalyco/blood).
Each **collection** in `library.json` pairs a source with a Lua adapter
and a private index. The [query engine](app/library.blood) searches all
collections in one request.

### One adapter per format

[Lua adapters](docs/adapters.md) decide which records to include and map
them to messages with IDs, roles and text. The [ChatGPT adapter](adapters/chatgpt.md)
follows the active branch of each conversation in the ZIP. The
[Obsidian adapter](adapters/obsidian.lua) uses each note's relative path
as its ID and preserves the Markdown byte for byte.

Adapters also ship for [OpenCode](docs/adapters.md#opencode),
[Hermes and OpenClaw](adapters/history.md), and [Codex and Vibe](adapters/rollouts.md).
The [session exporter](docs/session-exports.md) reads Pi and Claude Code,
large Codex rollouts and multi-file Vibe histories.
Harkback loads adapters at runtime, so adding one requires no rebuild.

### Local search

Harkback tracks revisions and updates each collection's
[Tallyho](https://github.com/angristan/tallyho) index on demand or
[as files change](docs/daemon.md#watch-for-changes). Keyword search runs
offline without a model. Bring your own local embedding model for
[semantic and hybrid search](docs/search.md).

Harkback leaves the originals untouched. Keep caches private: they contain
plaintext and can retain deleted passages.

### From a match to the original

Agents, apps and scripts can run the [CLI](docs/library.md) or connect to
a [Unix socket](docs/daemon.md). Both return JSON.

- `find` ranks passages across collections and cites message IDs and byte ranges.
- `explore-all` adds neighboring passages from the same chat or note.
- `read` returns the cited message, its replies or [later user messages](docs/library.md#check-for-later-decisions).

[Source reads](app/read.blood) verify the revision before returning text.
For databases and files, Harkback reads the original. For ZIP exports,
it checks that the archive is unchanged and reads the cached conversation.

## OpenCode integration

The optional [OpenCode plugin](plugin/README.md) exposes these operations
as `memory_search`, `memory_explore` and `memory_read`. The agent can read
the entire library, and results can reach your model provider.

With [automatic recall](docs/recall.md) enabled, the plugin can suggest a
source before the agent calls a tool. The default recall budget is 200 ms.
Suggestions add at most 300 bytes to the model request. Weak matches and
timeouts add nothing.

[Build and test](docs/build.md) · [MIT license](LICENSE)
