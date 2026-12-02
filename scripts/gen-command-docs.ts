/** Regenerate docs/commands.md from the live command definitions: node dist/scripts/gen-command-docs.js > docs/commands.md */
import { ApplicationCommandOptionType as T, type APIApplicationCommandOption } from 'discord.js';
import { commandPayload } from '../src/commands/index.js';
import { requiredLevel } from '../src/security/authz.js';

const typeName: Record<number, string> = {
  [T.String]: 'text',
  [T.Integer]: 'integer',
  [T.Number]: 'number',
  [T.Boolean]: 'true/false',
  [T.User]: 'user',
  [T.Channel]: 'channel',
  [T.Role]: 'role',
  [T.Attachment]: 'file',
  [T.Mentionable]: 'mention',
};
const fmtOpts = (opts: APIApplicationCommandOption[] = []) =>
  opts
    .map(
      (o) =>
        `\`${o.name}${o.required ? '' : '?'}\` (${typeName[o.type] ?? 'value'}${'choices' in o && o.choices ? `: ${o.choices.map((c) => c.value).join(' \\| ')}` : ''}) — ${o.description}`,
    )
    .join('<br>');

const out: string[] = [
  '# Command reference',
  '',
  '*Generated from the command definitions (`node dist/scripts/gen-command-docs.js`). "Level" is enforced server-side: member < curator (Research Curator) < moderator < admin < owner.*',
  '',
];
for (const c of commandPayload().sort((a, b) => a.name.localeCompare(b.name))) {
  if (!('description' in c)) continue;
  out.push(`## /${c.name}`, '', c.description, '', '| Command | Level | Options |', '|---|---|---|');
  const opts = c.options ?? [];
  const subs = opts.filter((o) => o.type === T.Subcommand || o.type === T.SubcommandGroup);
  if (!subs.length) out.push(`| \`/${c.name}\` | ${requiredLevel(c.name)} | ${fmtOpts(opts) || '—'} |`);
  for (const s of subs) {
    if (s.type === T.SubcommandGroup) {
      for (const ss of (s.options ?? []) as APIApplicationCommandOption[])
        out.push(
          `| \`/${c.name} ${s.name} ${ss.name}\` — ${ss.description} | ${requiredLevel(c.name, ss.name)} | ${fmtOpts('options' in ss ? ss.options : []) || '—'} |`,
        );
    } else
      out.push(
        `| \`/${c.name} ${s.name}\` — ${s.description} | ${requiredLevel(c.name, s.name)} | ${fmtOpts('options' in s ? s.options : []) || '—'} |`,
      );
  }
  out.push('');
}
out.push(
  '## Buttons, menus and forms',
  '',
  '| Control | Where | Who |',
  '|---|---|---|',
  '| Remind me | Message Apps context menu. Opens a private delay form. | member with access to the original message |',
  '| Begin Verification · Read Community Rules · Explore Server Guide | #welcome, #verification | anyone |',
  '| Rules acknowledgement, challenge buttons, text-challenge modal | verification flow (ephemeral) | the member who started it (challenge IDs are user-bound) |',
  '| Interest / notification role menus | #roles and after verification | verified members; only template interest/notification roles are honoured |',
  '| Confirm / Cancel | /setup, /lockdown enable, /setup restore | only the issuing admin; single-use, expiring |',
  '| Approve / Reject | review items in staff log channels | moderators (curators for intelligence items) |',
  '| Read Original Source · View Related Research · Request Detailed Analysis · Discuss Discovery · Save to Research Library · Report Inaccuracy | intelligence announcements | members (rate-limited) |',
  '',
);
console.log(out.join('\n'));
