# EPOCH Bridge

*Reddit app name: `thenextepochai` (posts appear as u/thenextepochai).*

**EPOCH Bridge connects r/TheNextEpoch with The Next Epoch's Discord community.** It is a small moderator
tool built for one community: ours. It does two things:

1. **New posts → Discord.** When a new post in r/TheNextEpoch passes Reddit's safety checks, EPOCH Bridge
   tells EPOCH (our Discord bot) about it, and EPOCH shows a short notice in our Discord with a
   **View Discussion** button that opens the post on Reddit. If the post is later removed, the notice
   is taken down.
2. **Approved posts → Reddit (moderators only).** Administrators of The Next Epoch prepare and approve
   posts in Discord (for example, a summary of a new research paper). A moderator of r/TheNextEpoch can
   then publish an approved post here with **Mod Tools → Publish EPOCH draft**, by pasting the signed
   code EPOCH provides. Nothing is ever posted without a moderator doing this.

It is for the moderators of r/TheNextEpoch. Members do not need to do anything, and the app has no
user-facing screens.

### Important operational notes

- **Safety first:** only posts that pass Reddit's safety verification (`onPostCreate`) are reported;
  posts Reddit flags as spam or deleted are skipped.
- **No automatic posting:** EPOCH Bridge only posts to Reddit when a moderator submits a valid, signed
  code. A code works once, only for r/TheNextEpoch, and only within 24 hours of approval. Posts are made
  by the app account and are never made on behalf of a user.
- **No voting, messaging or moderation actions.** The app does not vote, send messages, follow users,
  remove content or change any settings.
- **Comments are off by default.** A moderator can turn on "Also report new comments" in the app
  settings; EPOCH must also have comment notices enabled.
- **Minimal data** (see [PRIVACY.md](PRIVACY.md)): only what a notice needs is sent.

## How it works

```text
r/TheNextEpoch ──(new post passes safety checks)──► EPOCH Bridge
EPOCH Bridge ──(signed message, Discord webhook)──► EPOCH's private staff channel
EPOCH ──(verifies signature, removes the message)──► short notice in the public #reddit-feed channel
```

Every message EPOCH Bridge sends is signed with a shared secret (HMAC-SHA256) and time-stamped, so EPOCH
ignores anything forged, altered, replayed or from another subreddit. Every 30 minutes EPOCH Bridge sends
a heartbeat and the subreddit's member count so EPOCH can show when the connection stops working.

## Setup (moderators of r/TheNextEpoch)

1. Install EPOCH Bridge in r/TheNextEpoch (an unlisted app — only installable by this community).
2. The developer stores two secrets with the Devvit CLI (they are encrypted and never shown in the UI):
   ```sh
   npx devvit settings set discordWebhookUrl     # webhook of EPOCH's private staff channel
   npx devvit settings set signingSecret         # the same secret EPOCH uses (REDDIT_BRIDGE_SECRET)
   ```
   During a secret rotation, also set `signingSecretPrevious` until EPOCH has the new secret.
3. Optional: in the app's subreddit settings, turn on **Also report new comments**.

That's all. EPOCH shows the connection state with `/reddit-admin status` in Discord.

### Publishing an approved post

1. In Discord, an administrator approves a draft; its review card offers a **Reddit hand-off code**.
2. In r/TheNextEpoch, open the subreddit menu (Mod Tools) → **Publish EPOCH draft**.
3. Paste the code and press **Publish**. You'll see a confirmation; EPOCH marks the draft as published.
   Pasting the same code again shows "Already published" instead of posting twice.

## Fetch Domains

The following domains are requested for this app:

- `discord.com` — Used to deliver signed post notifications and heartbeats to The Next Epoch's own
  Discord server through a Discord webhook (`https://discord.com/api/webhooks/…`). No other Discord API
  is called, and no data is fetched from Discord.

## External endpoints (not enabled)

The code contains a `/external/publish` route that would let EPOCH submit approved posts directly, without
a moderator pasting a code. It is **not declared in `devvit.json`** and therefore not reachable. It will
only be enabled if Reddit grants this app the External Endpoints feature, and it would still require
EPOCH's signature and only post to r/TheNextEpoch.

## Development

Requires Node.js 24.18 or newer.

```sh
npm install
npm run check      # type-check + unit tests (no network)
npm run build      # vite build → dist/server/index.cjs
npx devvit playtest  # in a private test subreddit (fewer than 200 members)
```

## Support

Questions or problems: message the moderators of r/TheNextEpoch.

Terms: [TERMS.md](TERMS.md) ([wiki](https://www.reddit.com/r/TheNextEpoch/wiki/epoch-bridge/terms)) · Privacy: [PRIVACY.md](PRIVACY.md) ([wiki](https://www.reddit.com/r/TheNextEpoch/wiki/epoch-bridge/privacy))
