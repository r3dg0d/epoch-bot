import { PermissionFlagsBits as P } from 'discord.js';
import type { Database } from '../database/db.js';
import { parseJson } from '../database/db.js';
import type { Overwrite } from '../provisioning/permissions.js';

export interface LockableChannel {
  id: string;
  kind: 'text' | 'voice' | 'forum' | 'announcement' | 'other';
  overwrites: Overwrite[];
}

export interface ChannelPermOps {
  setOverwrites(channelId: string, overwrites: Overwrite[], reason: string): Promise<void>;
}

const LOCK_TEXT =
  P.SendMessages | P.SendMessagesInThreads | P.CreatePublicThreads | P.CreatePrivateThreads | P.AddReactions;
const LOCK_VOICE = P.Speak | P.Connect | P.Stream;

type Serialized = Array<{ id: string; type: 'role' | 'member'; allow: string; deny: string }>;
const ser = (o: Overwrite[]): string =>
  JSON.stringify(o.map((x) => ({ ...x, allow: x.allow.toString(), deny: x.deny.toString() })));
const de = (s: string): Overwrite[] =>
  parseJson<Serialized>(s, []).map((x) => ({ ...x, allow: BigInt(x.allow), deny: BigInt(x.deny) }));

/** Add lockdown denies for the given targets, leaving every other overwrite untouched. */
export function applyLock(
  current: Overwrite[],
  targets: string[],
  kind: LockableChannel['kind'],
): Overwrite[] {
  const bits = kind === 'voice' ? LOCK_VOICE | P.SendMessages : LOCK_TEXT;
  const out = current.map((o) => ({ ...o }));
  for (const id of targets) {
    let ow = out.find((o) => o.id === id);
    if (!ow) {
      ow = { id, type: 'role', allow: 0n, deny: 0n };
      out.push(ow);
    }
    ow.allow &= ~bits;
    ow.deny |= bits;
  }
  return out;
}

/**
 * Restore only the targets lockdown touched, using their pre-lockdown values. Overwrites for other
 * roles/members that staff changed during the lockdown are preserved.
 */
