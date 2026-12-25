{ tallyhoSrc ? ../tallyho }:
let
  pkgs = import ./pkgs.nix;
  blood = import ./blood.nix { inherit pkgs; };
  # Tallyho a4e9e8620ce0db9f4157d4d6237140751c4fa017, local checkout.
  tallyho = builtins.path {
    path = tallyhoSrc + "/tallyho";
    name = "tallyho";
    sha256 = "sha256-kk4F4HfWYMTU/NwGJS5yI5s8fsTDkum7fjmnULpvsIg=";
  };
in
assert pkgs.stdenv.hostPlatform.system == "x86_64-linux";
pkgs.runCommand "harkback-prototype" {
  nativeBuildInputs = [ blood ];
  BLOOD_CALLS = "off";
  BLOOD_DIRECT_LD = "0";
  BLOOD_OFFLINE = "1";
  BLOOD_TOOLCHAIN = "local";
} ''
  export HOME=$TMPDIR/home BLOOD_JOBS=$NIX_BUILD_CORES
  mkdir -p "$HOME" "$out/bin" src/pkg
  cd src
  cp -r ${blood.source}/pkg/{bsqlite,lua,regex,verify} pkg/
  cp -r ${tallyho} tallyho
  cp -r ${./app} app
  cp ${./workspace.blood} workspace.blood
  blood --version
  blood check harkback
  blood lint harkback
  blood build --release --opt 3 harkback.main -o "$out/bin/harkback"
  install -Dm644 ${tallyhoSrc + "/THIRD_PARTY_NOTICES.md"} "$out/share/doc/harkback/THIRD_PARTY_NOTICES.md"
''
