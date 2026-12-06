import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import type { Readable } from 'node:stream';

export class UnsafeUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsafeUrlError';
  }
}

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

function v4ToInt(ip: string): number {
  return ip.split('.').reduce((a, o) => (a << 8) + Number(o), 0) >>> 0;
}
const cidr4 = (base: string, bits: number) => {
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  const network = (v4ToInt(base) & mask) >>> 0;
  return (ip: number) => (ip & mask) >>> 0 === network;
};
const BLOCKED_V4 = [
  cidr4('0.0.0.0', 8),
  cidr4('10.0.0.0', 8),
  cidr4('100.64.0.0', 10),
  cidr4('127.0.0.0', 8),
  cidr4('169.254.0.0', 16),
  cidr4('172.16.0.0', 12),
  cidr4('192.0.0.0', 24),
  cidr4('192.0.2.0', 24),
  cidr4('192.168.0.0', 16),
  cidr4('198.18.0.0', 15),
  cidr4('198.51.100.0', 24),
  cidr4('203.0.113.0', 24),
  cidr4('224.0.0.0', 4),
  cidr4('240.0.0.0', 4),
];

/** True for loopback, private, link-local, CGNAT, multicast, documentation and reserved ranges. */
export function isPrivateAddress(ip: string): boolean {
  const fam = isIP(ip);
  if (fam === 4) {
    const n = v4ToInt(ip);
    return BLOCKED_V4.some((f) => f(n));
  }
  if (fam === 6) {
    const lower = ip.toLowerCase();
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
    if (mapped) return isPrivateAddress(mapped[1]!);
    if (lower === '::' || lower === '::1') return true;
    const first = Number.parseInt(lower.split(':')[0] || '0', 16);
    if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
    if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((first & 0xff00) === 0xff00) return true; // multicast
    if (lower.startsWith('64:ff9b:') || lower.startsWith('2001:db8:') || lower.startsWith('2002:'))
      return true;
    return false;
  }
  return true;
}

export interface UrlPolicy {
  allowPrivate?: boolean;
  allowHttp?: boolean;
}

/** Static URL validation (scheme, credentials, literal IPs). DNS-resolved addresses are checked at connect time. */
export function validateUrl(raw: string, policy: UrlPolicy = {}): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new UnsafeUrlError('invalid URL');
  }
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && (policy.allowHttp ?? true))) {
    throw new UnsafeUrlError(`scheme ${u.protocol} is not allowed`);
  }
  if (u.username || u.password) throw new UnsafeUrlError('credentials in URLs are not allowed');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (!policy.allowPrivate) {
    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.internal') ||
      host.endsWith('.local')
    ) {
      throw new UnsafeUrlError('local hostnames are not allowed');
    }
    if (isIP(host) && isPrivateAddress(host))
      throw new UnsafeUrlError('private network addresses are not allowed');
  }
  return u;
}

/** DNS lookup that refuses to connect to private addresses — closes the DNS-rebinding window. */
function guardedLookup(allowPrivate: boolean, globalV6Only = false): LookupFunction {
  return (hostname, options, callback) => {
    dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
      if (err) return callback(err, '', 0);
      const list = addresses;
      const bad =
        !allowPrivate &&
        list.find(
          (a) =>
            isPrivateAddress(a.address) ||
            (globalV6Only && a.family === 6 && !/^[23][a-f0-9]{3}:/i.test(a.address)),
        );
      if (bad) return callback(new UnsafeUrlError(`${hostname} resolves to a private address`), '', 0);
      if ((options as { all?: boolean }).all)
        return (callback as unknown as (e: null, a: LookupAddress[]) => void)(null, list);
      const first = list[0];
      if (!first) return callback(new Error(`no addresses for ${hostname}`), '', 0);
      callback(null, first.address, first.family);
    });
  };
}

export interface FetchOptions extends UrlPolicy {
  method?: 'GET' | 'HEAD' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  userAgent?: string;
}

export interface FetchResult {
  status: number;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: string;
}

/**
 * SSRF-hardened HTTP client used for every configurable external endpoint (feeds, source APIs,
 * model providers). Enforces scheme rules, blocks private networks at connect time, re-validates
 * every redirect hop, caps response size, and times out.
 */
export async function safeFetch(rawUrl: string, opts: FetchOptions = {}): Promise<FetchResult> {
  let url = validateUrl(rawUrl, opts);
  const maxRedirects = opts.maxRedirects ?? 5;
  for (let hop = 0; ; hop++) {
    const res = await requestOnce(url, opts);
    if ([301, 302, 303, 307, 308].includes(res.status) && res.headers.location) {
      if (hop >= maxRedirects) throw new HttpError(res.status, 'too many redirects');
      url = validateUrl(new URL(res.headers.location, url).toString(), opts);
      if (res.status === 303 && opts.method !== 'HEAD') opts = { ...opts, method: 'GET' };
      continue;
    }
    return res;
  }
}

