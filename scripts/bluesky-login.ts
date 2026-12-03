/**
 * epoch-bluesky-login — validate a Bluesky app password and store it in EPOCH's protected environment file.
 *
 *   printf '%s' "$password" | epoch-bluesky-login <handle>        (the NixOS wrapper prompts without echo)
 *
 * The password is read from stdin only — never argv, never logged, never printed. It is checked against
 * Bluesky (a session is created; nothing is posted) and the signed-in account must match <handle>. Only
 * then is the env file rewritten atomically with its original mode, keeping every other variable.
 */
import {
  closeSync,
  fchmodSync,
  fchownSync,
  fstatSync,
  openSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import type { BlueskyError } from '../src/integrations/bluesky.js';
import { BlueskyClient, mergeEnv } from '../src/integrations/bluesky.js';

const envFile = process.env.EPOCH_ENV_FILE ?? '/etc/epoch/epoch.env';
const handle = (process.argv[2] ?? '').trim().replace(/^@/, '').toLowerCase();
if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(handle)) {
  console.error('usage: printf %s "$password" | epoch-bluesky-login <handle>');
  process.exit(2);
}

const chunks: Buffer[] = [];
for await (const c of process.stdin) chunks.push(c as Buffer);
const password = Buffer.concat(chunks).toString('utf8').trim();
if (!/^[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$/.test(password)) {
  console.error(
    'That does not look like a Bluesky app password (xxxx-xxxx-xxxx-xxxx). Use an app password, never the account password.',
  );
  process.exit(1);
}

try {
  const who = await new BlueskyClient({
    handle,
    appPassword: password,
    service: 'https://bsky.social',
  }).healthCheck(handle);
  console.log(`✓ Authenticated as @${who.handle} (${who.did}). No post was made.`);
} catch (err) {
  const e = err as BlueskyError;
  console.error(`✗ Bluesky rejected the login: ${e.code ?? e.message}. Nothing was saved.`);
  process.exit(1);
}

// Read the file and its owner/mode through one descriptor, then write a new file created exclusively
// ('wx': fails if anything, including a symlink, already sits at the temporary path) and swap it in.
const src = openSync(envFile, 'r');
const st = fstatSync(src);
const current = readFileSync(src, 'utf8');
closeSync(src);
const tmp = `${envFile}.tmp-${process.pid}`;
const out = openSync(tmp, 'wx', 0o600);
try {
  writeFileSync(out, mergeEnv(current, { BLUESKY_HANDLE: handle, BLUESKY_APP_PASSWORD: password }));
  fchownSync(out, st.uid, st.gid);
  fchmodSync(out, st.mode & 0o777);
} finally {
  closeSync(out);
}
renameSync(tmp, envFile);
console.log(`✓ Saved to ${envFile} (mode ${(st.mode & 0o777).toString(8)}, other variables kept).`);
