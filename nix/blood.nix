{ pkgs }:
let
  # grisetio/blood-nix, Blood 0.0.29. Use the project's nixpkgs for native tools.
  bloodNix = builtins.fetchTarball {
    url = "https://codeload.github.com/grisetio/blood-nix/tar.gz/9550eaab9bba81d212b49204b93ff855282ce9a8";
    sha256 = "sha256-TKrpk9ZnUh2NbPrv5UyErZNXYF0LsGr2TuwDcEo2xl0=";
  };
  inherit (import bloodNix { inherit pkgs; }) blood;
in
assert blood.version == "0.0.29";
# Linux reseals the standard library with the packaged compiler at build
# time. Keep that invocation offline, just like the application build.
blood.override {
  callPackage =
    path: args:
    let
      package = pkgs.callPackage path args;
    in
    if baseNameOf path == "unwrapped.nix" then
      package.overrideAttrs {
        BLOOD_OFFLINE = "1";
        preInstall = "export BLOOD_JOBS=$NIX_BUILD_CORES";
      }
    else
      package;
}
