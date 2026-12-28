{ tallyhoSrc ? import ./nix/tallyho.nix, unitTests ? false, capture ? false }:
let
  pkgs = import ./nix/pkgs.nix;
  inherit (pkgs) blood;
  name = if capture then "harkback-capture" else if unitTests then "harkback-unit-tests" else "harkback";
  tallyho = builtins.path {
    path = tallyhoSrc + "/tallyho";
    name = "tallyho";
    sha256 = "sha256-9gw3+/btuzSmsOyjAiqeJk7d2gTobTYZxSMHDNv29wc=";
  };
in
assert !(capture && unitTests);
assert pkgs.stdenv.hostPlatform.system == "x86_64-linux";
pkgs.runCommand name pkgs.bloodBuild (''
  export HOME=$TMPDIR/home BLOOD_JOBS=$NIX_BUILD_CORES
  mkdir -p "$HOME" src/pkg
  cd src
  mkdir -p pkg/git
  cp -r ${blood.source}/pkg/git/config pkg/git/
  cp -r ${blood.source}/pkg/{walk,watch,zip,bsqlite,lua,regex,verify,html,schedule,tls,http} pkg/
  cp -r ${tallyho} tallyho
  # Pass a mutable slice element to helpers before mutating nested maps.
  chmod u+w tallyho
  patch -d tallyho -p1 --fuzz=0 < ${./nix/tallyho-0.10-blood-0.0.24.patch}
  cp -r ${./app} app
  chmod u+w app
  substituteInPlace app/json_input.blood --replace-fail "@zstd@" "${pkgs.lib.getExe pkgs.zstd}"
  cp ${./workspace.blood} workspace.blood
  blood --version
'' + (if capture then ''
  rm app/entry.blood
  cp ${./bench/capture.blood} app/capture.blood
  cp ${./bench/archive.blood} app/archive.blood
  cp ${./bench/score.blood} app/score.blood
  cp ${./bench/score_tests.blood} app/score_tests.blood
  blood test --engine native --timeout 60 harkback
  mkdir -p "$out/bin"
  blood check harkback
  blood lint harkback
  blood build --release --opt 3 harkback.main -o "$out/bin/capture"
'' else if unitTests then ''
  cp ${./tests/embedding.blood} app/embedding_tests.blood
  cp ${./tests/daemon.blood} app/daemon_tests.blood
  cp ${./tests/watch.blood} app/watch_tests.blood
  blood test --engine native --timeout 60 harkback
  touch "$out"
'' else ''
  mkdir -p "$out/bin"
  blood check harkback
  blood lint harkback
  blood build --release --opt 3 harkback.main -o "$out/bin/harkback"
'') + pkgs.lib.optionalString (!unitTests) (import ./nix/notices.nix { inherit blood; }))
