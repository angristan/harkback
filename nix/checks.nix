{ tallyhoSrc ? import ./tallyho.nix }:
let
  pkgs = import ./pkgs.nix;
  inherit (pkgs) blood;
  harkback = import ../default.nix { inherit tallyhoSrc; };
in
pkgs.runCommand "harkback-tests" (pkgs.bloodBuild // {
  unitTests = import ../default.nix { inherit tallyhoSrc; unitTests = true; };
}) ''
  export HOME=$TMPDIR/home BLOOD_JOBS=$NIX_BUILD_CORES
  mkdir -p "$HOME" src/{pkg,tests,fixtures}
  cd src
  cp -r ${blood.source}/pkg/{bsqlite,verify,zip} pkg/
  cp ${../tests}/{package,*_tests}.blood tests/
  cp -r ${../adapters} adapters
  ln -s ${harkback}/bin/harkback harkback
  echo 'Workspace { members: ["pkg/verify", "pkg/zip", "pkg/bsqlite", "tests"] }' > workspace.blood
  blood test --engine native --timeout 60 integration
  blood check integration
  blood lint integration
  HARKBACK=$PWD/harkback ${pkgs.python314}/bin/python3 -B -m unittest discover -s ${../tools/sessions}
  touch "$out"
''
