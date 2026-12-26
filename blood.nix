{ pkgs }:
let
  # grisetio/blood-nix, Blood 0.0.24. Use the project's nixpkgs for native tools.
  bloodNix = builtins.fetchTarball {
    url = "https://codeload.github.com/grisetio/blood-nix/tar.gz/bfb3b3e71ab768b0f80c9793b90841161c3dd7bf";
    sha256 = "sha256-MWxzY6G7nKezJ1/oygAiUW5FtBC1fwAd9Qa37mshMx0=";
  };
  inherit (import bloodNix { inherit pkgs; }) blood;
in
assert blood.version == "0.0.24";
# Linux reseals the standard library with the packaged compiler at build
# time. Keep that invocation offline, just like the application build.
blood.override {
  callPackage = path: args:
    let package = pkgs.callPackage path args;
    in if baseNameOf path == "unwrapped.nix" then
      package.overrideAttrs {
        BLOOD_OFFLINE = "1";
        BLOOD_DAEMON = "0";
        preInstall = "export BLOOD_JOBS=$NIX_BUILD_CORES";
      }
    else package;
}
