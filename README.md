<p align="center">
  <img src="docs/brand/harkback.svg" width="180" alt="">
</p>

# Harkback

Harkback makes your conversation history portable across AI tools.
Switch agents and keep searching the same local library of chats and notes.

- **Sources:** [Lua adapters](docs/adapters.md) read databases, files and
  exports. Write an adapter to support another format.
- **Clients:** Any agent, app or script can query the [CLI](docs/library.md)
  or [Unix socket](docs/daemon.md). Results come back as JSON with passages
  and citations to the original messages or notes.

For example, the [OpenCode plugin](plugin/README.md) can look up a decision
in a ChatGPT export and read the exchange that led to it.

## Try it

You'll need [Nix](https://nixos.org/download/) on Linux with an
[x86-64-v3 CPU](https://github.com/grisetio/blood-nix/blob/1184c3845963ff726629aad6be5c1450281bcdb1/README.md#L83).

```sh
git clone https://github.com/angristan/harkback.git
cd harkback
out=$(nix-build --no-out-link)
h="$out/bin/harkback"
```

Search a temporary folder of Markdown notes. Keyword search runs without a model or server.

```sh
(
  set -eu
  demo=$(mktemp -d)
  trap 'rm -rf -- "$demo"' EXIT
  mkdir "$demo/notes"
  echo 'The tramway stops at the museum.' > "$demo/notes/Paris.md"
  "$h" sync "$demo/cache" adapters/obsidian.lua "$demo/notes"
  "$h" search "$demo/cache" tramway
)
```

The JSON result identifies `Paris.md` and quotes the matching passage.

## Use your own data

[Create a library](docs/library.md) to search several sources together.
Harkback ships with adapters for [OpenCode](docs/adapters.md#opencode),
[Obsidian](docs/adapters.md#obsidian), [ChatGPT](adapters/chatgpt.md),
[Hermes and OpenClaw](adapters/history.md), and [Codex and Vibe](adapters/rollouts.md).

Harkback builds a local [Tallyho](https://github.com/angristan/tallyho)
index and leaves the originals untouched. Keep caches private: they contain
plaintext, and old index files can retain deleted passages.

The optional OpenCode plugin gives the agent access to the whole library.
Results can reach your model provider. Automatic recall is off by default.

[Background indexing](docs/daemon.md) · [Semantic search](docs/search.md) ·
[Build and test](docs/build.md) · [Benchmarks](bench/README.md) · [MIT license](LICENSE)
