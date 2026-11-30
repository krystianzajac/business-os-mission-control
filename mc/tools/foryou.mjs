// What needs a person, decided from the records alone. Pure.
import { href } from './status.mjs';
import { parseDue, londonDay, shortDay } from './dates.mjs';

/** Still to do, as Connect defines it: closed states are closed, unless the record is flagged as unproven or shares its id. */
export function openItems(c) {
  const unsettled = new Set((c.exceptions || []).filter((e) => ['completed_without_evidence', 'duplicate'].includes(e.kind)).map((e) => e.occurrence_id));
  return (c.items || []).filter((i) => !['completed', 'cancelled', 'superseded'].includes(i.state) || (i.occurrence_id != null && unsettled.has(i.occurrence_id)));
}

const obj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const list = (x) => (Array.isArray(x) ? x.filter(obj) : []);
const text = (x) => typeof x === 'string' && x.trim() !== '';
/** Something a reader can see: not only spaces, marks or characters that show nothing. */
const named = (x) => typeof x === 'string' && /[\p{L}\p{N}\p{P}\p{S}]/u.test(x.replace(/[\p{Default_Ignorable_Code_Point}\u2800]/gu, ''));
const nameOf = (...xs) => xs.find(named) || 'Title not recorded';
const person = (x) => String(x.acting_owner || '').startsWith('human:');
const dateOf = (occurrenceId) => (String(occurrenceId || '').match(/@(\d{4}-\d\d-\d\d)$/) || [])[1];

/** Asks come as {generated_at, asks: []}. A bare array still shows its cards, but proves no age. */
export function readAsks(asks) {
  const wrapped = obj(asks); const raw = wrapped ? asks.asks : asks;
  return { list: list(raw), generated_at: wrapped ? asks.generated_at : undefined, ok: Array.isArray(raw) && raw.every((a) => obj(a) && text(a.id) && text(a.question)) };
}

/**
 * GitHub decisions raised for a person. One is left out only when an open card names exactly that decision, by its message
 * id or the link to its comment, and nothing else carries the same name. An issue never covers what is asked inside it.
 */