export function restoreTargets(current: Overwrite[], snapshot: Overwrite[], targets: string[]): Overwrite[] {
  const out = current.filter((o) => !targets.includes(o.id)).map((o) => ({ ...o }));
  for (const id of targets) {
    const prev = snapshot.find((o) => o.id === id);
    if (prev) out.push({ ...prev });
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

export class LockdownService {
  constructor(
    private readonly db: Database,
    private readonly ops: ChannelPermOps,
  ) {}

  isActive(guildId: string): boolean {
    return (
      this.db.get<{ active: number }>('SELECT active FROM lockdown_state WHERE guild_id = ?', [guildId])
        ?.active === 1
    );
  }

  state(guildId: string) {
    return this.db.get<{
      active: number;
      reason: string | null;
      started_by: string | null;
      started_at: number | null;
      ended_at: number | null;
    }>('SELECT active, reason, started_by, started_at, ended_at FROM lockdown_state WHERE guild_id = ?', [
      guildId,
    ]);
  }

  /**
   * Snapshot first (atomically, together with the active flag), then modify. If EPOCH crashes midway,
   * `disable` still restores every channel from the snapshot.
   */
  async enable(
    guildId: string,
    channels: LockableChannel[],
    targets: string[],
    actorId: string,
    reason: string,
  ): Promise<{ locked: number; failed: string[]; already: boolean }> {
    if (this.isActive(guildId)) return { locked: 0, failed: [], already: true };
    const t = Date.now();
    this.db.tx(() => {
      for (const ch of channels) {
        this.db.run(
          'INSERT INTO lockdown_snapshots (guild_id, channel_id, overwrites, created_at) VALUES (?, ?, ?, ?)',
          [guildId, ch.id, ser(ch.overwrites), t],
        );
      }
      this.db.run(
        `INSERT INTO lockdown_state (guild_id, active, reason, started_by, started_at, ended_at) VALUES (?, 1, ?, ?, ?, NULL)
         ON CONFLICT (guild_id) DO UPDATE SET active = 1, reason = excluded.reason, started_by = excluded.started_by, started_at = excluded.started_at, ended_at = NULL`,
        [guildId, reason, actorId, t],
      );
      this.db.run('INSERT OR REPLACE INTO runtime_state (key, value) VALUES (?, ?)', [
        `lockdown-targets:${guildId}`,
        JSON.stringify(targets),
      ]);
    });
    const failed: string[] = [];
    let locked = 0;
    for (const ch of channels) {
      try {
        await this.ops.setOverwrites(
          ch.id,
          applyLock(ch.overwrites, targets, ch.kind),
          `EPOCH lockdown by ${actorId}: ${reason}`,
        );
        locked++;
      } catch {
        failed.push(ch.id);
      }
    }
    return { locked, failed, already: false };
  }

  async disable(
    guildId: string,
    current: (channelId: string) => Promise<Overwrite[] | null>,
    actorId: string,
  ): Promise<{ restored: number; failed: string[]; missing: number; wasActive: boolean }> {
    const state = this.state(guildId);
    const pending = this.db.all<{ id: number; channel_id: string; overwrites: string }>(
      'SELECT id, channel_id, overwrites FROM lockdown_snapshots WHERE guild_id = ? AND restored_at IS NULL ORDER BY id',
      [guildId],
    );
    if (!state?.active && !pending.length) return { restored: 0, failed: [], missing: 0, wasActive: false };
    const targets = parseJson<string[]>(
      this.db.get<{ value: string }>('SELECT value FROM runtime_state WHERE key = ?', [
        `lockdown-targets:${guildId}`,
      ])?.value,
      [],
    );
    const failed: string[] = [];
    let restored = 0;
    let missing = 0;
    for (const snap of pending) {
      const live = await current(snap.channel_id);
      if (live === null) {
        missing++;
        this.db.run('UPDATE lockdown_snapshots SET restored_at = ? WHERE id = ?', [Date.now(), snap.id]);
        continue;
      }
      try {
        await this.ops.setOverwrites(
          snap.channel_id,
          restoreTargets(live, de(snap.overwrites), targets),
          `EPOCH lockdown lifted by ${actorId}`,
        );
        this.db.run('UPDATE lockdown_snapshots SET restored_at = ? WHERE id = ?', [Date.now(), snap.id]);
        restored++;
      } catch {
        failed.push(snap.channel_id);
      }
    }
    if (!failed.length) {
      this.db.run('UPDATE lockdown_state SET active = 0, ended_at = ? WHERE guild_id = ?', [
        Date.now(),
        guildId,
      ]);
    }
    return { restored, failed, missing, wasActive: true };
  }

  /** Single-channel lock (`/lock`), restorable with `/unlock`. */
  async lockChannel(
    guildId: string,
    ch: LockableChannel,
    targets: string[],
    actorId: string,
    reason: string,
  ): Promise<boolean> {
    const exists = this.db.get('SELECT 1 FROM channel_locks WHERE guild_id = ? AND channel_id = ?', [
      guildId,
      ch.id,
    ]);
    if (exists) return false;
    this.db.run(
      'INSERT INTO channel_locks (guild_id, channel_id, overwrite, locked_by, created_at) VALUES (?, ?, ?, ?, ?)',
      [
        guildId,
        ch.id,
        JSON.stringify({ snapshot: JSON.parse(ser(ch.overwrites)) as unknown, targets }),
        actorId,
        Date.now(),
      ],
    );
    await this.ops.setOverwrites(
      ch.id,
      applyLock(ch.overwrites, targets, ch.kind),
      `EPOCH /lock by ${actorId}: ${reason}`,
    );
    return true;
  }

  async unlockChannel(
    guildId: string,
    channelId: string,
    live: Overwrite[],
    actorId: string,
  ): Promise<boolean> {
    const row = this.db.get<{ overwrite: string }>(
      'SELECT overwrite FROM channel_locks WHERE guild_id = ? AND channel_id = ?',
      [guildId, channelId],
    );
    if (!row) return false;
    const data = parseJson<{ snapshot: Serialized; targets: string[] }>(row.overwrite, {
      snapshot: [],
      targets: [],
    });
    await this.ops.setOverwrites(
      channelId,
      restoreTargets(live, de(JSON.stringify(data.snapshot)), data.targets),
      `EPOCH /unlock by ${actorId}`,
    );
    this.db.run('DELETE FROM channel_locks WHERE guild_id = ? AND channel_id = ?', [guildId, channelId]);
    return true;
  }
}
