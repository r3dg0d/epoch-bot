# Radar implementation checkpoint

Branch is `feature/epoch-radar`, based on `eb5a61b` from `origin/main`. The scanner and manual review integration are in `d8aab39`. Hybrid publication and the update to the evidence policy are in `be9db1a`. Publication fallback and packaging corrections are in `af099ef`. Use `git log -6 --oneline` to see the documentation and verification commit on the branch tip.

## Completed

- [x] Audited the clean upstream checkout, including existing migrations, provisioning, moderation, scheduler, publishing, SI, deployment and operational paths.
- [x] Recorded the 557-test Node 26 baseline before implementation.
- [x] Added opt-in configuration and migrations 033 and 034, shared SQLite backups, FTS5 and durable source and publication checkpoints.
- [x] Built bounded acquisition, checksum verification, private atomic caching, isolated static analysis, historical comparison, normalized evidence and lineage deduplication.
- [x] Integrated verified npm, PyPI, public GitHub snapshots and release metadata, Hugging Face metadata and a pinned public OpenAPI document.
- [x] Added guild-scoped Radar commands, provisioned channels and notification roles, review queues, corrections, Discord delivery recovery and EIN report sections.
- [x] Added explicit manual, disabled, hybrid and confirmed-only modes, mandatory automatic verification gates, Flash alerts, and verified official follow-ups.
- [x] Added offline regression fixtures for unsafe archives, checksums, model evidence, provenance, score gates, guild isolation, activation, pause/resume, corrections and lost Discord responses.

## Validation on December 6, 2026

- `npm ci` succeeded. The existing npm development dependency audit reports persisted; the production-only audit returned zero reported vulnerabilities.
- `npm run check` passed type checking, lint, formatting, all 596 tests and the production build on Node 26.
- `nix flake check` and `nix build` passed on x86_64 Linux. The package source set now contains the Bridge fixtures used by the existing offline suite.
- The Docker image built locally. A read-only, network-disabled container listed the 30 sources and analyzed an offline artifact with the packaged worker.
- All 30 checked-in source IDs passed the metadata command. Public artifact smoke checks completed for npm, PyPI, DeepSeek GitHub, Hugging Face and the OpenAI OpenAPI file. The Meta Llama archive was rejected for a link or special member, as required by the archive policy.
- The OpenAPI smoke test analyzed the 5.32 MB JSON snapshot within the configured budgets and recorded partial parser coverage.

## Coverage and operational limits

- Tests use crafted local artifacts and a fake Discord API. Real metadata and artifact checks are run separately, using public read-only endpoints.
- SQLite stores the durable evidence and publication history. The cache contains raw artifacts and has a separate retention boundary.
- Some official archives contain member types outside the allowed parser policy. These acquisitions fail closed. Large or unsupported file content may be omitted within a successful scan; this reduces automatic-publication eligibility.
- The first scan samples recent tips by version lane. The metadata and scheduled cadence are bounded, so long periods offline can miss GitHub updates outside the provider window.
- OpenAPI and public catalog metadata are covered. Direct consumer application bundles, VS Code distributions, APK and desktop channels still need verified automated access policies and source-specific distribution adapters.
- Moderator approval, rejection, evidence requests, and corrections are available. Fine-grained editorial rewrite and duplicate merge need a guild-scoped editing and re-review flow.
- Live Discord behavior and long-running deployment performance require an authorized test environment. This branch was developed with fixture data and read-only public source checks.

## Resume here

Use `npm run check`, `nix flake check` and the read-only source command before expanding an approved registry entry. For new source types, start with a documented public distribution and fixture its access policy, bounds, provenance and false positives. Evaluate technical lineage before granting eligibility for automatic publication.
