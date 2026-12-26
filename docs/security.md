# Security model

| Threat | Mitigation |
|---|---|
| **Unauthorised administrative actions / privilege escalation** | Every slash command, button, select menu and modal is authorised server-side (`security/authz.ts`) from a freshly fetched member (guild ownership, resolved permissions, managed staff role IDs) — never from client-supplied data. `default_member_permissions` is only a UI hint. Unknown subcommands fall back to the command's level. Confirmations re-check privilege at click time. |
| **Moderation abuse** | Role-hierarchy checks against both the moderator and EPOCH; nobody can act on themselves, the owner or EPOCH. Every action is a persisted case in a log channel; cases can be reverted; members can appeal. |
| **Component replay** | Privileged buttons carry an opaque 128-bit token stored server-side, bound to guild + user + action, single-use (atomic `UPDATE … WHERE used_at IS NULL`) and expiring. Verification challenges are likewise single-use, user-bound and consumed *before* being scored. Custom IDs are validated against a strict grammar. |
| **Permission escalation via roles** | Interest/notification roles carry zero permissions; role menus accept only template keys from the matching group. Roles are created with at most the permissions EPOCH itself holds. EPOCH never requests Administrator. |
| **SQL injection** | All queries are parameterised; dynamic SQL only ever interpolates fixed column lists. FTS5 queries quote each user term and drop FTS operators. |
| **Prompt injection** | Untrusted content is wrapped in randomly-tagged envelopes (look-alike tags are stripped) that the system prompt declares to be data. Model output is schema-validated (Zod); evidence can only be downgraded; institutions must be grounded in the record; scores are capped by evidence regardless of model output; exceptional items need human approval. The assistant has no tools and no Discord privileges, and its output is mention-sanitised. |
| **SSRF via configurable endpoints** | `security/net.ts`: http(s) only, no credentials in URLs, local hostnames rejected, and a custom DNS `lookup` that refuses private/loopback/link-local/CGNAT/multicast/reserved addresses *at connect time* (defeats DNS rebinding). Every redirect hop is re-validated; responses are size- and time-limited. Local model servers require the operator flag `SI_ALLOW_PRIVATE_ENDPOINT`. Attachments for `/setup restore` are fetched through the same client. |
| **Malicious URLs / phishing** | Heuristics for brand homoglyphs, one-edit typos, punycode, masked links, raw IPs and risky TLDs with lure text. Matches are removed and queued for review, never auto-banned. |
| **Hostile feeds** | XML parsed with DOCTYPE/processing instructions ignored; HTML stripped to text; fields length-clipped; metadata only. |
| **Resource exhaustion** | Per-user command and feature rate limits, bounded in-memory structures with sweeping, Discord cache limits, response caps, job-queue throttling, posting caps, systemd `MemoryMax`/`CPUQuota`/`TasksMax`. |
| **Accidental destructive operations** | `/setup` never deletes; preview + single confirmation; lockdown is reversible from a snapshot; purge is limited to 100 messages; restores require confirmation. |
| **Emoji management** | EPOCH requests *Create Expressions*, not *Manage Expressions*, so Discord itself prevents it from editing or deleting emojis it did not create. Additionally, removal, rename and replacement are planned only for emojis in EPOCH's registry or reported as created by EPOCH. Name collisions with other emojis are skipped. All `/emoji` changes are admin-only, previewed, and confirmed with a single-use token. |
| **Secret leakage** | Secrets only via environment/EnvironmentFile (read by systemd as root); config printing is redacted; Pino redaction paths plus a scrubber for Discord tokens, API keys and bearer headers; `.env`, databases and backups are git-ignored; backups are mode 0600. |
| **Platform abuse** | Official bot API only — no self-bots, user tokens, or restriction bypasses. |

## Data inventory and retention

| Data | Purpose | Retention |
|---|---|---|
| Verification state, events | gatekeeping, audit | events 180 days (configurable) |
| Challenge hashes | anti-bot check | 24 hours |
| Join events (account creation time) | raid detection | 14 days |
| Moderation cases, reports, appeals | community safety | kept (deleting a member's other data does not delete cases) |
| Anti-spam review copies of removed messages | false-positive recovery | scrubbed after 30 days |
| Horizon Challenge entries, revisions and assessments | public by design | permanent |
| Horizon Challenge drafts | visible only to their author | until submitted, or results are final |
| Horizon Challenge ballots | five scores per entry; never shown, logged or audited | until `/config forget-member` |
| Member statistics | aggregate counts only, never content | until `/config forget-member` |
| SI conversation history | optional (off by default) | 7 days (configurable); deleted on opt-out |
| Anonymous suggestions | author stored only as a keyed HMAC | kept |
| Research library | metadata, links, generated summaries — no full articles | kept; irrelevant/duplicate items pruned after 30 days |
| Audit log | staff actions | 365 days |

EPOCH never collects passwords, Discord tokens, government identification or biometric data. Completing verification does not prove real-world identity.

## Public artifact analysis

Radar pins public distribution hosts and source paths, checks HTTPS and DNS results at connection time, and enforces the URL policy on every redirect. Its transport forwards only content negotiation and conditional request headers. Archive readers reject path traversal, links, encrypted members and special files. Compressed and unpacked bytes, individual entries, path depth, file count, parser heap and wall time all have independent bounds. The parser uses an empty environment and examines bytes as data.

Radar hashes each download in transit and verifies available registry checksums. Unrecognized formats and partial analysis reduce coverage. Suspected credentials suppress excerpts, disqualify automatic publication and cause the raw artifact to be removed from the cache. Discord receives structured excerpts, and sends have mention parsing disabled except for the explicitly configured opt-in role. SQLite statements bind data, and revision decisions and publication reservations are guild-scoped.

## Reporting vulnerabilities

Please open a private security advisory on the repository rather than a public issue.
