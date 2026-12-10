# Kairo — The Next Epoch's mascot

![Kairo](reference/kairo-hero.png)

**Kairo** (from *kairos*, the Greek word for the opportune moment) is a small hovering synthetic companion:
an ivory shell, a dark face screen with signal-blue eyes, two free-floating mitten hands, receiver fins, and a
tilted gold **orbit ring** with a **spark** riding it like a small moon. The ring is an epoch turning; the spark
is the next idea. It slows when Kairo is thinking, flares when it is delighted, and dims when something is wrong.

**Personality:** curious, upbeat, a little earnest, never smug. It shows up early, asks good questions, reads
the source before getting excited, and celebrates other people's breakthroughs louder than its own.

Kairo complements the official Epoch emblem. It never replaces the logo, and the bot's avatar, server icon and
banner stay as they are.

## Files

| Path | What |
|---|---|
| `concepts/concept-board.png` | The six concepts (Kairo, Glyph, Bloom, Axon, Lattice, Vela): art, three expressions, silhouette, palette, 48/32/22 px previews, scores |
| `reference/kairo-reference.png` | Front, side and rear views, proportions, palette, 12 expressions, backstory, usage guidelines |
| `reference/kairo-expressions.png` | Every Kairo emoji (first frame) |
| `reference/kairo-hero.png` | 1024 px transparent hero render |
| `source/*.svg` | Editable vector sources: Kairo views and the six concepts |
| `../emojis/generated/{static,animated}/kairo*` | 6 static + 51 animated emojis (128 px PNG/GIF) |
| `../stickers/animated/kairo-*.png` | 6 animated stickers (320 px APNG) |
| `../soundboard/optimized/kairo-*.mp3` | 5 sounds in Kairo's chirp voice |

## Making new Kairo art

Everything is generated from one parametric rig, so new poses stay exactly on-model:

- `src/emojis/art/kairo.ts`: `kairo({ eyes, mouth, hands, look, tilt, stretch, orbit, spark, thrust, screen, … })`
  returns emoji-kit layers. 18 eye shapes, 10 mouths, 7 hand shapes, free hand placement.
- `src/emojis/catalog/mascot.ts`: the emoji set. An animation is a pure function of phase `t ∈ [0, 1)` and must
  loop seamlessly; the generator rejects flashing, near-duplicates and oversized files.
- `src/stickers/art/mascot.ts`: stickers reuse the emoji animations at sticker scale with a caption.
- `scripts/generate-soundboard.py` (`kairo-*`): Kairo's voice is a soft pulse tone through vowel formants with
  pitch glides; original, not modelled on any existing character or person.
- `src/mascot/concepts.ts`: the concept exploration.

Regenerate: `npm run emojis:generate`, `npm run stickers:generate`, `npm run mascot:generate`, and
`nix develop .#expressions --command python scripts/generate-soundboard.py --only kairo-hello,… --no-voice`.

## Usage guidelines

- Keep the keyline, the orbit ring and the spark: together they are the silhouette. Keep the face screen dark.
- One clear expression per image; props stay smaller than Kairo's head.
- Kairo is a companion, not an oracle: no worship poses, divine light or "all-knowing" framing. The ring is an
  orbit, not a halo.
- Minimum size 22 px. On light backgrounds the keyline does the work; no drop shadows.
- Never redraw Kairo by hand for production assets: compose a new pose with the rig.

## Why 2D

A 3D Blender model was considered. The existing 193-emoji house style is flat vector art with an obsidian
keyline; a rendered 3D character would clash with it at 22–48 px and could not share its exact palette and line
weights. The parametric 2D rig keeps every asset on-model, is fully reproducible in CI, and can be rendered at
any size (the hero is 1024 px). A 3D model for video and merchandise can be built later from the turnaround.
