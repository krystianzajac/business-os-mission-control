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
/** The plain title, the occurrence's own or its responsibility's, before any raw one. */
export const plainOf = (model, x) => [x && x.plain_title, model.plainTitles && x && model.plainTitles.get(x.responsibility_id)].find(named);
/** Waiting holds the founder's. Another person's record is the roadmap's or, when late, stuck or flagged, a problem under their name. */
const person = (x) => x.acting_owner === 'human:founder';
const dateOf = (occurrenceId) => (String(occurrenceId || '').match(/@(\d{4}-\d\d-\d\d)$/) || [])[1];

/** Asks come as {generated_at, asks: []}. A bare array still shows its cards, but proves no age. */
export function readAsks(asks) {
  const wrapped = obj(asks); const raw = wrapped ? asks.asks : asks;
  return { list: list(raw), generated_at: wrapped ? asks.generated_at : undefined, ok: Array.isArray(raw) && raw.every((a) => obj(a) && text(a.id) && text(a.question)) };
}

/** Same GitHub issue: repo#5 or owner/repo#5, and its link. */
function sameIssue(ref, url) {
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
export const recordsOf = (ask, c) => [...c.items, ...c.ready_open].filter((i) => covers(ask, i));
/** A moved record keeps the id of its old date, so its flags are found by the id of the item, not only by the card's date. */
const flagsOf = (ask, c) => { const ids = new Set(recordsOf(ask, c).map((i) => i.occurrence_id).filter(text)); return c.exceptions.filter((e) => e.level === 'action' && (e.occurrence_id ? ids.has(e.occurrence_id) || covers(ask, e) : e.responsibility_id === ask.id)); };
const flagged = (ask, c) => flagsOf(ask, c).length > 0;
/** A card may be left closed only when its own commitment, if there is one, is neither flagged, stuck, overdue nor unclear. */
const recordFine = (model, ask, c) => !flagged(ask, c) && recordsOf(ask, c).every((i) => ['completed', 'cancelled', 'superseded'].includes(i.state) || (['scheduled', 'due', 'running'].includes(i.state) && parseDue(i.due_at) >= Date.parse(model.now)));
/** Everything that needs a person: cards, then each open human occurrence or exception with no card. Nothing comes or goes by GitHub. */
export function needsYou(model) {
  const c = { items: list(obj(model.commitments) && model.commitments.items), ready_open: list(obj(model.commitments) && model.commitments.ready_open), exceptions: list(obj(model.commitments) && model.commitments.exceptions) }; const items = c.items;
  const cards = readAsks(model.asks).list.map((a) => { const because = a.answered ? stillOpen(model, a, c) : null; const recs = recordsOf(a, c).filter((i) => Number.isFinite(parseDue(i.due_at))); const earliest = recs.map((i) => i.due_at).sort((x, y) => parseDue(x) - parseDue(y))[0]; const apart = !!earliest && parseDue(earliest) !== parseDue(a.due_at); // as instants
    return { ...a, ...(apart ? { due_at: parseDue(earliest) < parseDue(a.due_at) || !Number.isFinite(parseDue(a.due_at)) ? earliest : a.due_at, cardDue: a.due_at, recordDue: earliest } : {}), flags: flagsOf(a, c), recorded: (recordsOf(a, c).find((i) => ['blocked', 'awaiting_authority', 'unknown', 'missed'].includes(i.state)) || {}).state, question: nameOf(a.question), unclear: !named(a.question) || !recordFine(model, a, c), ...(because ? { answered: null, earlier: a.answered, because } : {}) }; });
  const rows = new Map(); let lone = 0; // one row per occurrence; a record with no occurrence id always stands alone
  const row = (x) => { const k = x.occurrence_id ? `o:${x.occurrence_id}` : `r:${lone++}`; if (!rows.has(k)) rows.set(k, { occurrence_id: x.occurrence_id, responsibility_id: x.responsibility_id, flags: [] }); return rows.get(k); };
  for (const e of (c.exceptions || []).filter((x) => x.level === 'action' && person(x))) {
    const r = row(e); const own = e.occurrence_id ? items.find((i) => i.occurrence_id === e.occurrence_id) : null;
    Object.assign(r, { question: nameOf(plainOf(model, { ...own, responsibility_id: e.responsibility_id }), own && own.title, e.responsibility_id), due_at: own && own.due_at }); r.flags.push(e);
  }
  for (const i of [...openItems(c), ...c.ready_open].filter(person)) Object.assign(row(i), { question: nameOf(plainOf(model, i), i.title, i.responsibility_id), due_at: i.due_at, state: i.state, unclear: !named(i.title) && !named(plainOf(model, i)) });
  const plain = [...rows.values()].filter((r) => !cards.some((a) => covers(a, r)))
    .map((r) => ({ ...r, id: r.responsibility_id, due_at: r.due_at || dateOf(r.occurrence_id), plain: true }));
  return [...cards, ...plain];
}

const readable = (c) => Array.isArray(c) && c.every(text);
/** Cards whose `covers` is there and is no list of names. Their source still names what it names. */
export const misread = (model) => readAsks(model.asks).list.filter((a) => a.covers !== undefined && !readable(a.covers));
/**
 * Requests for a decision seen on GitHub that no card here names, answered or not: a labelled issue by repo#number or its link, a message by its
 * id, when no other request has it, or the link to its comment. A card names all it covers in the list `covers`; without it, its source.
 */
export function uncarded(model) {
  const all = list(model.attention); const names = needsYou(model).filter((a) => !a.plain).flatMap((a) => (readable(a.covers) ? a.covers : [a.ref])).filter(text);
  const is = (d, n) => n === d.url || (d.source === 'label' ? sameIssue(n, d.url) : n === d.message_id && all.filter((x) => x.message_id === n).length === 1);
  return all.filter((d) => !names.some((n) => is(d, n))).map((d) => ({ ...d, title: nameOf(d.title) }));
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
  if (!Array.isArray(model.attention) || !model.attention.every(obj)) why.push('GitHub requests: not read');
  return why;
}
function asksDoubt(model) {
  const asks = readAsks(model.asks); const why = [];
  if (!asks.ok) why.push('cards list: not read or malformed');
  if (!current(model, asks.generated_at)) why.push('cards list: age unknown or too old');
  if (misread(model).length) why.push('cards list: what a card covers could not be read');
  return why;
}
/** The answers were read whole, and lately. Not known unless the list of cards says when. */
const answersDoubt = (model) => (obj(model.asks) && model.asks.answers_incomplete_at !== undefined ? ['answers: the last read was not complete'] : current(model, obj(model.asks) ? model.asks.answers_read_at : undefined) ? [] : ['answers: not known when they were read']);
/** A roadmap that was never set up makes no claim of its own, but it cannot prove that there is none. */
const setDoubt = (model) => (obj(model.roadmap) ? [] : ['roadmap: not set up']);
const PROOF = { answers: answersDoubt, set: setDoubt, github: githubDoubt, commitments: commitmentsDoubt, asks: asksDoubt, roadmap: roadmapDoubt };
/** Why the named sources are not proven: shape, read and age. Empty only when all of them are. */
export const doubts = (model, needs) => needs.flatMap((n) => PROOF[n](model));

/**
 * Every sentence on the page that says nothing, no or none. `say` appears only when every source in `needs` is proven and
 * there is nothing to show; otherwise `else`. A test fails if such a sentence is written anywhere else.
 */
export const QUIET = {
  needs: { needs: ['github', 'commitments', 'asks'], say: 'Nothing needs you right now.', else: 'Unknown whether anything needs you.' },
  due: { needs: ['commitments'], say: 'Nothing due in the window.', else: 'Unknown: commitments not confirmed as read and current.' },
  tasks: { needs: ['github'], say: 'None visible', else: 'Unknown' },
  card: { needs: ['asks'], say: 'No card yet', else: 'Card unknown' },
  uncarded: { needs: ['asks'], say: "Somebody asked you for a decision on GitHub, and there is no card yet. We don't know if you need to do anything.", else: 'Somebody asked for a decision. Whether there is a card is unknown.' },
  asked: { needs: ['github', 'asks'], say: 'No request for a decision without a card was seen.', else: 'Unknown whether somebody asked for a decision without a card.' },
  waiting: { needs: ['github', 'commitments', 'asks', 'answers'], say: 'Nothing is waiting for you', else: 'We could not check what waits for you' },
  trouble: { needs: ['github', 'commitments', 'asks', 'roadmap', 'set'], say: 'Nothing we track is late or stuck', else: 'We could not check everything' },
  others: { needs: ['github', 'commitments', 'asks', 'roadmap', 'set'], say: 'Nothing else we track is late or stuck', else: 'We could not check everything' },
  planned: { needs: ['roadmap', 'set'], say: 'Nothing is planned in the roadmap', else: 'We could not read the roadmap' },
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
