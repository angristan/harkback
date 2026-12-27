# Updating the runtime adapters or plugin leaves the engine derivation alone.
{ }:
let
  pkgs = import ./nix/pkgs.nix;
in
pkgs.runCommand "harkback-integrations" { } ''
  install -Dm644 ${./LICENSE} "$out/share/doc/harkback/LICENSE"
  mkdir -p "$out/share/harkback"
  cp -r ${./adapters} "$out/share/harkback/adapters"
  cp -r ${./plugin} "$out/share/harkback/plugin"
''
