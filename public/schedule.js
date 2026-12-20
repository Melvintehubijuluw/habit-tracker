// When a reminder goes off. Used by the app (to show "Next: …") and by the Cloudflare Worker (to plan the next one).
//
// reminder = { time: 'HH:MM', tz: 'Europe/Amsterdam', repeat }
// repeat   = { freq: 'daily' }
//          | { freq: 'weekly', days: [1..7] }                        1 = Monday … 7 = Sunday
//          | { freq: 'monthly', dates: [1..31] }                     a date the month doesn't have falls on its last day
//          | { freq: 'weeks', interval: 2..52, days: [1..7], start: 'YYYY-MM-DD' }   every N weeks, from the week of start

export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const DAY_MS = 86400000;

/* ---------- Calendar dates (no time zone involved) ---------- */

function dayNumber(y, m, d) {
  return Math.round(Date.UTC(y, m - 1, d) / DAY_MS);
}

function fromDayNumber(n) {
  const date = new Date(n * DAY_MS);
  return { y: date.getUTCFullYear(), m: date.getUTCMonth() + 1, d: date.getUTCDate() };
}

/** 1 = Monday … 7 = Sunday */
function isoWeekday(n) {
  return ((new Date(n * DAY_MS).getUTCDay() + 6) % 7) + 1;
}

function daysInMonth(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function parseDate(key) {
  const [y, m, d] = String(key).split('-').map(Number);
  return y && m && d ? { y, m, d } : null;
}

/** Does the reminder go off on this calendar date? */
export function matchesDate(repeat, y, m, d) {
  const n = dayNumber(y, m, d);
  switch (repeat?.freq) {
    case 'daily':
      return true;
    case 'weekly':
      return (repeat.days ?? []).includes(isoWeekday(n));
    case 'monthly': {
      const dates = repeat.dates ?? [];
      if (dates.includes(d)) return true;
      const last = daysInMonth(y, m);
      return d === last && dates.some((x) => x > last);
    }
    case 'weeks': {
      if (!(repeat.days ?? []).includes(isoWeekday(n))) return false;
      const start = parseDate(repeat.start);
      if (!start) return false;
      const s = dayNumber(start.y, start.m, start.d);
      const mondayOf = (x) => x - (isoWeekday(x) - 1);
      const weeks = Math.round((mondayOf(n) - mondayOf(s)) / 7);
      const interval = Math.max(1, Math.round(repeat.interval) || 1);
      return weeks >= 0 && weeks % interval === 0;
    }
    default:
      return false;
  }
}

/* ---------- Time zones ---------- */

const formatters = new Map();

function formatter(tz) {
  if (!formatters.has(tz)) {
    formatters.set(tz, new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    }));
  }
  return formatters.get(tz);
}

/** The wall-clock date and time in `tz` at this instant. */
export function zonedParts(instant, tz) {
  const parts = {};
  for (const p of formatter(tz).formatToParts(new Date(instant))) parts[p.type] = Number(p.value);
  return { y: parts.year, m: parts.month, d: parts.day, hh: parts.hour % 24, mm: parts.minute, ss: parts.second };
}

function offsetAt(instant, tz) {
  const p = zonedParts(instant, tz);
  const wall = Date.UTC(p.y, p.m - 1, p.d, p.hh, p.mm, p.ss);
  return wall - Math.floor(instant / 1000) * 1000;
}

/** The instant at which the clock in `tz` shows this date and time. */
export function zonedTime(y, m, d, hh, mm, tz) {
  const wall = Date.UTC(y, m - 1, d, hh, mm);
  const first = wall - offsetAt(wall, tz);
  const second = wall - offsetAt(first, tz);
  return second;
}

export function validTimeZone(tz) {
  try {
    formatter(tz);
    return true;
  } catch {
    return false;
  }
}

/* ---------- Next occurrence ---------- */

export function parseTime(time) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(time ?? ''));
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  return hh < 24 && mm < 60 ? { hh, mm } : null;
}

/** Can this repeat ever go off? */
export function isComplete(repeat) {
  switch (repeat?.freq) {
    case 'daily':
      return true;
    case 'weekly':
      return (repeat.days ?? []).length > 0;
    case 'monthly':
      return (repeat.dates ?? []).length > 0;
    case 'weeks':
      return (repeat.days ?? []).length > 0 && Boolean(parseDate(repeat.start)) && repeat.interval >= 1;
    default:
      return false;
  }
}

/** The first moment after `after` (a Date or ms) at which the reminder goes off, as a Date; null if never. */
export function nextOccurrence(reminder, after = Date.now()) {
  const time = parseTime(reminder?.time);
  const tz = reminder?.tz && validTimeZone(reminder.tz) ? reminder.tz : 'UTC';
  if (!time || !isComplete(reminder.repeat)) return null;

  const from = Number(after);
  const today = zonedParts(from, tz);
  const first = dayNumber(today.y, today.m, today.d);
  // Every 52 weeks is the longest gap, so a little over a year always finds the next one.
  for (let n = first; n <= first + 380; n += 1) {
    const { y, m, d } = fromDayNumber(n);
    if (!matchesDate(reminder.repeat, y, m, d)) continue;
    const at = zonedTime(y, m, d, time.hh, time.mm, tz);
    if (at > from) return new Date(at);
  }
  return null;
}

/* ---------- Words ---------- */

function ordinal(n) {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  const suffix = teen ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] ?? 'th');
  return `${n}${suffix}`;
}

function listWords(items) {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

function dayNames(days) {
  return [...days].sort((a, b) => a - b).map((d) => WEEKDAYS[d - 1]).join(', ');
}

/** "Every day", "Every week on Mon, Tue", "Every month on the 10th, 20th and 30th", "Every 4 weeks on Mon". */
export function describeRepeat(repeat) {
  switch (repeat?.freq) {
    case 'daily':
      return 'Every day';
    case 'weekly':
      return repeat.days?.length ? `Every week on ${dayNames(repeat.days)}` : 'Every week (choose days)';
    case 'monthly':
      return repeat.dates?.length
        ? `Every month on the ${listWords([...repeat.dates].sort((a, b) => a - b).map(ordinal))}`
        : 'Every month (choose dates)';
    case 'weeks':
      return repeat.days?.length
        ? `Every ${repeat.interval} weeks on ${dayNames(repeat.days)}`
        : `Every ${repeat.interval} weeks (choose days)`;
    default:
      return '';
  }
}
