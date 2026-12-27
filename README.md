<p align="center">
  <img src="docs/brand/harkback.svg" width="192" height="128" alt="">
</p>

<h1 align="center">Harkback</h1>

Harkback is a local memory layer for AI agents.
Bring your own data sources, use your own clients.

- **Sources:** [Lua adapters](docs/adapters.md) read databases, files and
  exports. Write an adapter to support another format.
- **Clients:** Any agent, app or script can query the [CLI](docs/library.md)
  or [Unix socket](docs/daemon.md). Results come back as JSON with passages
  and citations to the original messages or notes.

## Picking up where you left off

An example in a fresh OpenCode session:

> **You:** Did we ever fix the duplicate photos? I want to import the rest.
>
> **OpenCode:** Partly. In [the Codex test](examples/codex/rollout-2026-06-12.jsonl),
> importing the same folder a second time added zero photos. But
> [your Obsidian note](examples/notes/2026-06-18.md) says the same photo
> still shows up twice if you have both a HEIC and a JPEG. Try the
> `IMG_0482` pair you saved in `test-photos/` first.

Harkback finds the two records. The agent reads them and writes the answer.
[Build Harkback](docs/build.md#build-the-cli) and
[run the search locally](docs/build.md#try-the-example).

## Use your own data

[Create a library](docs/library.md) to search several sources together.
Harkback ships with adapters for [OpenCode](docs/adapters.md#opencode),
[Obsidian](docs/adapters.md#obsidian), [ChatGPT](adapters/chatgpt.md),
[Hermes and OpenClaw](adapters/history.md), and [Codex and Vibe](adapters/rollouts.md).

Harkback builds a local [Tallyho](https://github.com/angristan/tallyho)
index and leaves the originals untouched. Keep caches private: they contain
plaintext, and old index files can retain deleted passages.

The optional [OpenCode plugin](plugin/README.md) gives the agent access
to the whole library. Results can reach your model provider. Automatic
recall is off by default.

[Background indexing](docs/daemon.md) · [Semantic search](docs/search.md) ·
[Build and test](docs/build.md) · [Benchmarks](bench/README.md) · [MIT license](LICENSE)
