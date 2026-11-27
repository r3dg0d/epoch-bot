{
  description = "EPOCH — autonomous Discord community infrastructure and intelligence network";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-26.05";

  outputs =
    { self, nixpkgs }:
    let
      systems = [
        "x86_64-linux"
        "aarch64-linux"
        "aarch64-darwin"
      ];
      forAll = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
    in
    {
      packages = forAll (pkgs: rec {
        epoch-bot = pkgs.callPackage ./nix/package.nix { };
        default = epoch-bot;
      });

      apps = forAll (pkgs: {
        default = {
          type = "app";
          program = nixpkgs.lib.getExe self.packages.${pkgs.stdenv.hostPlatform.system}.default;
        };
      });

      devShells = forAll (pkgs: {
        default = pkgs.mkShell {
          packages = [
            pkgs.nodejs_26
            pkgs.sqlite
            pkgs.nixfmt-rfc-style
          ];
          shellHook = ''
            export NODE_OPTIONS="--disable-warning=ExperimentalWarning"
            echo "EPOCH dev shell — npm ci && npm run check"
          '';
        };
        # Asset generation only (stickers, soundboard, gallery) — never part of the production package.
        # Kokoro-82M weights (Apache-2.0, ~330 MB) are fetched from Hugging Face on first voice render.
        expressions = pkgs.mkShell {
          packages = [
            pkgs.nodejs_26
            pkgs.ffmpeg
            pkgs.sox
            (pkgs.python3.withPackages (ps: [
              ps.numpy
              ps.scipy
              ps.soundfile
              ps.kokoro
              ps.spacy-models.en_core_web_sm
            ]))
          ];
          shellHook = ''
            export NODE_OPTIONS="--disable-warning=ExperimentalWarning"
            echo "EPOCH expressions shell — npm run stickers:generate · python scripts/generate-soundboard.py · npm run expressions:gallery"
          '';
        };
      });

      nixosModules.default = import ./nix/module.nix self;
      nixosModules.epoch = self.nixosModules.default;

      checks = nixpkgs.lib.genAttrs [ "x86_64-linux" "aarch64-linux" ] (
        system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
          pkg = self.packages.${system}.default;
        in
        {
          package = pkg;
          # Full typecheck + lint + unit/integration suite inside the Nix sandbox (mocked; no network).
          tests = pkg.overrideAttrs (old: {
            pname = "epoch-bot-tests";
            doCheck = true;
            checkPhase = ''
              runHook preCheck
              npm run typecheck
              npm test
              runHook postCheck
            '';
          });
          # The NixOS module evaluates and renders a hardened unit.
          module =
            let
              sys = nixpkgs.lib.nixosSystem {
                inherit system;
                modules = [
                  self.nixosModules.default
                  {
                    services.epoch = {
                      enable = true;
                      environmentFile = "/run/secrets/epoch.env";
                      settings.intelligence.enabled = true;
                    };
                    boot.loader.grub.enable = false;
                    fileSystems."/" = {
                      device = "none";
                      fsType = "tmpfs";
                    };
                    system.stateVersion = "26.05";
                  }
                ];
              };
            in
            pkgs.writeText "epoch-module-check" sys.config.systemd.units."epoch.service".text;
        }
      );

      formatter = forAll (pkgs: pkgs.nixfmt-rfc-style);
    };
}
