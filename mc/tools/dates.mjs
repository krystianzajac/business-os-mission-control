// Dates for Mission Control: London calendar days, judged against the build time. Pure.
const DAY = /^(\d{4})-(\d\d)-(\d\d)$/;
const TIME = /^(\d{4}-\d\d-\d\d)T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/;
const london = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' });
const realDay = (s) => { const m = DAY.exec(s); if (!m) return false; const d = new Date(Date.UTC(+m[1], m[2] - 1, +m[3])); return d.toISOString().slice(0, 10) === s; };

export const londonDay = (ms) => london.format(ms);
/** The next calendar date. Adds one to the date, never 24 hours to a time, so clock changes cannot shift it. */
export const nextDay = (day) => { const [y, m, d] = day.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10); };
/** Milliseconds, or NaN unless it is a zoned time or a plain date. A plain date lasts to the end of that London day. */
export function parseDue(s) {
  if (typeof s !== 'string') return NaN;
  if (realDay(s)) { const t = Date.parse(`${nextDay(s)}T00:00:00Z`); return (londonDay(t - 1) === nextDay(s) ? t - 3600e3 : t) - 1; }
  const m = TIME.exec(s);
  return m && realDay(m[1]) ? Date.parse(s) : NaN;
}
const parts = (day) => { const [y, m, d] = day.split('-').map(Number); const x = new Date(Date.UTC(y, m - 1, d)); return { y, d, week: x.toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' }), month: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1] }; };
const yearOf = (day, now) => (Number.isFinite(Date.parse(now)) && londonDay(Date.parse(now)).slice(0, 4) === day.slice(0, 4) ? '' : ` ${day.slice(0, 4)}`);
const longDay = (day, now) => { const p = parts(day); return `<time datetime="${day}">${p.week} ${p.d} ${p.month}${yearOf(day, now)}</time>`; };
/** "Today", "Tomorrow" or "Fri 4 Dec", with the year only when it is another one. Plain text. */
export function shortDay(s, now) {
  const t = parseDue(s); if (!Number.isFinite(t)) return 'Due date not recorded';
  const day = londonDay(t); const today = Number.isFinite(Date.parse(now)) ? londonDay(Date.parse(now)) : null; const p = parts(day);
  return day === today ? 'Today' : today && day === nextDay(today) ? 'Tomorrow' : `${p.week.slice(0, 3)} ${p.d} ${p.month}${yearOf(day, now)}`;
}
/** The same, as markup that keeps the exact day. */
export const dayTag = (s, now) => { const t = parseDue(s); return Number.isFinite(t) ? `<time datetime="${londonDay(t)}">${shortDay(s, now)}</time>` : 'Due date not recorded'; };
export const dueDay = (s) => { const t = parseDue(s); return Number.isFinite(t) ? londonDay(t) : 'Due date not recorded'; };

/** When something is due, in words. Orange only when overdue or within 24 hours. */
export function dueLine(dueAt, now, answered) {
  const due = parseDue(dueAt); const t = Date.parse(now);
  if (!Number.isFinite(due) || !Number.isFinite(t)) return '<p class="due small">Due date not recorded</p>';
  const day = londonDay(due); const today = londonDay(t); const d = longDay(day, now);
  if (answered) return `<p class="due small">${due < t ? 'Was due' : 'Due'} ${d}</p>`;
  const text = due < t ? `Overdue: was due ${d}` : day === today ? `Due today, ${d}` : day === nextDay(today) ? `Due tomorrow, ${d}` : `Due ${d}`;
  return `<p class="due ${due - t <= 86400e3 ? 'warnt' : 'small'}">${text}</p>`;
}
/** Open before answered, then by due date (so overdue first), no date last, then the number people use in replies. */
export function byUrgency(a, b) {
  const at = (x) => { const t = parseDue(x.due_at); return Number.isFinite(t) ? t : Infinity; };
  return (!!a.answered - !!b.answered) || (at(a) - at(b) || 0) || ((a.n ?? Infinity) - (b.n ?? Infinity) || 0);
}
