// The machine's own health, as its health job leaves it: an ALERT line ("<UTC time> <what>") while something is wrong, and a readings log written every few minutes.
// readHealth reads the folder; healthRows says it in plain words for Problems. Nothing here writes.
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parseDue, shortDay } from './dates.mjs';

/** Readings older than this mean the health check has stopped. */
export const HEALTH_STALE_MS = 10 * 60e3;

/** What the folder holds: the alert line, when the alert file changed, and when the readings were last written. Anything missing or unreadable is null. */
export function readHealth(dir) {
  const at = (f) => { try { return statSync(join(dir, f)).mtime.toISOString(); } catch { return null; } };
  let alert = null; try { alert = readFileSync(join(dir, 'ALERT'), 'utf8').split('\n').find((l) => l.trim()) ?? null; } catch { alert = null; }
  return { alert: alert && alert.trim().slice(0, 500), alertChanged: at('ALERT'), readingsAt: at('readings.log') };
}

const PART = [[/^disk \d+ GB free$/, 'disk'], [/^falling: 50 GB in about \d+ min$/, 'disk'], [/^disk unreadable$/, 'unreadable'], [/^memory pressure critical$/, 'memory']];
const TITLE = { disk: 'This Mac is short of disk space', memory: 'This Mac is short of memory', 'disk memory': 'This Mac is short of disk space and memory', unreadable: "This Mac's free disk space cannot be read" };
const hhmm = (t) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(t);
const when = (s, now) => (Number.isFinite(parseDue(s)) ? `${hhmm(parseDue(s))} ${shortDay(s, now).replace('Today', 'today')}` : null);

/** The rows Problems shows first: one for an alert, one when the readings have stopped. None without a health folder. */
export function healthRows(model) {
  const h = model.health; if (!h || typeof h !== 'object') return [];
  const row = (title, what, details = []) => ({ health: true, title, what, details, late: false, owner: null, step: null, by: null, act: null, stuck: false, link: null });
  const out = [];
  if (typeof h.alert === 'string' && h.alert) {
    const m = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ) (.*)$/.exec(h.alert); const said = (m ? m[2] : h.alert).replace(/^[;\s]+/, '').trim();
    const kinds = said.split(';').map((p) => p.trim()).filter(Boolean).map((p) => (PART.find(([re]) => re.test(p)) || [])[1]);
    const key = kinds.length && kinds.every(Boolean) ? (kinds.includes('unreadable') ? 'unreadable' : [...new Set(kinds)].sort().join(' ')) : null;
    const since = when(m ? m[1] : h.alertChanged, model.now); const time = since ? `Since ${since}.` : "We don't know since when.";
    out.push(key ? row(TITLE[key], time, [`The alert says: ${said}`]) : row('This Mac has a health alert', `${time} It says: ${said || 'nothing we can read'}.`));
  }
  const last = parseDue(h.readingsAt);
  if (!Number.isFinite(last) || Date.parse(model.now) - last > HEALTH_STALE_MS) out.push(row("This Mac's health check has stopped", Number.isFinite(last) ? `No reading since ${when(h.readingsAt, model.now)}.` : 'There are no readings.'));
  return out;
}
