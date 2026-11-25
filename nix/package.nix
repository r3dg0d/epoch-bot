{
  lib,
  buildNpmPackage,
  nodejs_26,
}:

buildNpmPackage {
  pname = "epoch-bot";
  version = "1.0.0";

  src = lib.fileset.toSource {
    root = ../.;
    fileset = lib.fileset.unions [
      ../package.json
      ../package-lock.json
      ../tsconfig.json
      ../tsconfig.build.json
      ../vitest.config.ts
      ../src
      ../scripts
      ../tests
      ../migrations
      ../presets
      ../config.example.yaml
    ];
  };

  nodejs = nodejs_26;
  npmDepsHash = "sha256-EOqznRXIVCIluTzPRxJx7cRsZfIZe6PRvMX0nIE6NhE=";
  npmBuildScript = "build";

  # node:sqlite is built into Node, so there are no native addons to compile.
  env.NODE_OPTIONS = "--disable-warning=ExperimentalWarning";

  postInstall = ''
    # Companion tools: slash-command registration, invite URL, live source health check.
    for tool in deploy-commands invite-url check-sources; do
      makeWrapper ${lib.getExe nodejs_26} $out/bin/epoch-$tool \
        --add-flags $out/lib/node_modules/epoch-bot/dist/scripts/$tool.js
    done
  '';

  meta = {
    description = "EPOCH — autonomous Discord community infrastructure and intelligence network";
    homepage = "https://github.com/r3dg0d/epoch-bot";
    license = lib.licenses.mit;
    mainProgram = "epoch-bot";
    platforms = lib.platforms.linux ++ lib.platforms.darwin;
  };
}
