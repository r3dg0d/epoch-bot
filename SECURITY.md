# Security policy

EPOCH runs with real permissions in a live Discord community, so security reports are welcome and taken
seriously. Please report vulnerabilities privately rather than in public issues, discussions or Discord channels.

## How to report

Use GitHub's private vulnerability reporting: open the **Security** tab of this repository and choose
**Report a vulnerability**. Only the maintainer can see the report.

Please include:

- what is affected (the bot, the EPOCH Bridge Devvit app in `apps/epoch-bridge`, the NixOS module, or the
  Docker image) and the commit or version;
- steps to reproduce, ideally against your own test server and test bot application;
- the impact you expect, for example privilege escalation, bypassing verification or moderation, leaking
  secrets or member data, server-side request forgery, or replaying privileged controls.

Never include real tokens, passwords or other members' personal data in a report. If you came across a live
secret, say where you saw it and the maintainer will rotate it.

## Scope

In scope:

- authorisation checks on slash commands, buttons, menus and modals;
- confirmation tokens and other one-time controls;
- the HTTP client's SSRF protections, link handling and content fetching;
- secret handling, logging and redaction;
- data retention, export and deletion (`/my-data`, `/config forget-member`);
- the EPOCH Bridge's request signing and hand-off between Reddit and Discord;
- the hardened systemd service in `nix/module.nix` and the Docker setup.

Out of scope:

- vulnerabilities in Discord, Reddit, Bluesky or other third-party platforms (report those to the platform);
- social engineering of server staff, and spam or raids that do not exploit a flaw in EPOCH;
- denial of service that needs more traffic than Discord's own rate limits allow;
- findings that only apply to deployments that changed EPOCH's default security settings.

## Testing rules

- Test against your own Discord server and your own bot application. Do not test against The Next Epoch's
  server, its members or its production bot.
- Do not access, modify or keep other people's data. Stop and report as soon as you have shown the issue.
- Keep the details private until a fix is released.

## What to expect

EPOCH is maintained by one person, so responses are best-effort. You can expect an acknowledgement, a fix on
`main` for confirmed issues, and credit for the find if you want it.

## Supported versions

Only the latest commit on `main` receives security fixes.

See [docs/security.md](docs/security.md) for the threat model and the protections already in place.
