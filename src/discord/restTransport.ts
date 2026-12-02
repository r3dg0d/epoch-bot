import type { LookupAddress } from 'node:dns';
import { lookup } from 'node:dns/promises';
import type { Socket } from 'node:net';
import { connect, type ConnectionOptions, type TLSSocket } from 'node:tls';
import { Agent, buildConnector, errors } from 'undici';

const CONNECT_BUDGET_MS = 2_200;
const ADDRESS_DELAY_MS = 150;
const MAX_ADDRESSES = 4;

// Race TLS handshakes only. Undici writes the HTTP request after one verified socket wins.
export function discordRestConnector(
  resolve: (host: string, options: { all: true }) => Promise<LookupAddress[]> = lookup,
  open: (options: ConnectionOptions) => TLSSocket = connect,
): buildConnector.connector {
  const standard = buildConnector({});
  return (options, callback) => {
    if (
      options.hostname !== 'discord.com' ||
      options.protocol !== 'https:' ||
      options.httpSocket ||
      options.localAddress
    ) {
      standard(options, callback);
      return;
    }

    const sockets = new Set<Socket>();
    const timers: NodeJS.Timeout[] = [];
    let finished = false;
    let remaining = 0;
    let lastError: Error | undefined;

    const complete = (err: Error | null, socket: Socket | null) => {
      if (finished) return;
      finished = true;
      for (const timer of timers) clearTimeout(timer);
      for (const pending of sockets) if (pending !== socket) pending.destroy();
      if (err) callback(err, null);
      else if (socket) callback(null, socket);
    };

    const failAttempt = (err: Error) => {
      lastError = err;
      if (--remaining === 0) complete(lastError, null);
    };

    timers.push(
      setTimeout(
        () => complete(new errors.ConnectTimeoutError('Discord TLS connection timed out'), null),
        CONNECT_BUDGET_MS,
      ),
    );

    void resolve(options.hostname, { all: true }).then(
      (answers) => {
        if (finished) return;
        const addresses = [...new Set(answers.map(({ address }) => address))].slice(0, MAX_ADDRESSES);
        remaining = addresses.length;
        if (!remaining) {
          complete(new Error('DNS returned no addresses for discord.com'), null);
          return;
        }
        const start = (address: string) => {
          try {
            const socket = open({
              host: address,
              port: Number(options.port || 443),
              servername: options.hostname,
              rejectUnauthorized: true,
              ALPNProtocols: ['http/1.1'],
            });
            sockets.add(socket);
            socket.setNoDelay(true).setKeepAlive(true, 60_000);
            const onError = (err: Error) => {
              sockets.delete(socket);
              socket.destroy();
              if (!finished) failAttempt(err);
            };
            socket.once('error', onError);
            socket.once('secureConnect', () => {
              socket.removeListener('error', onError);
              complete(null, socket);
            });
          } catch (err) {
            failAttempt(err instanceof Error ? err : new Error(String(err)));
          }
        };
        addresses.forEach((address, index) => {
          if (index === 0) start(address);
          else timers.push(setTimeout(() => start(address), index * ADDRESS_DELAY_MS));
        });
      },
      (err: unknown) => complete(err instanceof Error ? err : new Error(String(err)), null),
    );
  };
}

export function discordRestAgent(): Agent {
  return new Agent({ connect: discordRestConnector(), keepAliveTimeout: 25_000 });
}
