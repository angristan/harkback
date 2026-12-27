<p align="center">
  <img src="docs/brand/harkback.svg" width="180" alt="">
</p>

# Harkback

Search your OpenCode conversations and Obsidian notes from the terminal.
Harkback indexes them locally with [Tallyho](https://github.com/angristan/tallyho).
Each match points back to the original message or note.

It also reads [ChatGPT exports](adapters/chatgpt.md),
[Hermes and OpenClaw databases](adapters/history.md), and
[Codex and Vibe archives](adapters/rollouts.md).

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
Harkback leaves the originals untouched. Keep the caches private:
they contain plaintext, and old index files can retain deleted passages.

The optional [OpenCode plugin](plugin/README.md) lets the agent search
your entire library. Results can reach your model provider. Automatic
recall is off by default.

[Background indexing](docs/daemon.md) · [Semantic search](docs/search.md) ·
[Lua adapters](docs/adapters.md) · [Build and test](docs/build.md) ·
[Benchmarks](bench/README.md) · [MIT license](LICENSE)
