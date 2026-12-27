# Build and test

## Build the CLI

You'll need [Nix](https://nixos.org/download/) on Linux with an
[x86-64-v3 CPU](https://github.com/grisetio/blood-nix/blob/1184c3845963ff726629aad6be5c1450281bcdb1/README.md#L83).

```sh
git clone https://github.com/angristan/harkback.git
cd harkback
out=$(nix-build --no-out-link)
h="$out/bin/harkback"
```

Nix fetches [Blood 0.0.25](../nix/blood.nix) and
[Tallyho 0.10](https://github.com/angristan/tallyho/tree/24b1dac0b150db1a98844a642a8bd817570979b2)
at pinned revisions. It verifies the Tallyho library's content hash before
applying a [compatibility patch](../nix/tallyho-0.10-blood-0.0.24.patch) for
Blood's borrow checker. To use a local copy of that revision, pass
`--arg tallyhoSrc /absolute/path/to/tallyho` to `nix-build`.

## Try the example

With Bash and `jq` installed, run the [demo](../examples/demo.sh) from the checkout:

```sh
bash examples/demo.sh "$h"
```

The script indexes the [sample files](../examples) in a temporary directory,
searches for `import`, then reads each matching source. It prints the records
behind the [example answer](../README.md#picking-up-where-you-left-off).
It doesn't call a model or read your history.

Try `checksum` to find just the Codex chat or `HEIC` to find just the note:

```sh
bash examples/demo.sh "$h" checksum
bash examples/demo.sh "$h" HEIC
```

## Tests

```sh
nix-build nix/checks.nix --no-out-link
bun test tests/*.test.ts  # Optional OpenCode plugin tests
```

`nix/checks.nix` runs native Blood tests against the release CLI. The tests use
`bsqlite` to create disposable OpenCode databases and keep a writer open
while the CLI reads the WAL. They also create synthetic Markdown vaults
and verify that replacing a Lua adapter leaves the binary's SHA-256 unchanged.

`nix-build integrations.nix --no-out-link` packages the adapters and
plugin under `share/harkback` independently of the executable.
The CLI and benchmark packages include [third-party notices](../THIRD_PARTY_NOTICES.md).

## Upgrades

Before upgrading, stop all writers and back up each cache directory,
including `state.json` and `index/` together. Tallyho can update older
passage catalogs in place. New indexes and some writes can use formats
older builds reject. To roll back, restore the matching cache copies
or rebuild from the original sources with the older binary.
