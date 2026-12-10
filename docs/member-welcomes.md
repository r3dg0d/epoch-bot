# Member welcomes

Enable Discord's **Send a random welcome message when someone joins this server** option and select the desired system messages channel. EPOCH needs to view and post to that channel. Install the existing EPOCH `welcome-to-epoch` server sticker if it is not already registered.

As server owner, run `/member-welcomes preview` to preview copy privately, and `/member-welcomes enable` to start welcoming future joins. Use `status` to check readiness or `disable` to pause. It starts off, never backfills, and won't follow the system channel if an admin changes it. The owner must enable again in that case.

The bot puts the existing sticker and a short greeting in the **same** message, alongside Discord’s system join notice. Discord does not support referencing a system message as a reply via its public Create Message API. This feature sends no pings or DMs.

Each greeting says first that it comes from EPOCH's automated welcome bot, not a person, so new members know they don't need to reply to it. It then welcomes the member and ends with an optional icebreaker in small text ("only if you feel like it"). The icebreaker is picked at random from a curated bank of more than 150 questions (`src/community/icebreakers.ts`), and the same question is never reused within the last 60 welcomes in a server. If the member already holds a recognized, self-assigned public interest role, the question comes from that topic. Otherwise it is a general question about science, technology or the future. Nothing is guessed from a username, profile or invite, and no AI model is called. At most three greetings are sent per server per minute, and a member gets no repeat greeting within ten minutes from the same process. The feature stores only its enabled channel, not profiles.