export function raised(model, openCards) {
  const all = list(model.attention); const named = new Set(openCards.map((a) => a.ref).filter(text));
  const names = (d) => [d.message_id, /#issuecomment-\d+$/.test(d.url) ? d.url : null].filter(text);
  return all.filter((d) => !names(d).some((n) => named.has(n) && all.filter((x) => names(x).includes(n)).length === 1));
}

/** Same GitHub issue, for wording only: it relates a card and a decision and never hides either. */
export function sameIssue(ref, url) {
  const r = /^(?:([\w.-]+)\/)?([\w.-]+)#(\d+)$/.exec(text(ref) ? ref : ''); const u = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/(?:issues|pull)\/(\d+)(?:#issuecomment-\d+)?$/.exec(text(url) ? url : '');
  return !!r && !!u && (!r[1] || r[1] === u[1]) && r[2] === u[2] && r[3] === u[3];
}

/** A card covers one occurrence: the one it names, or else the one of its responsibility with the same due time. */
function covers(ask, row) {
  if (ask.occurrence_id) return ask.occurrence_id === row.occurrence_id;
  if (!row.responsibility_id || ask.id !== row.responsibility_id) return false;
  const due = parseDue(ask.due_at); if (!Number.isFinite(due)) return false;
  return row.due_at ? parseDue(row.due_at) === due : dateOf(row.occurrence_id) === londonDay(due);
}

/** Case, spaces and the shape of an apostrophe are not differences between two answers; everything else is. */
const plainAnswer = (s) => (text(s) ? s.normalize('NFC').replace(/[\u2018\u2019\u02bc\u00b4`]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase() : null);
/**
 * Why an answered card is still open, or null when its answer closes it. It closes only when the record's own `closes` list
 * has that answer, the answer is proven to be for this occurrence, and the item is not missed, overdue or flagged. Answers
 * are stored by responsibility, so without an occurrence id only a one-off rule proves the second.
 */
function stillOpen(model, ask, c) {
  const a = ask.answered; const said = obj(a) ? plainAnswer(a.answer) : null;
  if (!said) return 'the answer could not be read';
  if (!Array.isArray(ask.closes) || !ask.closes.some((x) => plainAnswer(x) === said)) return 'unlisted';
  const rule = model.schedule && model.schedule.get(ask.id);
  const own = a.occurrence_id ? !!ask.occurrence_id && a.occurrence_id === ask.occurrence_id : !!rule && ['one_off', 'fixed_date'].includes(rule.kind);
  if (!own) return 'it may answer an earlier occurrence';
  if (!(parseDue(ask.due_at) >= Date.parse(model.now))) return 'overdue, or due date not known';
  if (recordsOf(ask, c).some((i) => i.state === 'missed')) return 'missed';
  return flagged(ask, c) ? 'flagged as a problem' : null;
}
const recordsOf = (ask, c) => [...c.items, ...c.ready_open].filter((i) => covers(ask, i));
/** A moved record keeps the id of its old date, so its flags are found by the id of the item, not only by the card's date. */
function flagged(ask, c) {
  const ids = new Set(recordsOf(ask, c).map((i) => i.occurrence_id).filter(text));
  return c.exceptions.some((e) => e.level === 'action' && (e.occurrence_id ? ids.has(e.occurrence_id) || covers(ask, e) : e.responsibility_id === ask.id));
}
/** A card may be left closed only when its own commitment, if there is one, is neither flagged, stuck, overdue nor unclear. */
const recordFine = (model, ask, c) => !flagged(ask, c) && recordsOf(ask, c).every((i) => ['completed', 'cancelled', 'superseded'].includes(i.state) || (['scheduled', 'due', 'running'].includes(i.state) && parseDue(i.due_at) >= Date.parse(model.now)));
/** A raised decision may be left closed only when nothing about it is missing, doubted or odd. */
const decisionFine = (d) => named(d.title) && Number.isFinite(parseDue(d.since)) && !!href(d.url) && [undefined, false].includes(d.overdue) && [undefined, true].includes(d.verified);

/** Everything that needs a person: cards, then each open human occurrence or exception with no card, then raised decisions. */
export function needsYou(model) {
  const c = { items: list(obj(model.commitments) && model.commitments.items), ready_open: list(obj(model.commitments) && model.commitments.ready_open), exceptions: list(obj(model.commitments) && model.commitments.exceptions) }; const items = c.items;
  const cards = readAsks(model.asks).list.map((a) => { const because = a.answered ? stillOpen(model, a, c) : null; return { ...a, question: nameOf(a.question), unclear: !named(a.question) || !recordFine(model, a, c), ...(because ? { answered: null, earlier: a.answered, because } : {}) }; });
  const rows = new Map(); let lone = 0; // one row per occurrence; a record with no occurrence id always stands alone
  const row = (x) => { const k = x.occurrence_id ? `o:${x.occurrence_id}` : `r:${lone++}`; if (!rows.has(k)) rows.set(k, { occurrence_id: x.occurrence_id, responsibility_id: x.responsibility_id, flags: [] }); return rows.get(k); };
  for (const e of (c.exceptions || []).filter((x) => x.level === 'action' && person(x))) {
    const r = row(e); const own = e.occurrence_id ? items.find((i) => i.occurrence_id === e.occurrence_id) : null;
    Object.assign(r, { question: nameOf(own && own.title, e.responsibility_id), due_at: own && own.due_at }); r.flags.push(e);
  }
  for (const i of [...openItems(c), ...c.ready_open].filter(person)) Object.assign(row(i), { question: nameOf(i.title, i.responsibility_id), due_at: i.due_at, state: i.state, unclear: !named(i.title) });
  const plain = [...rows.values()].filter((r) => !cards.some((a) => covers(a, r)))
    .map((r) => ({ ...r, id: r.responsibility_id, due_at: r.due_at || dateOf(r.occurrence_id), plain: true }));
  const decisions = raised(model, cards.filter((a) => !a.answered)).map((d) => ({ question: nameOf(d.title), unclear: !decisionFine(d), link: d.url, why: `On GitHub since ${Number.isFinite(parseDue(d.since)) ? shortDay(d.since, model.now).replace('Today', 'today') : 'an unknown date'}${d.overdue ? ' (overdue)' : ''}`, plain: true, raised: true, see: cards.filter((a) => !a.answered && sameIssue(a.ref, d.url)).map((a) => a.n) }));
  return [...cards, ...plain, ...decisions];
}

/**
 * Is every raised decision really shown in For you, on its own card or on the open card that names it, with nothing more to
 * say about it? Only then is it not a problem as well. It starts from no: overdue, unverified, unreadable, missing, repeated,
 * or a count that does not match, and the numbers stay in Problems.
 */
export function decisionsShown(model, count) {
  const all = model.attention;
  if (!Array.isArray(all) || !all.length || count !== all.length || doubts(model, ['github']).length) return false;
  if (!all.every((d) => obj(d) && text(d.title) && Number.isFinite(parseDue(d.since)) && href(d.url) && d.overdue !== true && d.verified !== false)) return false;
  if (new Set(all.map((d) => `${d.url} ${d.message_id ?? ''}`)).size !== all.length) return false;
  const list = needsYou(model).filter((a) => !a.answered); const refs = list.filter((a) => !a.plain).map((a) => a.ref).filter(text);
  return all.every((d) => list.some((a) => a.raised && a.link === d.url && a.question === d.title) || refs.includes(d.message_id) || refs.includes(d.url));
}

const OWNER = /^(human|agent|service):[a-z0-9][a-z0-9-]{1,62}$/;
const STATES = ['scheduled', 'due', 'running', 'blocked', 'awaiting_authority', 'completed', 'missed', 'cancelled', 'unknown', 'superseded'];
// Kinds that describe one commitment. Anything else, including a source, checker or owner problem, means the list cannot be trusted.
const KINDS = ['missed', 'stalled', 'duplicate', 'completed_without_evidence', 'unnamed_blocker', 'unknown_outcome', 'silent_change', 'overdue_running', 'owner_without_deputy', 'not_automated'];

/** Age proven: a zoned time, not in the future, no older than the limit. */
function current(model, at) {
  const now = typeof model.now === 'string' ? parseDue(model.now) : NaN; const max = model.max_source_age_minutes;
  if (typeof at !== 'string' || !at.includes('T') || !(typeof max === 'number' && max > 0)) return false;
  const age = now - parseDue(at); return age >= 0 && age <= max * 60e3;
}

/** Why the commitments are not proven. Empty only when their shape, read and age all are. */
export function commitmentsDoubt(model) {
  const c = model.commitments; if (!obj(c)) return ['commitments: not read'];
  const why = [];
  if (!current(model, c.from)) why.push('commitments: age unknown or too old');
  if (typeof c.to !== 'string' || !(parseDue(c.to) > parseDue(c.from))) why.push('commitments: window unknown');
  if (!Array.isArray(c.ready_open)) return [...why, 'commitments: list of ready work missing'];
  if (!Array.isArray(c.items) || !Array.isArray(c.exceptions) || !c.ready_open.every(obj) || !c.items.every(obj) || !c.exceptions.every(obj)) return [...why, 'commitments: malformed'];
  if (![...c.items, ...c.ready_open].every((i) => text(i.occurrence_id) && STATES.includes(i.state) && Number.isFinite(parseDue(i.due_at)))) why.push('commitments: an item is malformed');
  if (![...openItems(c), ...c.ready_open].every((i) => typeof i.acting_owner === 'string' && OWNER.test(i.acting_owner))) why.push('commitments: an open item lacks a valid owner');
  const harmless = (e) => e.kind === 'orphan_record' && e.level === 'info'; // a closed record nobody has to act on
  if (!c.exceptions.every((e) => harmless(e) || KINDS.includes(e.kind) && ['action', 'info'].includes(e.level) && (e.level === 'info' || (typeof e.acting_owner === 'string' && OWNER.test(e.acting_owner))))) why.push('commitments: a problem is unrecognised, or is about the source, checker or owner');
  return why;
}

/** Why the roadmap is not proven. A roadmap that was never configured makes no claim, so it is no doubt. */
export function roadmapDoubt(model) {
  const r = model.roadmap; if (r === undefined) return [];
  if (!obj(r) || !obj(r.views) || !Array.isArray(r.exceptions) || !r.exceptions.every(obj)) return ['roadmap: not read or malformed'];
  const item = (x) => obj(x) && text(x.id) && text(x.title);
  if (!Object.values(r.views).every((v) => obj(v) && Object.entries(v).every(([h, xs]) => ['now', 'next', 'later'].includes(h) && Array.isArray(xs) && xs.every(item)))) return ['roadmap: not read or malformed'];
  if (r.exceptions.some((e) => e.kind === 'source_unreadable')) return ['roadmap: not read or malformed'];
  return current(model, r.generated_at) ? [] : ['roadmap: age unknown or too old'];
}
function githubDoubt(model) {
  const why = obj(model.sources) && Array.isArray(model.sources.snapshot) ? [...model.sources.snapshot] : ['GitHub: not read'];
  if (model.fresh !== true || !current(model, model.observed_at)) why.push('GitHub: age unknown or too old');
  if (!Array.isArray(model.attention) || !model.attention.every(obj)) why.push('GitHub decisions: not read');
  return why;
}
function asksDoubt(model) {
  const asks = readAsks(model.asks); const why = [];
  if (!asks.ok) why.push('cards list: not read or malformed');
  if (!current(model, asks.generated_at)) why.push('cards list: age unknown or too old');
  return why;
}
const PROOF = { github: githubDoubt, commitments: commitmentsDoubt, asks: asksDoubt, roadmap: roadmapDoubt };
/** Why the named sources are not proven: shape, read and age. Empty only when all of them are. */
export const doubts = (model, needs) => needs.flatMap((n) => PROOF[n](model));

/**
 * Every sentence on the page that says nothing, no or none. `say` appears only when every source in `needs` is proven and
 * there is nothing to show; otherwise `else`. A test fails if such a sentence is written anywhere else.
 */
export const QUIET = {
  needs: { needs: ['github', 'commitments', 'asks'], say: 'Nothing needs you right now.', else: 'Unknown whether anything needs you.' },
  late: { needs: ['commitments'], say: 'No commitments are late, stuck or marked done without evidence.', else: 'Problems unknown: commitments not confirmed as read and current.' },
  due: { needs: ['commitments'], say: 'Nothing due in the window.', else: 'Unknown: commitments not confirmed as read and current.' },
  roadmap: { needs: ['roadmap'], say: 'Nothing now or in progress.', else: 'Roadmap unknown: not confirmed as read and current.' },
  tasks: { needs: ['github'], say: 'None visible', else: 'Unknown' },
  card: { needs: ['asks'], say: 'No card yet', else: 'Card unknown' },
  unlisted: { needs: ['asks'], say: 'no record that this answer closes it', else: 'unknown whether this answer closes it' },
};

/**
 * The only function that decides "nothing needs you". It starts from unknown: every source must prove its shape, that it
 * was read, and its age, and then the list must be empty.
 */
export function calmState(model) {
  const why = doubts(model, QUIET.needs.needs); const known = why.length === 0;
  return { known, why, calm: known && needsYou(model).every((a) => a.answered) };
}
