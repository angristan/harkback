let
  pkgs = import ./pkgs.nix;
  inherit (pkgs) blood;
in
pkgs.runCommand "harkback-replay" pkgs.bloodBuild ''
  export HOME=$TMPDIR/home BLOOD_JOBS=$NIX_BUILD_CORES
  mkdir -p "$HOME" "$out/bin" src/{pkg,bench}
  cd src
  cp -r ${blood.source}/pkg/{bsqlite,verify} pkg/
  cp ${../bench/main.blood} bench/main.blood
  cp ${../bench/fusion.blood} bench/fusion.blood
  cp ${../bench/package.blood} bench/package.blood
  echo 'Workspace { members: ["pkg/verify", "pkg/bsqlite", "bench"] }' > workspace.blood
  ${import ./notices.nix { inherit blood; }}
  blood check replay
  blood lint replay
  blood build --release --opt 3 replay.main -o "$out/bin/replay"
''
