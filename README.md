<p align="center">
  <img src="docs/brand/harkback.svg" width="180" alt="">
</p>

# Harkback

Harkback is a local memory layer for AI agents.
Bring your own data sources, use your own clients.

- **Sources:** [Lua adapters](docs/adapters.md) read databases, files and
  exports. Write an adapter to support another format.
- **Clients:** Any agent, app or script can query the [CLI](docs/library.md)
  or [Unix socket](docs/daemon.md). Results come back as JSON with passages
  and citations to the original messages or notes.

## Can we shut down Redis?

You've moved email jobs to Postgres. Before you delete the Redis instance,
you ask a new agent to check what still depends on it. A search for
`redis` finds a Codex conversation and a later Obsidian note:

```text
codex / rollout-2026-06-12.jsonl
  user: Can we drop Redis once email jobs move to Postgres?
  assistant: Yes. The mail queue is the last consumer I found.
notes / 2026-06-18.md
  note: Mail runs on Postgres now. Billing still uses Redis to deduplicate webhooks.
```

## Try it

The [demo](demo.sh) creates both sources in a temporary directory, runs
`sync-all`, then follows each `find` hit back to the original with `read`.
It runs locally without a model or access to your history.

You'll need [Nix](https://nixos.org/download/) on Linux with an
[x86-64-v3 CPU](https://github.com/grisetio/blood-nix/blob/1184c3845963ff726629aad6be5c1450281bcdb1/README.md#L83).
The demo uses Bash and `jq`.

```sh
git clone https://github.com/angristan/harkback.git
cd harkback
out=$(nix-build --no-out-link)
h="$out/bin/harkback"
bash demo.sh "$h" redis
```

Try `billing` to get just the note, or `queue` to get just the chat.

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
