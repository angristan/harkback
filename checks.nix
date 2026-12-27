{ tallyhoSrc ? import ./tallyho.nix }:
let
  pkgs = import ./pkgs.nix;
  blood = import ./blood.nix { inherit pkgs; };
  harkback = import ./default.nix { inherit tallyhoSrc; };
in
pkgs.runCommand "harkback-prototype-tests" {
  nativeBuildInputs = [ blood ];
  unitTests = import ./default.nix { inherit tallyhoSrc; unitTests = true; };
  BLOOD_CALLS = "off";
  BLOOD_DIRECT_LD = "0";
  BLOOD_OFFLINE = "1";
  BLOOD_TOOLCHAIN = "local";
} ''
  export HOME=$TMPDIR/home BLOOD_JOBS=$NIX_BUILD_CORES
  mkdir -p "$HOME" src/{pkg,tests,fixtures}
  cd src
  cp -r ${blood.source}/pkg/{bsqlite,verify,zip} pkg/
  cp ${./tests}/{package,*_tests}.blood tests/
  cp -r ${./adapters} adapters
  ln -s ${harkback}/bin/harkback harkback
  echo 'Workspace { members: ["pkg/verify", "pkg/zip", "pkg/bsqlite", "tests"] }' > workspace.blood
  blood test --engine native --timeout 60 integration
  blood check integration
  blood lint integration
  touch "$out"
''
