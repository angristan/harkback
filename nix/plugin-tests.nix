let
  pkgs = import ./pkgs.nix;
  integrations = import ../integrations.nix { };
  inherit (pkgs.lib) fileset;
  typescript = fileset.fileFilter (file: file.hasExt "ts");
  src = fileset.toSource {
    root = ../.;
    fileset = fileset.unions [
      (typescript ../tests)
      (typescript ../bench)
      ../examples/agent-instructions.md
      # Only include public fixtures. Local replay inputs can contain private text.
      ../bench/dialogue.json
      ../bench/fusion.json
      ../bench/holdout.json
      ../bench/inspection.json
      ../bench/languages.json
      ../bench/prior-tools.json
      ../bench/proactive-extended.json
      ../bench/proactive.json
      ../bench/recall.json
      ../bench/transfer.json
      ../bench/translated.json
    ];
  };
in
pkgs.runCommand "harkback-plugin-tests" { nativeBuildInputs = [ pkgs.bun ]; } ''
  export HOME=$TMPDIR/home
  mkdir -p "$HOME"
  cp -r ${src}/{tests,bench,examples} .
  ln -s ${integrations}/share/harkback/{adapters,plugin} .
  bun test --no-install tests/*.test.ts
  touch "$out"
''
