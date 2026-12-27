{ tallyhoSrc ? ../tallyho, unitTests ? false, capture ? false }:
let
  pkgs = import ./pkgs.nix;
  blood = import ./blood.nix { inherit pkgs; };
  # Tallyho 24b1dac0b150db1a98844a642a8bd817570979b2, local checkout.
  tallyho = builtins.path {
    path = tallyhoSrc + "/tallyho";
    name = "tallyho";
    sha256 = "sha256-9gw3+/btuzSmsOyjAiqeJk7d2gTobTYZxSMHDNv29wc=";
  };
in
assert !(capture && unitTests);
assert pkgs.stdenv.hostPlatform.system == "x86_64-linux";
pkgs.runCommand (if capture then "harkback-capture" else if unitTests then "harkback-unit-tests" else "harkback-prototype") {
  nativeBuildInputs = [ blood ];
  BLOOD_CALLS = "off";
  BLOOD_DIRECT_LD = "0";
  BLOOD_OFFLINE = "1";
  BLOOD_TOOLCHAIN = "local";
} (''
  export HOME=$TMPDIR/home BLOOD_JOBS=$NIX_BUILD_CORES
  mkdir -p "$HOME" src/pkg
  cd src
  cp -r ${blood.source}/pkg/{walk,watch,zip,bsqlite,lua,regex,verify,html,schedule,tls,http} pkg/
  cp -r ${tallyho} tallyho
  # Pass a mutable slice element to helpers before mutating nested maps.
  chmod u+w tallyho
  patch -d tallyho -p1 --fuzz=0 < ${./tallyho-0.10-blood-0.0.24.patch}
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
  cp ${./tests/watch.blood} app/watch_tests.blood
  blood test --engine native --timeout 60 harkback
  touch "$out"
'' else ''
  mkdir -p "$out/bin"
  blood check harkback
  blood lint harkback
  blood build --release --opt 3 harkback.main -o "$out/bin/harkback"
  install -Dm644 ${tallyhoSrc + "/THIRD_PARTY_NOTICES.md"} "$out/share/doc/harkback/THIRD_PARTY_NOTICES.md"
''))
