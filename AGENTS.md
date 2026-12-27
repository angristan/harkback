# Blood toolchain

Use the latest stable upstream Blood release. Before changing or building this
project, compare `gh api repos/anomalyco/blood/releases/latest --jq .tag_name`
with the version asserted in `nix/blood.nix`. When upgrading, pin a reviewed
`grisetio/blood-nix` revision whose default release matches, update its NAR
hash and the version assertion, then rerun the synthetic tests. Keep the
compiler and its libraries together via `blood` and `blood.source`.
