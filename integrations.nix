# Updating the runtime adapters or plugin leaves the engine derivation alone.
{ }:
let
  pkgs = import ./pkgs.nix;
in
pkgs.runCommand "harkback-integrations" { } ''
  mkdir -p "$out/share/harkback"
  cp -r ${./adapters} "$out/share/harkback/adapters"
  cp -r ${./plugin} "$out/share/harkback/plugin"
''
