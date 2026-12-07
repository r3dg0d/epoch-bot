# Member welcomes

Enable Discord's **Send a random welcome message when someone joins this server** option and select the desired system messages channel. EPOCH needs to view and post to that channel. Install the existing EPOCH `welcome-to-epoch` server sticker if it is not already registered.

As server owner, run `/member-welcomes preview` to preview copy privately, and `/member-welcomes enable` to start welcoming future joins. Use `status` to check readiness or `disable` to pause. It starts off, never backfills, and won't follow the system channel if an admin changes it. The owner must enable again in that case.

The bot puts the existing sticker and a short greeting in the **same** message, alongside Discord’s system join notice. Discord does not support referencing a system message as a reply via its public Create Message API. This feature sends no pings or DMs.

When someone already has a recognized, self-assigned public interest role, EPOCH can use an allowlisted topic label to direct the question. Otherwise it asks an open question about science or the future, without guessing interests from a username, profile, or invite. The SI gateway receives only the generic prompt and up to two topic labels, never the member's name, ID, message, or bio. It only uses zero-cost routes and has a non-AI fallback. At most three greetings are sent per server per minute, with no repeat greeting for one member within ten minutes of the same process. The feature stores only its enabled channel, not profiles.
