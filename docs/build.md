# Build and test

[Build the CLI](../README.md#try-it) from the repository root.
Nix fetches [Blood 0.0.25](../blood.nix) and
[Tallyho 0.10](https://github.com/angristan/tallyho/tree/24b1dac0b150db1a98844a642a8bd817570979b2)
at pinned revisions. It verifies the Tallyho library's content hash before
applying a [compatibility patch](../tallyho-0.10-blood-0.0.24.patch) for
Blood's borrow checker. To use a local copy of that revision, pass
`--arg tallyhoSrc /absolute/path/to/tallyho` to `nix-build`.

```sh
nix-build checks.nix --no-out-link
bun test tests/*.test.ts  # Optional OpenCode plugin tests
```

`checks.nix` runs native Blood tests against the release CLI. The tests use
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
