// Avatars and times. Times use the viewer's local time zone unless `tz` is given (tests).
// Avatar colours: each passes WCAG AA (4.5:1) against white initials.
export const AVATAR_COLOURS = ['#2f6f8f', '#7a4fa3', '#b0413e', '#2e7d5b', '#8a5a14', '#3d5fb8', '#a33f73', '#56682a', '#5b5f97', '#9b4a24'];

export function hash(s) { let h = 2166136261; for (const c of String(s)) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
export const avatarColour = (id) => AVATAR_COLOURS[hash(id) % AVATAR_COLOURS.length];
/** A colour for each id, no two alike while there are colours left. The order they are listed in does not matter. */
export function avatarColours(ids) {
  const out = new Map(); const used = new Set();
  for (const id of [...new Set(ids)].sort()) {
    const n = AVATAR_COLOURS.length; let k = hash(id) % n;
    for (let j = 0; j < n && used.has(AVATAR_COLOURS[k]); j++) k = (k + 1) % n;
    if (used.size === n) k = hash(id) % n;
    used.add(AVATAR_COLOURS[k]); out.set(id, AVATAR_COLOURS[k]);
  }
  return out;
}
export function initials(name) {
  const w = String(name || '?').replace(/\(.*?\)/g, '').trim().split(/[\s-]+/).filter(Boolean);
  return ((w[0]?.[0] || '?') + (w.length > 1 ? w[w.length - 1][0] : '')).toUpperCase();
}

const fmt = (opts, tz) => new Intl.DateTimeFormat('en-GB', tz ? { ...opts, timeZone: tz } : opts);
/** Calendar day in the zone, as a day number (days since epoch of that local date). */
export function dayNumber(ms, tz) {
  const p = Object.fromEntries(fmt({ year: 'numeric', month: '2-digit', day: '2-digit' }, tz).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day) / 86400e3;
}
export const clockTime = (iso, tz) => fmt({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }, tz).format(new Date(iso));
export const fullDateTime = (iso, tz) => fmt({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short' }, tz).format(new Date(iso));

/** Today, Yesterday, weekday within a week, else date (with the year when it differs). */
export function dayWord(iso, now = Date.now(), tz) {
  const t = Date.parse(iso);
  const days = dayNumber(now, tz) - dayNumber(t, tz);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return fmt({ weekday: 'long' }, tz).format(new Date(t));
  const sameYear = fmt({ year: 'numeric' }, tz).format(new Date(t)) === fmt({ year: 'numeric' }, tz).format(new Date(now));
  return fmt(sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' }, tz).format(new Date(t));
}

/** List time: 11:46 today, otherwise the day word. */
export function relativeTime(iso, now = Date.now(), tz) {
  if (Number.isNaN(Date.parse(iso))) return '';
  const w = dayWord(iso, now, tz);
  return w === 'Today' ? clockTime(iso, tz) : w;
}

/** The day, before the first message of it; null on the same day as the message before. */
export const dayLabel = (prevIso, iso, now = Date.now(), tz) => (prevIso && dayNumber(Date.parse(prevIso), tz) === dayNumber(Date.parse(iso), tz) ? null : dayWord(iso, now, tz));
/** A time with its day when that is not today: "17:00", "Yesterday 09:27". */
export const dayTime = (iso, now = Date.now(), tz) => { const d = dayWord(iso, now, tz); return d === 'Today' ? clockTime(iso, tz) : `${d} ${clockTime(iso, tz)}`; };
