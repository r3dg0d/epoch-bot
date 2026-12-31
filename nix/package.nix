{
  lib,
  stdenv,
  buildNpmPackage,
  nodejs_26,
  autoPatchelfHook,
  tesseract,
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
      # Core's offline tests import these pure Bridge modules and check the shared wire protocol.
      ../apps/epoch-bridge/devvit.json
      ../apps/epoch-bridge/src/server/events.ts
      ../apps/epoch-bridge/src/server/protocol.ts
      ../apps/epoch-bridge/src/server/publish.ts
      ../migrations
      ../presets
      ../forecasts
      ../assets/emojis
      ../assets/explore
      ../assets/horizon
      ../assets/stickers
      ../assets/fonts
      ../assets/soundboard/optimized
      ../assets/soundboard/previews
      ../assets/soundboard/manifest.json
      ../assets/mascot/reference/kairo-hero.png
      ../config.example.yaml
      ../THIRD_PARTY_NOTICES.md
    ];
  };

  nodejs = nodejs_26;
  npmDepsHash = "sha256-9ffu5frVr9J/IKpYKYcv/3Qe9p4fvIKxWviEI/0q54I=";
  npmBuildScript = "build";

  # node:sqlite is built into Node. The only native module is resvg (prebuilt Rust, emoji rendering);
  # autoPatchelf points its libgcc_s/libc at the Nix store so it loads on NixOS.
  nativeBuildInputs = lib.optionals stdenv.hostPlatform.isLinux [ autoPatchelfHook ];
  buildInputs = lib.optionals stdenv.hostPlatform.isLinux [ stdenv.cc.cc.lib ];
  env.NODE_OPTIONS = "--disable-warning=ExperimentalWarning";

  postInstall = ''
    # Companion tools: slash-command registration, invite URL, live source health check.
    for tool in deploy-commands invite-url check-sources check-radar generate-emojis emoji-install expression-install setup-repair initialize admin bluesky-login; do
      makeWrapper ${lib.getExe nodejs_26} $out/bin/epoch-$tool \
        --add-flags $out/lib/node_modules/epoch-bot/dist/scripts/$tool.js
    done
    # Radar Intel reads text in publicly published screenshots with Tesseract (optional at runtime).
    wrapProgram $out/bin/epoch-bot --suffix PATH : ${lib.makeBinPath [ tesseract ]}
  '';

  meta = {
    description = "EPOCH — autonomous Discord community infrastructure and intelligence network";
    homepage = "https://github.com/r3dg0d/epoch-bot";
    license = lib.licenses.mit;
    mainProgram = "epoch-bot";
    platforms = lib.platforms.linux ++ lib.platforms.darwin;
  };
}
