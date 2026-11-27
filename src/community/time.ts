/** Time-zone aware calendar helpers (DST-safe, no dependencies beyond Intl). */

interface Parts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekday: number; // 0 = Monday … 6 = Sunday
}

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string): Intl.DateTimeFormat {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      weekday: 'short',
    });
    fmtCache.set(tz, f);
  }
  return f;
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function zonedParts(ms: number, tz: string): Parts {
  const p = Object.fromEntries(
    fmt(tz)
      .formatToParts(new Date(ms))
      .map((x) => [x.type, x.value]),
  );
  return {
    year: Number(p.year),
    month: Number(p.month),
    day: Number(p.day),
    hour: Number(p.hour) % 24,
    minute: Number(p.minute),
    weekday: WEEKDAYS.indexOf(p.weekday ?? 'Mon'),
  };
}

/** UTC offset (ms) of `tz` at instant `ms`. */
function offsetAt(ms: number, tz: string): number {
  const p = zonedParts(ms, tz);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
  return asUtc - Math.floor(ms / 60_000) * 60_000;
}

/** The instant of local wall-clock time y-m-d h:m in `tz`. */
export function zonedTime(tz: string, y: number, m: number, d: number, h = 0, min = 0): number {
  const guess = Date.UTC(y, m - 1, d, h, min);
  let t = guess - offsetAt(guess, tz);
  t = guess - offsetAt(t, tz); // second pass settles DST transitions
  return t;
}

export type Period = 'daily' | 'weekly' | 'monthly' | 'all';

/** Start of the current calendar day / ISO week (Monday) / month in `tz`. */
export function periodStart(period: Period, tz: string, now: number): number {
  if (period === 'all') return 0;
  const p = zonedParts(now, tz);
  if (period === 'monthly') return zonedTime(tz, p.year, p.month, 1);
  const dayStart = zonedTime(tz, p.year, p.month, p.day);
  if (period === 'daily') return dayStart;
  const d = new Date(Date.UTC(p.year, p.month - 1, p.day - p.weekday));
  return zonedTime(tz, d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

/** Local calendar date (YYYY-MM-DD) of an instant. */
export function localDay(ms: number, tz: string): string {
  const p = zonedParts(ms, tz);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

/**
 * If `ms` falls inside quiet hours (start–end local time; may wrap midnight), return the instant quiet
 * hours end; otherwise null.
 */
export function quietUntil(ms: number, tz: string, start: string, end: string): number | null {
  const s = toMinutes(start);
  const e = toMinutes(end);
  if (s === e) return null;
  const p = zonedParts(ms, tz);
  const cur = p.hour * 60 + p.minute;
  const inside = s < e ? cur >= s && cur < e : cur >= s || cur < e;
  if (!inside) return null;
  // End is today if we are before it, otherwise tomorrow.
  const addDay = s < e ? 0 : cur >= s ? 1 : 0;
  const d = new Date(Date.UTC(p.year, p.month - 1, p.day + addDay));
  return zonedTime(tz, d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), Math.floor(e / 60), e % 60);
}
