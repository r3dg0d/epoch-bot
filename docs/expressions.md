# Community expressions: stickers & soundboard

The Next Epoch has its own visual and auditory culture: **136 custom emojis** (see `/emoji`), **79 stickers**
(67 static, 12 animated) and **70 soundboard sounds** (15 system sounds, 20 reactions, 35 EPOCH voice lines).
Everything is original and generated reproducibly from source in this repository.

## Browse

Open `assets/expressions-gallery.html` in a browser (no server needed): search, category and priority
filters, audio playback with waveforms, durations, sizes and (when generated with `--db`) installation status.
Contact sheets: `assets/stickers/previews/sheet-*.png`.

## Commands (administrators only)

| Command | What it does |
|---|---|
| `/sticker setup [preset]` · `/soundboard setup [preset]` | Check capacity, plan the recommended preset, confirm to upload |
| `/sticker preview` · `/soundboard preview` | Read-only plan (+ contact sheets for stickers) |
| `/sticker list [category]` · `/soundboard list` | The collection, with installed marks and priorities |
| `/sticker install [preset] [names]` | Install a preset or chosen assets (comma-separated names/slugs) |
| `/sticker remove names` | Delete EPOCH-installed assets — never anyone else's |
| `/sticker sync` | Reconcile the registry with Discord (no uploads) |
| `/sticker repair` | Re-install missing or outdated EPOCH assets |
| `/sticker export` | Zip of the files plus a manifest with this server's Discord IDs |
| `/sticker status` | Installed / missing / outdated, last run |
| `/expressions setup · preview · status · sync · repair` | Stickers and sounds together (emojis via `/emoji`) |
| `/setup run expressions:true` | After provisioning, offer the essential stickers and sounds |

Every change is shown as a plan and runs only after the invoking administrator presses **Confirm**
(single-use token, permission re-checked at click time). Only the generated catalogue can be uploaded —
there is no file-upload option. Operator CLI: `epoch-expression-install --guild <id> --kind sticker|sound [--preset …|--names …] [--yes]`.

## Capacity and presets

Discord documents five free sticker slots and says boosts add more; the soundboard limit is not published in
the developer docs. EPOCH estimates slots from the boost tier (stickers 5/15/30/60, sounds 8/24/36/48) and
treats Discord's "maximum reached" error as authoritative: the run stops cleanly and the rest are deferred.

* **essential** — official branding, welcome, accelerate and the most-used reactions; core system and voice sounds
* **standard** — priority 1–2, static only
* **complete** — everything, including animated stickers

Assets that do not fit stay in the repository for later. EPOCH never buys boosts or paid services.

## Safety guarantees

* EPOCH only modifies or deletes assets recorded in its own registry (or bot-created assets it adopts).
  A name already used by someone else's sticker/sound is reported and skipped.
* Uploads are idempotent (file SHA-256 per asset); a `pending` marker plus `sync` recovers interrupted uploads
  without duplicates. Transient errors retry with backoff; rate limits are handled by discord.js REST.
* Soundboard sounds are **never played automatically** — they are for members to trigger.
* `/initialize` attaches a sticker only when a message is first posted and the sticker is installed:
  welcome → *Welcome to Epoch*, recruitment → *Founding Member*, announcements → *Build the Future*.

## Regenerating

```sh
nix develop .#expressions
npm run stickers:generate                       # stickers → assets/stickers (validated; contact sheets)
python scripts/generate-soundboard.py           # sounds → assets/soundboard (masters, optimised MP3, manifest)
npm run expressions:gallery                     # assets/expressions-gallery.html
npm run stickers:check                          # verify committed sticker files match the generator
```

### Stickers
Vector compositions on a 256-unit grid (`src/stickers/art/*`) built on the emoji kit — same palette, obsidian
keyline house style, the Synth mascot and the **traced original emblem**. Typography: Jost (SIL OFL, `assets/fonts`).
Rendered with resvg to 320×320 PNG; animations are palette APNGs with changed-region frames (≤ 512 KiB, ≤ 5 s,
seamless loops, checked for flashing). Validation: dimensions, transparent corners, uniform padding, size, names.

### Soundboard
`scripts/generate-soundboard.py`: procedural synthesis (additive/FM bells, filtered noise, glides, formant
"robot" voices, algorithmic reverb; seeded) and **Kokoro-82M** voice lines using a *blended* fictional voice
embedding (no real person's voice is cloned) with a restrained synthetic chain. Mastering: DC removal, silence
trim, fades, ITU-R BS.1770-4 loudness normalisation to −18 LUFS, 4×-oversampled true-peak limiting (−1.5 dBTP),
clipping check, independently re-measured with FFmpeg's EBU R128 meter. Output: 48 kHz MP3 160 kb/s,
0.5–4.4 s, ≤ 90 KiB each. "Epoch" is pronounced *EP-ock* (/ˈɛpɑk/). WAV masters (`assets/soundboard/masters`,
~38 MB) are reproducible and git-ignored. Voice lines are entertainment, not factual announcements.
