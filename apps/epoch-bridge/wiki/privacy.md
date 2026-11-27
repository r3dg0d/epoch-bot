# EPOCH Bridge — Privacy Policy

*Last updated: 27 November 2026 (v0.0.2)*

EPOCH Bridge (Reddit app **u/thenextepochai**) is a moderator tool for r/TheNextEpoch, operated by the moderators of The Next Epoch. This
policy describes exactly what the app processes.

## What the app sends, and when

When a new post in r/TheNextEpoch passes Reddit's safety checks, the app sends to The Next Epoch's own
Discord server (through a Discord webhook):

- the post's ID, title, permalink and flair;
- the author's Reddit username;
- up to 300 characters of the post text (omitted for NSFW or spoiler posts);
- the post's thumbnail address, only if it is hosted on Reddit's own image servers;
- whether the post is marked NSFW or spoiler, and when it was created.

When a post is deleted or removed, the app sends only its ID, so the Discord notice can be taken down.

Only if a moderator turns on comment reporting: a new comment's ID, its post ID, the author's username,
up to 300 characters of the comment and its permalink; and, when a comment is removed, only its ID and its
post's ID. Comments Reddit flags as spam or deleted are not sent.

Every 30 minutes: the app version and the subreddit's member count.

When a moderator publishes an approved post: the new post's ID and permalink, so EPOCH can confirm it.

The app does **not** collect or send votes, browsing data, subscriptions, private messages, profile data,
IP addresses, or anything from other subreddits.

## Where the data goes

Data goes only to The Next Epoch's Discord server, where EPOCH (the community's bot) reads it, shows a
short public notice in the server's Reddit channel, and deletes the original webhook message.

EPOCH keeps, for at most **90 days**: post IDs, titles, author usernames, flairs and permalinks (to show
recent posts and remove notices of removed posts), comment and post IDs of comment notices (only if comment
reporting is on; no comment text), and technical receipts (event ID, type, time, status) used to prevent
duplicates. Member counts are kept as aggregate statistics. Post text previews are not
stored by EPOCH.

Discord's own privacy policy applies to content displayed in Discord.

## What we never do

- We never sell, license or share the data with anyone else.
- We never use Reddit data to train machine-learning or AI models, and EPOCH does not send Reddit content
  to AI services.
- We never profile, track or surveil users.

## Storage inside Reddit

The app uses Reddit's Devvit storage only for: records of which approved posts were published (to prevent
duplicates), a short-lived lock while publishing, the time of the last heartbeat, and a queue of notices
waiting to be delivered if Discord is temporarily unavailable (kept at most 24 hours).

## Contact

Questions or requests (for example, removal of a notice): [message the moderators of r/TheNextEpoch](https://www.reddit.com/message/compose?to=r/TheNextEpoch).
