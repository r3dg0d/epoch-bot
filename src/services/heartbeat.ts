/**
 * Liveness heartbeat for an external watchdog. Every minute EPOCH atomically rewrites a small JSON file
 * with the time and its Discord gateway state. A separate systemd timer reads it, so "EPOCH is down" is
 * detected even when EPOCH itself cannot report anything. Contains no secrets or member data.
 */
import { renameSync, writeFileSync } from 'node:fs';
import type { Client } from 'discord.js';

export interface Heartbeat {
  ts: number;
  /** discord.js WebSocket status: 0 = READY. */
  ws: number;
  ready: boolean;
  pingMs: number;
  guilds: number;
  uptimeS: number;
}

export function heartbeatOf(client: Client, now = Date.now()): Heartbeat {
  return {
    ts: now,
    ws: client.ws.status,
    ready: client.isReady(),
    pingMs: Math.max(-1, Math.round(client.ws.ping)),
    guilds: client.guilds.cache.size,
    uptimeS: Math.round(process.uptime()),
  };
}

export function writeHeartbeat(file: string, hb: Heartbeat): void {
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(hb), { mode: 0o644 });
  renameSync(tmp, file);
}

/** Start writing the heartbeat every `everyMs`; returns a stop function. Failures are logged, never fatal. */
export function startHeartbeat(
  client: Client,
  file: string,
  onError: (err: unknown) => void,
  everyMs = 60_000,
): () => void {
  const beat = () => {
    try {
      writeHeartbeat(file, heartbeatOf(client));
    } catch (err) {
      onError(err);
    }
  };
  beat();
  const t = setInterval(beat, everyMs);
  t.unref();
  return () => clearInterval(t);
}
