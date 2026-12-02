import { EventEmitter } from 'node:events';
import type { ConnectionOptions, TLSSocket } from 'node:tls';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { discordRestConnector } from '../../src/discord/restTransport.js';

const destination = { hostname: 'discord.com', host: 'discord.com', protocol: 'https:', port: '443' };
const addresses = () =>
  Promise.resolve([
    { address: '192.0.2.1', family: 4 },
    { address: '192.0.2.2', family: 4 },
  ]);

class FakeSocket extends EventEmitter {
  setNoDelay = () => this;
  setKeepAlive = () => this;
  destroy = vi.fn();
}

describe('Discord REST TLS connections', () => {
  afterEach(() => vi.useRealTimers());

  it('uses the next TLS connection when the first stalls and closes the loser', async () => {
    vi.useFakeTimers();
    const first = new FakeSocket();
    const second = new FakeSocket();
    const open = vi.fn(
      (options: ConnectionOptions) => (options.host === '192.0.2.1' ? first : second) as unknown as TLSSocket,
    );
    const connected = vi.fn();
    discordRestConnector(addresses, open)(destination, connected);
    await vi.advanceTimersByTimeAsync(200);
    expect(open).toHaveBeenCalledTimes(2);
    expect(open).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        host: '192.0.2.2',
        servername: 'discord.com',
        rejectUnauthorized: true,
      }),
    );
    expect(connected).not.toHaveBeenCalled();
    second.emit('secureConnect');
    expect(connected).toHaveBeenCalledExactlyOnceWith(null, second);
    expect(first.destroy).toHaveBeenCalledTimes(1);
    expect(second.destroy).not.toHaveBeenCalled();
  });

  it('enforces a shared connection deadline and destroys incomplete sockets', async () => {
    vi.useFakeTimers();
    const sockets = [new FakeSocket(), new FakeSocket()];
    const open = vi.fn(
      (options: ConnectionOptions) => sockets[options.host === '192.0.2.1' ? 0 : 1] as unknown as TLSSocket,
    );
    const connected = vi.fn();
    discordRestConnector(addresses, open)(destination, connected);
    await vi.advanceTimersByTimeAsync(2_250);
    expect(connected).toHaveBeenCalledTimes(1);
    const args = connected.mock.calls[0] as [Error & { code: string }, null];
    expect(args[0].code).toBe('UND_ERR_CONNECT_TIMEOUT');
    expect(args[1]).toBeNull();
    expect(sockets.every((socket) => socket.destroy.mock.calls.length === 1)).toBe(true);
  });
});
