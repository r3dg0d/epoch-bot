import { pino, type Logger } from 'pino';

/** Patterns for secrets that must never reach a log line. */
const SECRET_PATTERNS: RegExp[] = [
  // Discord bot tokens: base64(id).timestamp.hmac
  /[MNO][A-Za-z\d_-]{23,27}\.[A-Za-z\d_-]{6}\.[A-Za-z\d_-]{27,40}/g,
  /\bsk-(?:or-|ant-)?[A-Za-z0-9_-]{16,}/g, // OpenAI / OpenRouter / Anthropic style keys
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g, // GitHub tokens
  /(authorization|x-api-key|api[_-]?key|token)(\s*[:=]\s*)(Bearer\s+)?[^\s"',}]+/gi,
];

export function scrubSecrets(text: string): string {
  let out = text;
  for (const re of SECRET_PATTERNS) {
    out = out.replace(re, (m, ...groups: unknown[]) => {
      if (
        typeof groups[0] === 'string' &&
        typeof groups[1] === 'string' &&
        re.source.startsWith('(authorization')
      ) {
        return `${groups[0]}${groups[1]}[redacted]`;
      }
      return m.length > 0 ? '[redacted]' : m;
    });
  }
  return out;
}

function prettyAvailable(): boolean {
  try {
    import.meta.resolve('pino-pretty');
    return true;
  } catch {
    return false;
  }
}

export function createLogger(
  level: string,
  pretty = process.stdout.isTTY && process.env.NODE_ENV !== 'production' && prettyAvailable(),
) {
  return pino({
    level,
    base: { app: 'epoch' },
    redact: {
      paths: [
        'token',
        '*.token',
        'apiKey',
        '*.apiKey',
        'headers.authorization',
        '*.headers.authorization',
        'config.discord.token',
        'config.si.apiKey',
      ],
      censor: '[redacted]',
    },
    hooks: {
      logMethod(args, method) {
        const scrubbed = args.map((a) => (typeof a === 'string' ? scrubSecrets(a) : a)) as Parameters<
          typeof method
        >;
        method.apply(this, scrubbed);
      },
    },
    serializers: {
      err: (e: unknown) => {
        const ser = pino.stdSerializers.err(e as Error);
        if (ser && typeof ser.message === 'string') ser.message = scrubSecrets(ser.message);
        if (ser && typeof ser.stack === 'string') ser.stack = scrubSecrets(ser.stack);
        return ser;
      },
    },
    ...(pretty ? { transport: { target: 'pino-pretty', options: { colorize: true } } } : {}),
  });
}

export type { Logger };

/** Silent logger for tests. */
export const nullLogger: Logger = pino({ level: 'silent' });
