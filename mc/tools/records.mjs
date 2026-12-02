// What the records say, read for the pages: names, problems, roadmap, numbers. No page is drawn here.
import { href } from './status.mjs';
import { parseDue, dayTag, shortDay } from './dates.mjs';
import { plainText } from './html.mjs';
import { next, founderAction } from './fields.mjs';
import { plainOf, openItems, commitmentsDoubt, roadmapDoubt, doubts, uncarded, QUIET } from './foryou.mjs';

/** Text as a reader sees it, escaped: as html`` does it. */
export const esc = (s) => plainText(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const link = (url, text) => (href(url) ? `<a href="${esc(href(url))}">${esc(text)}</a>` : esc(text));
export const fmt = (k) => {
  if (k.status === 'not_connected') return 'Not set up yet';
  if (k.value == null) return 'Unknown';
  return k.unit === 'hours' ? `${k.value} h` : k.unit === 'days' ? `${k.value} ${k.value === 1 ? 'day' : 'days'}` : k.unit === 'minutes' ? `${k.value} min` : k.unit === 'GBP' ? `£${k.value}` : String(k.value);
};
export const LABEL = { ok: 'On target', attention: 'Needs attention', info: 'Tracking', not_connected: 'Not set up yet', unknown: 'Unknown' };
/** Record codes in plain words. A missing code is Unknown; an unrecognised one is shown as recorded (underscores as spaces), never guessed. */
export const ROADMAP_STATUS = new Map([['proposed', 'Proposed'], ['approved', 'Approved'], ['in_progress', 'In progress'], ['done', 'Done'], ['dropped', 'Dropped'], ['missed', 'Missed']]);
export const AGENT_STATUS = new Map([['ACTIVE', 'Active'], ['DEGRADED', 'Limited'], ['UNKNOWN', 'Unknown'], ['SUSPENDED', 'Suspended'], ['RETIRED', 'Retired']]);
export const VENDOR = new Map([['openai', 'OpenAI'], ['anthropic', 'Anthropic']]);
export const WAKE = new Map([['EVENT', 'Woken by events'], ['SESSION', 'Works when a session is open'], ['HUMAN_ASSISTED', "Works with a person's help"], ['SCHEDULED', 'Set to run on a schedule']]);
export const EXCEPTION = new Map(Object.entries({
  // Connect schedule.mjs
  missed: 'Missed', stalled: 'Stalled', duplicate: 'Duplicate record', completed_without_evidence: 'Marked done without evidence',
  unnamed_blocker: 'Blocked with no valid blocker named', unknown_outcome: 'Outcome unknown', silent_change: 'Changed with no reason recorded',
  overdue_running: 'Still running past its due date', no_owner: 'No available owner', owner_without_deputy: 'No deputy named',
  not_automated: 'Not automated', checker_stale: 'Checker has not run on time', unreadable_record: 'Record could not be read', orphan_record: 'Record belongs to no known responsibility', invalid_responsibility: 'Responsibility is not valid, so it is not scheduled', source_unreadable: 'Source could not be read',
  // Connect roadmap.mjs
  now_without_decision: 'Committed with no decision reference', now_without_capacity: 'Committed with no confirmed capacity',
  review_overdue: 'Review overdue', forecast_slipped: 'Forecast is after the baseline', missed_not_recorded: 'Baseline date passed, not recorded as done or missed',
  baseline_changed_without_decision: 'Baseline changed with no decision reference', dangling_dependency: 'Depends on an unknown item',
  history_unreadable: 'Its history cannot be read',
  dropped_not_recorded: 'Dropped, with no record of when or why',
  done_without_actual: 'Done with no actual date', no_work_refs_for_in_progress: 'In progress with no link to the work' }));
export const plain = (map, code) => (typeof code === 'string' && code.trim() ? map.get(code) ?? code.replace(/_/g, ' ') : 'Unknown');
/** An exception in plain words; its recorded code stays available as the tooltip. */
export const exception = (e) => `<span class="warnt" title="${esc(e.kind)}">${esc(plain(EXCEPTION, e.kind))}</span>`;

/** The directory's name for a principal; with none, the id as recorded without its type prefix. */
export const who = (model, id) => (model.names && model.names.get(id)) ?? (id ? String(id).replace(/^(human|agent):/, '') : 'Not recorded');
/** Free text from the records: a known principal id becomes its name only when it stands alone between spaces or ordinary punctuation. */
export const withNames = (model, text) => String(text || '').replace(/(?<![^\s(["',])(?:human|agent):[a-z0-9-]+(?=[.,;:!?)\]"']*(?:\s|$))/g, (id) => (model.names && model.names.get(id)) ?? id);
/** Grace after the ready time before not-started work counts as idle (covers a scheduled wake). */
export const IDLE_GRACE_MS = 3600e3;
/** Started or settled: not idle. Any state that is neither these nor scheduled or due cannot be read, so idle is unknown. */
export const OTHER_STATES = ['running', 'blocked', 'awaiting_authority', 'completed', 'missed', 'cancelled', 'unknown', 'superseded'];
export const hasReady = (cal) => Array.isArray(cal && cal.ready_open);
/**
 * Idle (common §10, Scheduler rule 14), per acting owner: ready time plus grace passed and still scheduled or due,
 * or blocked without a named blocker (Connect unnamed_blocker). Owners in `capped` (at their WIP cap) are listed apart,
 * not idle. `unknown` counts open items with no readable ready time. Reads Connect `ready_open`: ready work whatever its due date.
 */
export function idleByOwner(cal, now, capped = new Set()) {
  const t = Date.parse(now); const byOwner = {}; const atCap = {}; let unknown = 0;
  const add = (o) => { const k = o || 'no owner'; const m = capped.has(k) ? atCap : byOwner; m[k] = (m[k] || 0) + 1; };
  for (const i of hasReady(cal) ? cal.ready_open : []) if (!OTHER_STATES.includes(i && i.state)) {
    const r = ['scheduled', 'due'].includes(i && i.state) ? Date.parse(i.ready_at) : NaN;
    if (!Number.isFinite(r)) unknown++; else if (r + IDLE_GRACE_MS < t) add(i.acting_owner);
  }
  for (const e of (cal && cal.exceptions) || []) if (e.kind === 'unnamed_blocker') add(e.acting_owner);
  return { byOwner, atCap, unknown };
}
/** Idle is unknown, never a false all-clear, when the commitments file was unreadable, is older than the max source age (its `from` is the generation time), or the snapshot is stale. */
export function idleSourceOk(model) {
  const c = model.commitments; const age = Date.parse(model.now) - Date.parse(c && c.from);
  const maxMs = (model.max_source_age_minutes ?? 30) * 60e3;
  return hasReady(c) && Array.isArray(c.items) && Array.isArray(c.exceptions) && model.fresh !== false && !(model.sources && model.sources.snapshot.length) && c.items.every(isRow) && c.exceptions.every(isRow) && !unreadable(c) && Number.isFinite(age) && age >= 0 && age <= maxMs;
}
export function isRow(x) { return x !== null && typeof x === 'object' && !Array.isArray(x); }
export const cappedAgents = (model) => new Set((model.agents || []).filter((a) => Number.isInteger(a.wip_cap) && a.wip >= a.wip_cap).map((a) => a.id));

export const FREQ = [[/^FREQ=DAILY$/, 'daily'], [/^FREQ=WEEKLY(;BYDAY=[A-Z]{2})?$/, 'weekly'], [/^FREQ=MONTHLY(;BYMONTHDAY=-?\d+|;BYDAY=-?\d[A-Z]{2})?$/, 'monthly']];
/** One row per repeating responsibility, at its next date. Only ordinary future occurrences fold together: anything late, flagged or in another state keeps its own row. Frequency comes from the recorded rule, else just "repeats". */
export function grouped(model, items) {
  const flagged = new Set(tidyCommitments(model.commitments).exceptions.map((e) => e.occurrence_id).filter(Boolean)); const first = new Map(); const rows = [];
  for (const i of items) {
    const ordinary = ['scheduled', 'due'].includes(i.state) && parseDue(i.due_at) >= Date.parse(model.now) && !flagged.has(i.occurrence_id) && i.responsibility_id;
    const row = ordinary && first.get(i.responsibility_id);
    if (row) { row.listed++; continue; }
    rows.push({ ...i, listed: 1 }); if (ordinary) first.set(i.responsibility_id, rows.at(-1));
  }
  const word = (i) => { const r = model.schedule && model.schedule.get(i.responsibility_id); return ((r && r.kind === 'calendar' && FREQ.find(([re]) => re.test(r.rrule))) || [0, 'repeats'])[1]; };
  return rows.map((i) => (i.listed > 1 ? { ...i, repeat: `${word(i)}, ${i.listed} listed` } : i));
}
/** Safe to list from: malformed entries are dropped here and reported by commitmentsDoubt. */
export const rowsOf = (x) => (Array.isArray(x) ? x.filter(isRow) : []);
export const tidyCommitments = (c) => ({ ...(typeof c === 'object' && !Array.isArray(c) ? c : {}), items: rowsOf(c && c.items), exceptions: rowsOf(c && c.exceptions) });
export const unreadable = (c) => (c.exceptions || []).some((e) => e.kind === 'source_unreadable');
export const titleOf = (model, x) => plainOf(model, x) || (model.titles && model.titles.get(x.responsibility_id)) || x.title;
export const STUCK = new Map([['blocked', 'Blocked'], ['awaiting_authority', 'Waiting for approval'], ['missed', 'Missed'], ['unknown', 'Outcome unknown']]);
export const HORIZONS = ['now', 'next', 'later'];
/** Every roadmap item, under whatever horizon it was recorded; an unknown one is shown, and is doubt. */
/** An item that stands in two views, word for word, is one, in the first. Two items that only share an id stay two. */
const once = (xs) => { const seen = new Set(); return xs.filter((x) => { if (typeof x.id !== 'string' || !x.id) return true; const { h, ...rest } = x; const k = JSON.stringify(Object.entries(rest).sort(([a], [b]) => (a < b ? -1 : 1))); if (seen.has(k)) return false; seen.add(k); return true; }); };
export const roadItems = (model) => { const v = model.roadmap && model.roadmap.views; return once(isRow(v) ? Object.values(v).filter(isRow).flatMap((h) => Object.keys(h).flatMap((c) => rowsOf(h[c]).map((x) => ({ ...x, h: c })))) : []); };
export const roadClosed = (x) => ['done', 'dropped'].includes(x.status);
/** Numbers about open changes are our own work: on Records, and no problem of the founder's. */
const OURS = ['stalled_items', 'pr_median_age_days'];
/** Its next step names the founder, as written, also when the field can't be read strictly. Then nobody may say that they have nothing to do. */
export const namesYou = (x) => !!x && x.next_step !== undefined && /\b(?:you|your|yours|yourself)\b/i.test(typeof x.next_step === 'string' ? x.next_step : JSON.stringify(x.next_step) ?? '');
/**
 * Missed, and another record says by this item's id that it continues it: then the roadmap alone shows it. No sentence is read for this.
 * The other one must be alive, and the id nobody else's.
 */
export const carriedOn = (x, all) => x.status === 'missed' && typeof x.id === 'string' && all.filter((y) => y.id === x.id).length === 1 && all.some((y) => y !== x && y.id !== x.id && ['proposed', 'approved', 'in_progress', 'done'].includes(y.status) && Array.isArray(y.continues) && y.continues.includes(x.id));
/** Exceptions that say nothing about late, stuck or done. Every other one counts, whatever its level and whoever has it. */
const INFORMATION = ['not_automated', 'orphan_record'];
export const counts = (e) => e.level === 'action' || !INFORMATION.includes(e.kind);
/** Every problem there is, of every kind: commitments, overdue requests, the roadmap, and numbers that need attention. */
export function problemList(model) {
  const cal = tidyCommitments(model.commitments); const now = Date.parse(model.now); const rows = []; const warn = (s) => `<span class="warnt">${s}</span>`;
  const flagged = new Set();
  const together = new Map();
  for (const e of cal.exceptions.filter(counts)) {
    if (e.occurrence_id) flagged.add(e.occurrence_id);
    const own = e.occurrence_id && [...cal.items, ...rowsOf(cal.ready_open)].find((i) => i.occurrence_id === e.occurrence_id);
    const key = e.occurrence_id ? JSON.stringify([e.occurrence_id, e.responsibility_id ?? null, e.acting_owner ?? null]) : null; const same = key && together.get(key); // surely one thing: one row, with all its words
    if (same) { same.what.push(exception(e)); same.details.push(e.kind, e.detail); same.exs.push(e); continue; }
    const r = { exs: [e], occ: e.occurrence_id, title: esc(titleOf(model, { ...own, responsibility_id: e.responsibility_id }) || 'Title not recorded'), what: [exception(e)], owner: e.acting_owner, details: [e.responsibility_id, e.occurrence_id, e.kind, e.detail] }; rows.push(r); if (key) together.set(key, r);
  }
  // Every record is its own problem. Skipped: the same record seen in the second list, and one that its exception already shows.
  const same = (i) => JSON.stringify([i.occurrence_id ?? null, i.responsibility_id ?? null, i.title ?? null, i.state ?? null, i.acting_owner ?? null, parseDue(i.due_at)]);
  const listed = new Map(); const first = openItems(cal); const second = rowsOf(cal.ready_open).filter((i, n, all) => { const k = same(i); if (n === 0) for (const x of first) listed.set(same(x), (listed.get(same(x)) || 0) + 1); const left = listed.get(k) || 0; if (left) listed.set(k, left - 1); return !left; });
  const records = [...first, ...second]; const sharing = (id) => records.filter((x) => x.occurrence_id === id).length;
  for (const i of records) {
    const late = parseDue(i.due_at) < now; if ((!late && !STUCK.has(i.state)) || (i.occurrence_id && flagged.has(i.occurrence_id) && sharing(i.occurrence_id) === 1)) continue;
    rows.push({ occ: i.occurrence_id, title: esc(titleOf(model, i) || 'Title not recorded'), what: [...(STUCK.has(i.state) ? [warn(STUCK.get(i.state))] : []), ...(late ? [`${warn('Overdue')}, was due ${dayTag(i.due_at, model.now)}`] : [])], owner: i.acting_owner, details: [i.responsibility_id, i.occurrence_id] });
  }
  const commitmentRows = rows.length;
  const bare = uncarded(model); const asked = new Set(); let listedRequests = 0;
  for (const q of rowsOf(model.requests)) { const k = JSON.stringify([q.url, q.message_id, q.subject]); listedRequests++; if (asked.has(k)) continue; asked.add(k); if (!bare.some((d) => d.url && d.url === q.url)) rows.push({ request: q, title: link(q.url, q.subject), what: [], owner: (Array.isArray(q.to) ? q.to : [])[0], details: [q.message_id] }); }
  // One row per roadmap item, by the item and not its id; an exception is on every item it names, and alone if it names none.
  const all = roadItems(model); const roads = new Map(); const road = (x) => { if (!roads.has(x)) roads.set(x, { title: esc(x.plain_title || x.title || x.id || 'Title not recorded'), what: [], owner: x.owner, details: [x.id] }); return roads.get(x); };
  for (const e of rowsOf(model.roadmap && model.roadmap.exceptions)) if (e.kind !== 'source_unreadable') {
    const named = e.id ? all.filter((x) => x.id === e.id) : [];
    for (const r of named.length ? named.map(road) : [{ title: esc(e.id || 'Title not recorded'), what: [], details: [e.id] }]) { r.what.push(exception(e)); r.details.push(e.kind, e.detail); if (!named.length) rows.push(r); }
  }
  for (const x of all.filter((y) => !roadClosed(y) && !carriedOn(y, all))) {
    const why = []; if (!['proposed', 'approved', 'in_progress'].includes(x.status)) why.push(warn(esc(typeof x.status === 'string' && x.status.trim() ? x.status === 'missed' && Number.isFinite(parseDue(x.baseline)) ? `Missed. It was due ${shortDay(x.baseline, model.now)}` : plain(ROADMAP_STATUS, x.status) : "We don't know its state")));
    if (parseDue(x.forecast) < now) why.push(`${warn('Past its forecast')}, ${dayTag(x.forecast, model.now)}`);
    if (why.length) road(x).what.push(...why);
  }
  for (const r of roads.values()) rows.push(r);
  for (const d of bare) rows.push({ title: link(d.url, d.title), what: [], uncarded: true, owner: 'Claude', details: [] });
  const askedUnsure = doubts(model, QUIET.asked.needs).length > 0;
  const requests = (k) => k.id === 'requests_overdue' && listedRequests >= k.value; // each is already a row
  const kpis = model.functions.flatMap((f) => f.kpis.filter((k) => k.status === 'attention' && !['bndp_dropped', 'bndp_idle'].includes(k.id) && !OURS.includes(k.id) && !requests(k)).map((k) => ({ f, k })));
  const roadUnsure = roadmapDoubt(model).length > 0; const unsure = commitmentsDoubt(model).length > 0; const unknown = model.functions.flatMap((f) => f.kpis).filter((k) => k.status === 'unknown' && !OURS.includes(k.id)).length;
  return { rows, commitmentRows, kpis, askedUnsure, unsure: unsure || roadUnsure || askedUnsure, commitmentsUnsure: unsure, roadUnsure, unknown, count: rows.length + kpis.length };
}
/**
 * The only way the page says nothing, no or none. Shipped hidden: calm-client shows it only while its sources are still
 * current in the reader's browser; until then, or when any of them is not proven, the reader sees that it is not known.
 */
export function none(model, key, tag = 'p', cls = 'small') {
  const q = QUIET[key]; if (doubts(model, q.needs).length) return `<${tag} class="${tag === 'p' ? 'warnt' : 'small'}">${esc(q.else)}</${tag}>`;
  return `<${tag} class="calm ${cls}" hidden>${esc(q.say)}</${tag}><${tag} class="calmwait ${tag === 'p' ? 'warnt' : 'small'}">${tag === 'p' ? 'Not confirmed as current. Reload to check.' : esc(q.else)}</${tag}>`;
}
/** A task's own title; a bare message id becomes who asked, with the id as the tooltip. */
const unproven = (i) => i.state === 'completed';
/** A listed item that counts as done in its record but has nothing that proves it. */
export const unprovenMark = (i) => (unproven(i) ? ` <span class="late-word">${esc(EXCEPTION.get('completed_without_evidence'))}</span>` : '');
export const taskLink = (model, t) => { if (!/^[A-Z]{2,6}-[A-Z0-9-]+$/.test(t.title || '')) return link(t.url, t.title); const said = t.from ? `Request from ${who(model, t.from)}` : 'Request, sender not recorded'; return `<span title="${esc(t.title)}">${link(t.url, said)}</span>`; };
/** BNDP KPIs come from the Scheduler records (commitments), not GitHub; unknown when no records were supplied. */
export function applyBndp(model) {
  const raw = model.commitments; const c = raw ? tidyCommitments(raw) : null; const shaped = !!raw && Array.isArray(raw.items) && Array.isArray(raw.exceptions);
  // A zero is a claim, so it needs a source that was read and is current; a positive count is its own evidence.
  const zero = (n) => (n || (shaped && idleSourceOk(model)) ? n : null);
  const action = c ? zero(c.exceptions.filter((e) => e.level === 'action' && e.kind !== 'unnamed_blocker').length) : null;
  const notAuto = c ? zero(c.exceptions.filter((e) => e.kind === 'not_automated').length) : null;
  const due = c && shaped && !unreadable(c) ? zero(openItems(c).length) : null;
  const r = c ? idleByOwner(c, model.now, cappedAgents(model)) : null;
  const idle = r && !r.unknown && idleSourceOk(model) ? Object.entries(r.byOwner) : null;
  const sum = (keep) => idle && idle.filter(([o]) => keep(o.startsWith('human:'))).reduce((a, [, n]) => a + n, 0);
  const val = { bndp_dropped: action, bndp_idle: sum((h) => !h), bndp_waiting_person: sum((h) => h), bndp_not_automated: notAuto, bndp_due_14d: due };
  for (const f of model.functions) for (const k of f.kpis) if (k.source === 'bndp') {
    k.value = val[k.id] ?? null;
    k.status = k.value == null ? 'unknown' : k.target == null || k.better === 'neutral' ? 'info' : k.better === 'lower' ? (k.value <= k.target ? 'ok' : 'attention') : (k.value >= k.target ? 'ok' : 'attention');
  }
  for (const f of model.functions) f.attention = f.kpis.filter((k) => k.status === 'attention').length;
  return model;
}
