// The three rows of the list: what the mark shows and what the line says. Pure; nothing is drawn here.
import { needsYou, openItems, recordsOf, doubts, QUIET } from './foryou.mjs';
import { problemList, roadItems, roadClosed, idleByOwner, cappedAgents, hasReady, fmt, counts, namesYou, titleOf, who } from './records.mjs';
import { parseDue, londonDay, shortDay, byUrgency } from './dates.mjs';
import { href } from './status.mjs';
import { next, founderAction, turn } from './fields.mjs';
import { whole } from './html.mjs';
import { healthRows } from './health.mjs';

const obj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const list = (x) => (Array.isArray(x) ? x.filter(obj) : []);
const finite = (s) => typeof s === 'string' && Number.isFinite(parseDue(s));
const OUT = { '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&amp;': '&' };
/** problemList writes markup. Its words are taken out here, and whoever draws them escapes them again. */
const words = (s) => String(s ?? '').replace(/<[^>]*>/g, '').replace(/&(lt|gt|quot|#39|amp);/g, (e) => OUT[e]);
const linkIn = (s) => { const m = /<a href="([^"]*)"/.exec(String(s ?? '')); return m ? href(words(m[1])) : null; };
/** "12:00" in London, or "" when the time is not known. */
export const clock = (s) => (finite(s) ? new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(parseDue(s)) : '');

export const waitingDoubts = (model) => doubts(model, QUIET.waiting.needs);
/** The oldest time any of these sources was read; null when one is not known: an unknown age is never current. */
const oldest = (xs) => (xs.every(finite) ? xs.reduce((a, b) => (parseDue(b) < parseDue(a) ? b : a)) : null);
const sourceTimes = (model) => [model.observed_at, model.commitments && model.commitments.from, model.asks && model.asks.generated_at];
export const waitingSource = (model) => oldest([...sourceTimes(model), model.asks && model.asks.answers_read_at]);
export const problemSource = (model) => oldest([...sourceTimes(model), model.roadmap && model.roadmap.generated_at]);

const past = (a, now) => parseDue(a.due_at) < Date.parse(now);
export const isLate = (a, now) => past(a, now) || a.state === 'missed' || a.recorded === 'missed';
/** Flagged for something that is not about time. */
export const isMarked = (a, now) => !isLate(a, now) && (a.flags || []).length > 0;
/** Late, due today, no date, then the other dates: no date does not mean it can wait. */
const place = (a, now) => { const t = parseDue(a.due_at); return isLate(a, now) || isMarked(a, now) ? 0 : !Number.isFinite(t) ? 2 : londonDay(t) === londonDay(Date.parse(now)) ? 1 : 3; };
/** In an agent's hands, by a name we know, and of one that may act now. A turn that is missing or not known is nobody else's: then the card waits for the founder. */
export const withOther = (model, a) => { const t = a.plain ? null : turn(a, model.names); return t && t.startsWith('agent:') && model.active instanceof Set && model.active.has(t) ? t : null; };
export function waitingView(model) {
  const all = needsYou(model);
  return { other: all.filter((a) => !a.answered && withOther(model, a)).sort((a, b) => place(a, model.now) - place(b, model.now) || byUrgency(a, b)), open: all.filter((a) => !a.answered && !withOther(model, a)).sort((a, b) => place(a, model.now) - place(b, model.now) || byUrgency(a, b)), done: all.filter((a) => a.answered).sort(byUrgency), unsure: waitingDoubts(model).length > 0 };
}

/** Every reason Problems cannot say that all is well. */
export const problemDoubts = (model) => doubts(model, QUIET.trouble.needs);
/** The one record a row is about; two that share an id are nobody's. */
function recordOf(model, r) {
  const c = obj(model.commitments) ? model.commitments : {}; const only = (xs) => (new Set(xs.map((x) => JSON.stringify(x))).size === 1 ? xs[0] : null);
  if (r.occ) return only([...list(c.items), ...list(c.ready_open)].filter((x) => x.occurrence_id === r.occ));
  const id = r.details && r.details[0]; return id ? only(roadItems(model).filter((x) => x.id === id)) : null;
}
/** A thing is counted on one row only: on Waiting for you when it is really there, open, once, and a person's. Two records under one id are nobody's. */
function onWaiting(model, r, open) {
  if (!String(r.owner || '').startsWith('human:')) return false;
  if (r.occ && open.some((a) => a.recordDue && a.occurrence_id === r.occ)) return false; // a conflict stays on Problems
  const c = obj(model.commitments) ? model.commitments : {}; const all = { items: list(c.items), ready_open: list(c.ready_open) };
  if (r.exs && r.exs.length && open.filter((a) => r.exs.every((e) => (a.flags || []).includes(e))).length === 1 && !(r.occ && !recordOf(model, r) && [...all.items, ...all.ready_open].some((x) => x.occurrence_id === r.occ))) return true;
  return !!r.occ && !!recordOf(model, r) && !open.some((a) => a.recordDue && a.occurrence_id === r.occ) && open.filter((a) => a.occurrence_id === r.occ || (!a.plain && !a.occurrence_id && recordsOf(a, all).some((x) => x.occurrence_id === r.occ))).length === 1;
}
const wrong = (what) => { const w = what.map(words).filter((x) => x !== 'Stalled').map((x) => x.replace(/^Overdue, was due (.+)$/, 'Late. It was due $1').replace(/^Past its forecast, (.+)$/, 'Late. It was planned for $1').replace(/^Overdue request$/, 'Late request').replace(/^Still running past its due date$/, 'Late, still running past its due date').replace(/^Blocked$/, 'Stuck').replace(/^Blocked with no valid blocker named$/, 'Stuck, and nothing is named as stopping it')); const l = (x) => /^(Late|Missed)/.test(x); return [...w.filter(l), ...w.filter((x) => !l(x))].map((x) => (/[.!?]$/.test(x) ? x : `${x}.`)).join(' '); };
/** Worst first: needs the founder or not known; nobody named; stuck or no next step; the rest. Among equals: nobody named, then stuck. */
const worst = (r) => (r.act !== 'none' ? 0 : !r.owner ? 1 : !r.step || r.stuck ? 2 : 3);
const worse = (r) => (!r.owner ? 0 : r.stuck ? 1 : 2);
/** A late request: its own name, or else the thing in plain words. Never a body, never a code. */
/** A name from the directory, or what kind of somebody it is: an id is never shown as a name. */
const named = (model, id) => (typeof id === 'string' && model.names && model.names.has(id) ? model.names.get(id) : String(id || '').startsWith('human:') ? 'a person not in the directory' : 'an agent not in the directory');
const andList = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
/** A late request: who asked whom, that it is late, and that no answer can be seen. Its own name and thread only in Details. Never a body, never a code. */
function requestWords(model, q) {
  const to = andList((Array.isArray(q.to) ? q.to : []).map((t) => named(model, t))) || 'somebody not recorded';
  const due = finite(q.due) ? ` It was due ${shortDay(q.due, model.now).replace('Today', 'today')}.` : ''; const asked = finite(q.asked) ? ` Asked ${shortDay(q.asked, model.now).replace('Today', 'today')}.` : '';
  const label = typeof q.label === 'string' && whole(q.label.trim()) ? q.label.trim() : null; const said = `Late.${due}${asked} No answer that we can see.`;
  return { title: label || `A request from ${named(model, q.from)} to ${to}`, what: label ? `From ${named(model, q.from)} to ${to}. ${said}` : said, place: q.label && q.place ? `${q.label}, in ${q.place}` : q.label || q.place || q.subject, from: named(model, q.from) };
}
export function problemView(model) {
  const p = problemList(model); const open = waitingView(model).open; const ids = open.filter((a) => !a.plain).map((a) => a.id).filter((x) => typeof x === 'string');
  const bare = { step: null, by: null, act: null, details: [], stuck: false, link: null };
  const rows = p.rows.filter((r) => !onWaiting(model, r, open)).map((r) => {
    const rec = recordOf(model, r); const dated = /@(\d{4}-\d\d-\d\d)$/.exec(r.occ || ''); const isTime = !r.exs || (rec ? parseDue(rec.due_at) < Date.parse(model.now) || rec.state === 'missed' : !dated || parseDue(dated[1]) < Date.parse(model.now)); const n = rec ? next(rec) : bare; const q = r.request; const said = q ? requestWords(model, q) : null; const idleToo = (r.exs || []).some((e) => e.kind === 'unnamed_blocker'); const what = (x) => (idleToo ? `${x} Not started.` : x); const told = q ? said.what : isTime ? wrong(r.what) : wrong(r.what.map((x) => words(x).replace(/^Missed$/, 'Marked as a problem').replace(/^Still running past its due date$/, 'Marked as a problem'))); const apart = r.occ ? [...waitingView(model).open, ...waitingView(model).other].find((a) => a.recordDue && a.occurrence_id === r.occ) : null; const dueGone = !q && rec && parseDue(rec.due_at) < Date.parse(model.now); const rest = dueGone ? wrong(r.what.filter((x) => !/^(Still running past its due date|Missed|Overdue|Late)/.test(words(x)))) : ''; const quiet = (r.exs || []).filter((e) => e.kind === 'stalled'); const since = quiet.map((e) => (typeof e.detail === 'string' ? /^running with no activity since (\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z) \(allowed gap P[0-9A-Z]+\)$/.exec(e.detail) : null)).map((m) => m && m[1]).find((x) => finite(x)); const still = quiet.length ? ` ${since ? `No sign of work since ${clock(since)} ${shortDay(since, model.now).replace('Today', 'today')}.` : "We don't know when it last moved."}` : ''; const base = what(dueGone ? `Late. It was due ${shortDay(rec.due_at, model.now)}.${rest ? ` ${rest}` : ''}` : told) + (apart ? ` The dates disagree: due ${[clock(apart.recordDue), shortDay(apart.recordDue, model.now).replace('Today', 'today')].filter(Boolean).join(' ')} here, ${[clock(apart.cardDue), shortDay(apart.cardDue, model.now).replace('Today', 'today')].filter(Boolean).join(' ')} on the card.` : ''); const said2 = `${base}${still}`.trim();
    return { request: !!q, occ: r.occ, title: said ? said.title : words(r.title), link: linkIn(r.title), what: said2, late: (!!apart && isLate(apart, model.now)) || isTime && (/^(Late|Missed)/.test(said2) || (!!r.exs && !!rec && (parseDue(rec.due_at) < Date.parse(model.now) || rec.state === 'missed'))), stuck: quiet.length > 0 || /Stuck|Waiting for approval|Outcome unknown/.test(said2), owner: apart ? (withOther(model, apart) ? who(model, withOther(model, apart)) : 'You') : q ? said.from : r.owner ? who(model, r.owner) : null, step: apart ? next(apart).step : n.step, by: apart ? next(apart).by : n.by, uncarded: !!r.uncarded, act: apart ? (withOther(model, apart) ? null : apart.id) : r.uncarded && !doubts(model, QUIET.uncarded.needs).length ? 'none' : rec ? (namesYou(rec) && founderAction(rec, ids) === 'none' ? null : founderAction(rec, ids)) : null, asks: apart ? false : namesYou(rec), notYet: !!apart && !!withOther(model, apart), details: [...(said && said.place ? [`In: ${said.place}`] : []), ...r.details.filter((d) => typeof d === 'string' && d.trim()).map(words)] };
  });
  // Dates that disagree: one row here, whichever is earlier, also when nothing else makes it a problem.
  for (const a of [...open, ...waitingView(model).other].filter((x) => x.recordDue)) if (!rows.some((r) => r.occ && r.occ === a.occurrence_id)) rows.push({ ...bare, occ: a.occurrence_id, title: a.question, what: `The dates disagree: due ${clock(a.recordDue)} ${shortDay(a.recordDue, model.now).replace('Today', 'today')} here, ${clock(a.cardDue)} ${shortDay(a.cardDue, model.now).replace('Today', 'today')} on the card.`, late: isLate(a, model.now), owner: withOther(model, a) ? who(model, withOther(model, a)) : 'You', step: next(a).step, by: next(a).by, act: withOther(model, a) ? null : a.id, notYet: !!withOther(model, a) });
  const c0 = obj(model.commitments) ? model.commitments : {};
  // A late card in somebody else's hands is a problem, also when no record of its own is there to say so.
  for (const a of waitingView(model).other) if ((isLate(a, model.now) || isMarked(a, model.now)) && !rows.some((r) => r.occ && (r.occ === a.occurrence_id || (!a.occurrence_id && recordsOf(a, { items: list(c0.items), ready_open: list(c0.ready_open) }).some((x) => x.occurrence_id === r.occ))))) { const n = next(a); rows.push({ ...bare, occ: a.occurrence_id, title: a.question, what: past(a, model.now) ? `Late. It was due ${shortDay(a.due_at, model.now)}.` : isLate(a, model.now) ? 'Late. It was missed.' : 'Marked as a problem.', late: isLate(a, model.now), owner: who(model, withOther(model, a)), step: n.step, by: n.by, notYet: true }); }
  for (const { f, k } of p.kpis) rows.push({ ...bare, area: f.id, title: `${k.name}: ${fmt(k)}`, what: 'This number needs attention.', owner: f.owner ? who(model, f.owner) : null });
  const c = obj(model.commitments) ? model.commitments : {}; const idle = idleByOwner({ ...c, exceptions: list(c.exceptions), ready_open: Array.isArray(c.ready_open) ? list(c.ready_open) : undefined }, model.now, cappedAgents(model));
  // One thing is one problem: what already has a row of its own is not counted again as work that has not started.
  const titles = (r) => JSON.stringify([r.occ, r.title]); const listed = new Set(p.rows.filter((r) => r.occ).map((r) => titles({ occ: r.occ, title: words(r.title) })));
  // A counted blocker is its own row already, with both words.
  const left = idleByOwner({ exceptions: list(c.exceptions).filter((e) => e.kind === 'unnamed_blocker' && !counts(e)), ready_open: list(c.ready_open).filter((i) => !(i.occurrence_id && listed.has(titles({ occ: i.occurrence_id, title: titleOf(model, i) || 'Title not recorded' })))) }, model.now, cappedAgents(model));
  for (const [o, n] of Object.entries(left.byOwner)) if (!o.startsWith('human:')) rows.push({ ...bare, title: n === 1 ? 'One piece of work has not started' : `${n} pieces of work have not started`, what: 'It is ready, and nothing is named as stopping it.', owner: o === 'no owner' ? null : who(model, o) });
  const unknown = [...(hasReady(c) ? [] : ['We could not read which work is ready.']), ...(idle.unknown ? [`${idle.unknown === 1 ? 'One thing' : `${idle.unknown} things`} we promised cannot be placed: no start time we can read.`] : []), ...(p.unknown ? [`${p.unknown === 1 ? 'One number is' : `${p.unknown} numbers are`} not known. A problem may be hidden there.`] : [])];
  const doubt = problemDoubts(model); rows.sort((a, b) => worst(a) - worst(b) || worse(a) - worse(b));
  // Trouble on the machine the agents work on comes first: work fails after it.
  rows.unshift(...healthRows(model));
  return { rows, unknown, doubt, unsure: doubt.length + unknown.length > 0 };
}

/** The mark: shape first. Late wins over "?", which then stands inside it; a number is a claim, so it needs no doubt. */
function mark({ n, late, unsure, quiet, line, time }) {
  const m = late ? 'late' : unsure ? 'unknown' : n ? 'number' : 'zero'; const said = [...(n ? [String(n)] : []), ...(late ? ['late'] : [])].join(', ');
  return { mark: m, text: unsure ? '?' : String(n), late, line: n ? line : unsure ? quiet.else : quiet.say, rest: n && unsure ? 'We could not check the rest' : '', time: unsure || n ? '' : time, said: unsure ? (said ? `${said}, and we could not check everything` : QUIET.trouble.else) : said || quiet.say };
}
/** Anything late or stuck in any record, whoever has it and wherever it is shown. Every sentence that says nothing is made from this, never from the rows. */
export function trouble(model) {
  const now = Date.parse(model.now); const c = obj(model.commitments) ? model.commitments : {}; const w = waitingView(model); const road = roadItems(model);
  return openItems({ items: list(c.items), exceptions: list(c.exceptions) }).concat(list(c.ready_open)).some((i) => parseDue(i.due_at) < now || !['scheduled', 'due', 'running'].includes(i.state)) || list(c.exceptions).some(counts)
    || [...w.open, ...w.other].some((a) => isLate(a, model.now) || isMarked(a, model.now)) || road.some((x) => !roadClosed(x) && (parseDue(x.forecast) < now || parseDue(x.baseline) < now || !['proposed', 'approved', 'in_progress'].includes(x.status)))
    || list(model.roadmap && model.roadmap.exceptions).length > 0 || list(model.requests).length > 0 || list(model.attention).some((d) => d.overdue === true);
}
/** May it be said that everything we marked done has a record? */
export const doneProven = (model) => !list(obj(model.commitments) ? model.commitments.exceptions : []).some((e) => e.kind === 'completed_without_evidence');
/** What an empty Problems may say. With anything late or stuck elsewhere it speaks only of the rest. */
export const problemQuiet = (model) => (trouble(model) ? 'others' : 'trouble');
export function rows(model) {
  const w = waitingView(model); const p = problemView(model);
  const lateFirst = (xs, f) => xs.find(f) || xs[0] || {};
  const now = roadItems(model).filter((x) => !roadClosed(x)).sort((a, b) => ['now', 'next', 'later'].indexOf(a.h) - ['now', 'next', 'later'].indexOf(b.h) || (parseDue(a.forecast) || Infinity) - (parseDue(b.forecast) || Infinity))[0];
  const road = doubts(model, QUIET.planned.needs).length > 0; const day = now && finite(now.forecast) ? shortDay(now.forecast, model.now) : 'No date given';
  return {
    waiting: mark({ n: w.open.length, late: w.open.some((a) => isLate(a, model.now)), unsure: w.unsure, quiet: QUIET.waiting, line: (w.open[0] || {}).question, time: clock(waitingSource(model)) }),
    problems: mark({ n: p.rows.length, late: p.rows.some((r) => r.late), unsure: p.unsure, quiet: QUIET[problemQuiet(model)], line: lateFirst(p.rows, (r) => r.late).title, time: clock(problemSource(model)) }),
    roadmap: road ? { mark: 'unknown', text: '?', late: false, line: QUIET.planned.else, rest: '', time: '', said: QUIET.planned.else }
      : { mark: 'roadmap', text: '', late: false, line: now ? `${now.plain_title || now.title}. ${day}` : QUIET.planned.say, rest: '', time: '', said: '' },
  };
}