function requestOnce(url: URL, opts: FetchOptions): Promise<FetchResult> {
  const lib = url.protocol === 'https:' ? https : http;
  const maxBytes = opts.maxBytes ?? 5_000_000;
  return new Promise((resolve, reject) => {
    const req = lib.request(
      url,
      {
        method: opts.method ?? 'GET',
        headers: {
          'user-agent': opts.userAgent ?? 'EPOCH-bot/1.0',
          'accept-encoding': 'gzip, deflate, br',
          ...(opts.headers ?? {}),
        },
        lookup: guardedLookup(opts.allowPrivate ?? false),
        timeout: opts.timeoutMs ?? 20_000,
      },
      (res) => {
        let stream: Readable = res;
        const enc = opts.method === 'HEAD' ? '' : String(res.headers['content-encoding'] ?? '').toLowerCase();
        if (enc === 'gzip') stream = res.pipe(createGunzip());
        else if (enc === 'deflate') stream = res.pipe(createInflate());
        else if (enc === 'br') stream = res.pipe(createBrotliDecompress());
        const chunks: Buffer[] = [];
        let size = 0;
        let settled = false;
        const fail = (err: Error) => {
          if (settled) return;
          settled = true;
          stream.destroy();
          req.destroy();
          reject(err);
        };
        stream.on('data', (c: Buffer) => {
          size += c.length;
          if (size > maxBytes) return fail(new HttpError(413, `response exceeded ${maxBytes} bytes`));
          chunks.push(c);
        });
        stream.on('error', fail);
        stream.on('end', () => {
          if (settled) return;
          settled = true;
          resolve({
            status: res.statusCode ?? 0,
            url: url.toString(),
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    req.on('timeout', () =>
      req.destroy(Object.assign(new Error('request timed out'), { name: 'TimeoutError' })),
    );
    req.on('error', reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

/** Parse Retry-After (seconds or HTTP date) into ms. */
export function retryAfterMs(h: string | string[] | undefined): number | undefined {
  const v = Array.isArray(h) ? h[0] : h;
  if (!v) return undefined;
  const s = Number(v);
  if (Number.isFinite(s)) return Math.max(0, s * 1000);
  const d = Date.parse(v);
  return Number.isFinite(d) ? Math.max(0, d - Date.now()) : undefined;
}

/** Fetch and require a 2xx; throws HttpError otherwise. */
export async function fetchOk(url: string, opts: FetchOptions = {}): Promise<FetchResult> {
  const r = await safeFetch(url, opts);
  if (r.status < 200 || r.status >= 300) {
    throw new HttpError(
      r.status,
      `HTTP ${r.status} from ${new URL(url).host}`,
      retryAfterMs(r.headers['retry-after']),
    );
  }
  return r;
}

/** HTTPS streaming for public Radar endpoints. Limit the entire redirect/body lifetime and
 * give each hop the same explicit caller-supplied URL policy. No credentials or cookies. */
export async function fetchPublicStream<T>(
  raw: string,
  options: {
    permit: (url: URL) => boolean;
    maxBytes: number;
    timeoutMs: number;
    headers?: Readonly<Record<string, string>>;
    userAgent?: string;
    signal?: AbortSignal;
  },
  consume: (body: AsyncIterable<Buffer>, headers: http.IncomingHttpHeaders) => Promise<T>,
): Promise<{ status: number; headers: http.IncomingHttpHeaders; value?: T }> {
  const deadline = AbortSignal.timeout(options.timeoutMs);
  const signal = options.signal ? AbortSignal.any([deadline, options.signal]) : deadline;
  const headersIn = Object.fromEntries(
    Object.entries(options.headers ?? {}).filter(
      ([key, value]) =>
        ['accept', 'if-none-match', 'if-modified-since'].includes(key) && value.length <= 1024,
    ),
  );
  let url = validateUrl(raw, { allowHttp: false });
  for (let hop = 0; hop <= 3; hop++) {
    if (url.port || url.hash || !options.permit(url))
      throw new UnsafeUrlError('disallowed public source URL');
    const response = await new Promise<http.IncomingMessage>((resolve, reject) => {
      const request = https.get(
        url,
        {
          lookup: guardedLookup(false, true),
          signal,
          headers: {
            ...headersIn,
            'user-agent': options.userAgent ?? 'EPOCH-bot/1.0',
            'accept-encoding': 'identity',
          },
        },
        resolve,
      );
      request.on('error', reject);
    });
    const status = response.statusCode ?? 0;
    const { headers } = response;
    try {
      if ([301, 302, 303, 307, 308].includes(status) && headers.location) {
        url = validateUrl(new URL(headers.location, url).href, { allowHttp: false });
        continue;
      }
      if (status === 304) return { status, headers };
      if (status !== 200) {
        const reset = Number(headers['x-ratelimit-reset']) * 1000 - Date.now();
        throw new HttpError(
          status,
          `HTTP ${status} from ${url.hostname}`,
          retryAfterMs(headers['retry-after']) ??
            (headers['x-ratelimit-remaining'] === '0' && reset > 0 ? reset : undefined),
        );
      }
      if (headers['content-encoding'] && headers['content-encoding'] !== 'identity')
        throw new HttpError(415, 'unexpected HTTP content encoding');
      if (Number(headers['content-length']) > options.maxBytes)
        throw new HttpError(413, 'response exceeded transfer budget');
      async function* body() {
        let bytes = 0;
        for await (const item of response) {
          if (!Buffer.isBuffer(item)) throw new Error('non-binary response');
          bytes += item.length;
          if (bytes > options.maxBytes) throw new HttpError(413, 'response exceeded transfer budget');
          yield item;
        }
      }
      return { status, headers, value: await consume(body(), headers) };
    } finally {
      response.destroy();
    }
  }
  throw new HttpError(310, 'too many public source redirects');
}
