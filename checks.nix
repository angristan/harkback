{ tallyhoSrc ? ../tallyho }:
let
  pkgs = import ./pkgs.nix;
  blood = import ./blood.nix { inherit pkgs; };
  memory = import ./default.nix { inherit tallyhoSrc; };
in
pkgs.runCommand "memory-prototype-tests" {
  nativeBuildInputs = [ blood ];
  BLOOD_CALLS = "off";
  BLOOD_DIRECT_LD = "0";
  BLOOD_OFFLINE = "1";
  BLOOD_TOOLCHAIN = "local";
} ''
  export HOME=$TMPDIR/home BLOOD_JOBS=$NIX_BUILD_CORES
  mkdir -p "$HOME" src/{pkg,tests,fixtures}
  cd src
  cp -r ${blood.source}/pkg/{bsqlite,verify} pkg/
  cp ${./tests}/*.blood tests/
  cp -r ${./adapters} adapters
  ln -s ${memory}/bin/memory memory
  echo 'Workspace { members: ["pkg/verify", "pkg/bsqlite", "tests"] }' > workspace.blood
  blood test --engine native --timeout 60 integration
  blood check integration
  blood lint integration
  touch "$out"
''
