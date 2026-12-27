let
  pkgs = import (builtins.fetchTarball {
    url = "https://github.com/NixOS/nixpkgs/archive/ec88a98cc3b4457f3446fdb44804beeca62323fe.tar.gz";
    sha256 = "sha256-POcJ0PII1Uv3/2ZMtRbUWBACx3fUUkRepHOlKO0uwfU=";
  }) {
    system = "x86_64-linux";
    config = { };
    overlays = [ ];
  };
  blood = import ./blood.nix { inherit pkgs; };
in
pkgs // {
  inherit blood;
  bloodBuild = {
    nativeBuildInputs = [ blood ];
    BLOOD_CALLS = "off";
    BLOOD_DIRECT_LD = "0";
    BLOOD_OFFLINE = "1";
    BLOOD_TOOLCHAIN = "local";
  };
}
