{ }:
let
  pkgs = import ./pkgs.nix;
  blood = import ./blood.nix { inherit pkgs; };
in
pkgs.runCommand "import-chatgpt" {
  nativeBuildInputs = [ blood ];
  BLOOD_CALLS = "off";
  BLOOD_DIRECT_LD = "0";
  BLOOD_OFFLINE = "1";
  BLOOD_TOOLCHAIN = "local";
} ''
  export HOME=$TMPDIR/home BLOOD_JOBS=$NIX_BUILD_CORES
  mkdir -p "$HOME" src/pkg "$out/bin"
  cd src
  cp -r ${blood.source}/pkg/{bsqlite,verify,zip} pkg/
  cp -r ${./chatgpt} chatgpt
  echo 'Workspace { members: ["pkg/bsqlite", "pkg/zip", "pkg/verify", "chatgpt"] }' > workspace.blood
  blood check chatgpt
  blood lint chatgpt
  blood build --release --opt 3 chatgpt.main -o "$out/bin/import-chatgpt"
  ln -s "$out/bin/import-chatgpt" import-chatgpt
  blood test --engine native --timeout 60 chatgpt
''
