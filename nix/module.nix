self:
{
  config,
  lib,
  pkgs,
  ...
}:

let
  cfg = config.services.epoch;
  yaml = pkgs.formats.yaml { };
  configFile = yaml.generate "epoch-config.yaml" cfg.settings;
in
{
  options.services.epoch = {
    enable = lib.mkEnableOption "EPOCH, the Discord community infrastructure bot";

    package = lib.mkOption {
      type = lib.types.package;
      default = self.packages.${pkgs.stdenv.hostPlatform.system}.default;
      defaultText = lib.literalExpression "epoch-bot.packages.\${system}.default";
      description = "The EPOCH package to run.";
    };

    environmentFile = lib.mkOption {
      type = lib.types.str;
      example = "/run/secrets/epoch.env";
      description = ''
        Path to an EnvironmentFile containing secrets (at least DISCORD_TOKEN and DISCORD_CLIENT_ID;
        optionally SI_API_KEY, NCBI_API_KEY, …). Read by systemd as root before privileges are dropped,
        so it can stay mode 0400 root:root. Use a string path (not a Nix path) so the secret never
        enters the world-readable Nix store.
      '';
    };

    dataDir = lib.mkOption {
      type = lib.types.str;
      default = "/var/lib/epoch";
      description = "Persistent state: SQLite database, job queues, research library, Radar artifact cache and backups.";
    };

    user = lib.mkOption {
      type = lib.types.str;
      default = "epoch";
      description = "Unprivileged user the service runs as.";
    };

    group = lib.mkOption {
      type = lib.types.str;
      default = "epoch";
      description = "Group the service runs as.";
    };

    logLevel = lib.mkOption {
      type = lib.types.enum [ "fatal" "error" "warn" "info" "debug" "trace" ];
      default = "info";
      description = "Log level (logs go to the journal).";
    };

    settings = lib.mkOption {
      type = yaml.type;
      default = { };
      example = lib.literalExpression ''
        {
          setup.preset = "standard";
          timezone = "America/Los_Angeles";
          verification.minAccountAgeDays = 7;
          intelligence.enabled = true;
          si = {
            enabled = true;
            provider = "llamacpp";
            baseUrl = "http://127.0.0.1:8080/v1";
            model = "local";
            allowPrivateEndpoint = true;
          };
        }
      '';
      description = ''
        Non-secret configuration, rendered to config.yaml (see config.example.yaml for every key).
        Secrets belong in {option}`services.epoch.environmentFile`.
      '';
    };

    resources = {
      memoryMax = lib.mkOption {
        type = lib.types.str;
        default = "1G";
        description = "systemd MemoryMax for the bot process.";
      };
      cpuQuota = lib.mkOption {
        type = lib.types.nullOr lib.types.str;
        default = "200%";
        description = "systemd CPUQuota (null for unlimited).";
      };
    };

    allowLocalInference = lib.mkOption {
      type = lib.types.bool;
      default = true;
      description = ''
        Permit connections to loopback (e.g. a llama.cpp or Ollama server on 127.0.0.1). EPOCH's own
        SSRF guard still blocks private addresses unless `si.allowPrivateEndpoint` is set.
      '';
    };
  };

  config = lib.mkIf cfg.enable {
    users.users.${cfg.user} = lib.mkIf (cfg.user == "epoch") {
      isSystemUser = true;
      group = cfg.group;
      home = cfg.dataDir;
      description = "EPOCH Discord bot";
    };
    users.groups.${cfg.group} = lib.mkIf (cfg.group == "epoch") { };

    systemd.tmpfiles.rules = [
      "d ${cfg.dataDir} 0700 ${cfg.user} ${cfg.group} -"
      "d ${cfg.dataDir}/backups 0700 ${cfg.user} ${cfg.group} -"
    ];

    systemd.services.epoch = {
      description = "EPOCH — The Next Epoch community infrastructure";
      wantedBy = [ "multi-user.target" ];
      wants = [ "network-online.target" ];
      after = [ "network-online.target" ];
      restartTriggers = [ configFile ];

      environment = {
        NODE_ENV = "production";
        NODE_OPTIONS = "--disable-warning=ExperimentalWarning";
        CONFIG_PATH = "${configFile}";
        DATABASE_PATH = "${cfg.dataDir}/epoch.db";
        BACKUP_DIR = "${cfg.dataDir}/backups";
        LOG_LEVEL = cfg.logLevel;
        HOME = cfg.dataDir;
      };

      serviceConfig = {
        Type = "simple";
        ExecStart = lib.getExe cfg.package;
        EnvironmentFile = cfg.environmentFile;
        User = cfg.user;
        Group = cfg.group;
        WorkingDirectory = cfg.dataDir;
        Restart = "on-failure";
        RestartSec = 10;
        # Exit code 78 (EX_CONFIG) means invalid configuration: do not restart-loop.
        RestartPreventExitStatus = 78;
        TimeoutStopSec = 30;

        MemoryMax = cfg.resources.memoryMax;
        CPUQuota = lib.mkIf (cfg.resources.cpuQuota != null) cfg.resources.cpuQuota;
        TasksMax = 256;

        # Hardening (MemoryDenyWriteExecute is intentionally off: V8's JIT needs W+X pages).
        NoNewPrivileges = true;
        CapabilityBoundingSet = "";
        AmbientCapabilities = "";
        ProtectSystem = "strict";
        ProtectHome = true;
        ReadWritePaths = [ cfg.dataDir ];
        PrivateTmp = true;
        PrivateDevices = true;
        PrivateUsers = true;
        ProtectKernelTunables = true;
        ProtectKernelModules = true;
        ProtectKernelLogs = true;
        ProtectControlGroups = true;
        ProtectClock = true;
        ProtectHostname = true;
        ProtectProc = "invisible";
        ProcSubset = "pid";
        RestrictNamespaces = true;
        RestrictRealtime = true;
        RestrictSUIDSGID = true;
        RemoveIPC = true;
        LockPersonality = true;
        SystemCallArchitectures = "native";
        SystemCallFilter = [
          "@system-service"
          "~@privileged"
          "~@resources"
        ];
        RestrictAddressFamilies = [
          "AF_INET"
          "AF_INET6"
          "AF_UNIX"
        ];
        IPAddressDeny = lib.mkIf (!cfg.allowLocalInference) [ "localhost" ];
        UMask = "0077";
      };
    };
  };
}
