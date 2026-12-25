{ tallyhoSrc ? ../tallyho }:
let
  pkgs = import ./pkgs.nix;
  memory = import ./default.nix { inherit tallyhoSrc; };
in
pkgs.runCommand "memory-prototype-tests" {
  nativeBuildInputs = [ pkgs.python3 ];
} ''
  mkdir tests adapters
  cp ${./tests/prototype.py} tests/prototype.py
  cp ${./adapters/opencode.lua} adapters/opencode.lua
  python3 -ISB tests/prototype.py "${memory}/bin/memory"
  touch "$out"
''
