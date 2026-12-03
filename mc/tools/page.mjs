// The pages: one list with the opened item beside it, and Records. Markup only; what is said is decided in rows.mjs and foryou.mjs.
import { html, constant, exact, whole } from './html.mjs';
import { esc, fmt, LABEL, who, withNames, plain, exception, AGENT_STATUS, VENDOR, WAKE, ROADMAP_STATUS, HORIZONS, isRow, tidyCommitments, grouped, titleOf, roadItems, roadClosed, taskLink, unprovenMark, idleByOwner, cappedAgents } from './records.mjs';
import { none } from './records.mjs';
import { openItems, doubts, commitmentsDoubt, QUIET } from './foryou.mjs';
import { rows, waitingView, problemView, waitingDoubts, waitingSource, problemSource, problemQuiet, doneProven, isLate, isMarked, withOther, clock } from './rows.mjs';
import { parseDue, shortDay, dayTag, byUrgency } from './dates.mjs';
import { turn, youDo, minutes, next, about } from './fields.mjs';
import { href } from './status.mjs';

const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'";
const BACK = constant('<a class="round-btn back" href="#list" aria-label="Back to the list"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7"/></svg></a>');
const WE = { turn: "We don't know whose turn it is.", youDo: 'What you do is not written down.', step: 'Next step not recorded.', by: "We don't know when.", date: 'No date given.', name: "We can't prove who answered." };
/** "17:00 today", "Wed 2 Dec": a plain date has no hour. */
const by = (s, now) => { const t = parseDue(s); if (!Number.isFinite(t)) return ''; const day = shortDay(s, now).replace('Today', 'today').replace('Tomorrow', 'tomorrow'); return String(s).includes('T') ? `${clock(s)} ${day}` : day; };
/** A sentence of a record, ended, so that the next one never runs into it. */
const stop = (s) => (/[.!?]$/.test(s) ? s : `${s}.`);
const nextBy = (n, now) => (n.by === 'none' ? WE.date : n.by ? `By ${by(n.by, now)}.` : WE.by);

/** A sentence that says what is known may wrap and is never cut. A title may be. */
const states = (line) => Object.values(QUIET).some((q) => line === q.say || line === q.else);
/** One row. What it claims ships hidden, and shows only while its sources are still current in the reader's browser; until then: "?". */
function listRow(id, title, r, src) {
  const one = (k, cls, hidden) => html`<a class="row${k.late ? ' late' : ''} ${constant(cls)}" href="#${id}"${hidden ? constant(' hidden') : ''}><span class="mark ${k.mark}" aria-hidden="true">${k.mark === 'roadmap' ? constant('<svg viewBox="0 0 24 24"><path d="M5 7h14M5 12h9M5 17h5"/></svg>') : html`<b>${k.text}</b>`}</span><span class="row-main"><span class="row-top"><b class="row-name">${title}</b>${k.said ? html`<span class="sr-only">: ${k.said}.</span>` : ''}${k.time ? html`<time class="row-time">${k.time}</time>` : ''}</span><span class="row-preview${states(k.line) ? ' whole' : ''}">${k.late ? html`<b>Late:</b> ` : ''}${k.line}</span>${k.rest ? html`<span class="row-rest">${k.rest}</span>` : ''}${id === 'waiting' ? constant('<span class="just row-rest" hidden></span>') : ''}</span></a>`;
  if (r.text === '?') return html`<li data-src="${src}">${one(r, '', false)}</li>`;
  const q = { waiting: QUIET.waiting, problems: QUIET.trouble, roadmap: QUIET.planned }[id]; const known = r.mark !== 'zero';
  const old = { ...r, mark: r.late ? 'late' : 'unknown', text: '?', line: known ? r.line : q.else, rest: known ? QUIET.trouble.else : '', time: '', said: r.late ? `late, and we could not check everything` : QUIET.trouble.else };
  return html`<li data-src="${src}">${one(r, 'calm', true)}${one(old, 'calmwait', false)}</li>`;
}
const view = (id, title, sub, body, foot = '', named = '') => html`<section class="view" id="${id}" aria-labelledby="${named || `${id}-t`}" data-src="${id.startsWith('card-') ? 'waiting' : id}"><header class="bar conv-head">${BACK}<div class="who"><h2 class="who-name" id="${id}-t" tabindex="-1"${named ? html` aria-describedby="${named}"` : ''}>${title}</h2>${sub ? html`<p class="quiet">${sub}</p>` : ''}</div></header><div class="scroll" tabindex="0" role="group" aria-labelledby="${id}-t"><div class="say">${body}</div></div>${foot}</section>`;

/** The occurrence id the answers API accepts: this record's id and a real date. Anything else is not sent. */
export const occurrenceOf = (a) => { const o = typeof a.occurrence_id === 'string' ? a.occurrence_id : ''; const day = o.slice(`${a.id}@`.length); return o.startsWith(`${a.id}@`) && day.length === 10 && Number.isFinite(parseDue(day)) ? o : ''; };
/** An address for a card that stays the same when the page is built again, and is never shared by two. */
function addresses(all) { const seen = new Set(); const out = new Map(); for (const a of all) { const base = `card-${String(a.occurrence_id || a.id || 'x').replace(/[^A-Za-z0-9-]/g, '-').slice(0, 60)}`; let k = base; for (let n = 2; seen.has(k); n++) k = `${base}-${n}`; seen.add(k); out.set(a, k); } return out; }
/** What its record says about it, wherever it stands: a thing on Waiting that is stuck says so. */
const STATE = { blocked: 'Stuck.', awaiting_authority: 'Waiting for approval.', unknown: 'We do not know how it ended.' };
const stateOf = (a) => STATE[a.recorded ?? a.state] ?? '';
const lateLine = (a, now) => (parseDue(a.due_at) < Date.parse(now) ? `Late. It was due ${shortDay(a.due_at, now).replace('Today', 'today')}.` : isLate(a, now) ? 'Late. It was missed.' : 'Marked as a problem.');
/** Done keeps both labels in one grid cell, so arming it cannot change its size or move anything. */
const answerButton = (o, primary) => html`<button type="button" class="btn${primary ? ' pri' : ''}" data-answer="${exact(o)}" disabled>${o === 'Done' ? constant('<span>Done</span><span>Tap again to confirm</span>') : exact(o)}</button>`;

const detailsOf = (...xs) => html`<details><summary>Details</summary>${xs.map((x) => html`<p class="quiet">${x}</p>`)}</details>`;
/** An answer belongs to this card only when it names this card's occurrence. */
const own = (x) => !!x && typeof x.answer === 'string' && !!x.answer.trim() && typeof x.occurrence_id === 'string' && x.occurrence_id !== '' && x.occurrence_id === (x.of ?? '');
/** The answers that close a card, for the page to move it to Answered at once. Only where the Answered list is shown. */
const closesOf = (a, on) => (on && Array.isArray(a.closes) && a.closes.some((o) => typeof o === 'string' && o) ? html` data-closes="${exact(JSON.stringify(a.closes.filter((o) => typeof o === 'string' && o)))}"` : '');
function cardView(model, a, id, answeredOn = false) {
  const now = model.now; const late = !a.answered && (isLate(a, now) || isMarked(a, now)) ? html`<p class="late-word">${lateLine(a, now)}</p>` : '';
  if (a.plain) return view(id, 'Waiting for you', '', html`<div class="bubble">${late}<p><b id="${id}-q">${a.question}</b></p>${stateOf(a) ? html`<p><b>${stateOf(a)}</b></p>` : ''}${(a.flags || []).map((e) => html`<p>${constant(exception(e))} ${withNames(model, e.detail)}</p>`)}<p>${constant(none(model, 'card', 'span'))}</p></div>${a.id ? detailsOf(a.id) : ''}`, '', `${id}-q`);
  if (a.earlier) a = { ...a, earlier: { ...a.earlier, of: a.occurrence_id } };
  const n = next(a, a.answered ? a.answered.answer : undefined); const mins = minutes(a); const t = turn(a, model.names); const done = a.answered; const other = done ? null : withOther(model, a);
  const due = late ? '' : Number.isFinite(parseDue(a.due_at)) ? `By ${by(a.due_at, now)}.` : WE.date;
  const body = html`<div class="bubble">${late}<p><b id="${id}-q">${a.question}</b></p>${!a.answered && stateOf(a) ? html`<p><b>${stateOf(a)}</b></p>` : ''}${about(a) ? html`<p>${about(a)}</p>` : ''}${a.why && !other ? html`<p>${a.why}</p>` : ''}${a.recommendation && !other ? html`<p>${a.kind === 'task' ? 'Suggested' : 'Recommended'}: <b>${a.recommendation}</b></p>` : ''}
${other ? html`<p>Not your turn yet. ${who(model, other)} has it. Next: ${stop(n.step ?? 'not written down')} ${nextBy(n, now)}</p>${own(a.earlier) ? html`<p>Saved answer: <b>${a.earlier.answer}</b>, ${constant(dayTag(a.earlier.at))}.</p>` : ''}` : html`<p>${stop(youDo(a) ?? WE.youDo)}${mins === null ? '' : ` ${mins === 1 ? '1 minute' : `${mins} minutes`}.`} ${due}</p>`}${t === 'founder' || done || other ? '' : html`<p>${WE.turn}</p>`}${href(a.link) ? html`<p><a href="${href(a.link)}">Read more</a></p>` : ''}
${other ? '' : html`<p>After you answer: ${stop(n.step ?? WE.step)} ${nextBy(n, now)}</p>`}</div>
${a.occurrence_id ? '' : html`<p class="sys">This card does not say which date it is about: an error in the card.</p>`}<p class="sys quiet">${a.n === undefined || a.n === null || a.n === '' ? 'Card number not recorded' : `Card ${a.n}`}</p>${detailsOf(a.id, ...(a.earlier && !own(a.earlier) && typeof a.earlier.answer === 'string' && a.earlier.answer.trim() ? [`An earlier answer${/@(\d{4}-\d\d-\d\d)$/.test(a.earlier.occurrence_id || '') ? `, for ${shortDay(a.earlier.occurrence_id.slice(-10), model.now)}` : ''}: ${a.earlier.answer}.`] : []), ...(other ? [a.why, a.recommendation].filter((x) => typeof x === 'string' && x.trim()) : []), ...(a.earlier ? [html`Saved: <b>${a.earlier.answer}</b>, ${constant(dayTag(a.earlier.at))}. Still open: ${a.because === 'unlisted' ? constant(none(model, 'unlisted', 'span')) : a.because}.`] : []))}`;
  // An answer that holds signs a reader can't see is not offered: what is sent is the record's own words, or nothing.
  const given = Array.isArray(a.options) ? a.options.filter((o) => typeof o === 'string' && o) : []; const all = [...new Set([...given.filter(whole), 'Discuss'])]; const unseen = given.some((o) => !whole(o));
  const act = html`<div class="act ask${done ? ' done' : ''}" data-id="${a.id}" data-n="${a.n}" data-occurrence="${occurrenceOf(a)}" data-occ="${a.occurrence_id || (Number.isFinite(parseDue(a.due_at)) ? `${a.id}@${a.due_at}` : '')}"${closesOf(a, answeredOn)}${done ? html` data-saved="${exact(done.answer)}" data-at="${done.tapped_at ?? done.at ?? ''}"` : own(a.earlier) ? html` data-known="${exact(a.earlier.answer)}" data-at="${a.earlier.tapped_at ?? a.earlier.at ?? ''}"` : ''}><div><p class="st" role="status">${done ? html`Saved: <b>${done.answer}</b>${done.note ? ` (${done.note})` : ''}, ${constant(dayTag(done.at))}. We do not know yet if Claude has seen it.` : a.earlier && !other ? html`${own(a.earlier) ? html`Saved: <b>${a.earlier.answer}</b>. ` : ''}This still needs your answer.` : ''}</p><p class="st tap" role="status"></p>${other ? '' : html`<p class="unready stale">You can't answer here now: this page is not complete. Reload it, or tell Claude.</p>${unseen ? html`<p class="quiet">An answer on this card can't be shown. Tell Claude.</p>` : ''}<div class="opts"${done ? constant(' hidden') : ''}>${all.map((o) => answerButton(o, !done && a.kind === 'decision' && o !== 'Discuss' && typeof a.primary === 'string' && a.primary === o))}</div><button type="button" class="btn change"${done ? '' : constant(' hidden')} disabled>Change my answer</button><div class="askonce" role="group" aria-labelledby="${id}-a" hidden><p class="askq" id="${id}-a"></p><button type="button" class="btn pri keep" disabled></button><button type="button" class="btn replace" disabled></button></div>`}<details><summary>Add a note</summary><textarea class="field" aria-label="Note for question ${a.n}" autocomplete="off"></textarea><button type="button" class="sendnote btn" disabled>Send note</button><p class="notest small" role="status"></p></details><p class="foot quiet">We can't prove who answers here.</p></div></div>`;
  return view(id, 'Waiting for you', '', body, act, `${id}-q`);
}

const SOURCE = { github: 'GitHub', commitments: 'The list of promised work', cards: 'The list of what waits for you', roadmap: 'The roadmap' };
/** What could not be checked, in plain words, each source once. */
const gapsOf = (doubt) => [...new Set(doubt.map((d) => { const k = d.split(/[: ]/)[0].toLowerCase(); return k === 'answers' ? (/not complete/.test(d) ? 'The answers: not read completely at the last try.' : 'The answers: we could not read all of them, or they are too old.') : `${SOURCE[k] ?? 'A source'}: we could not read all of it, or it is too old.`; }))];
/** What the founder has already answered, newest first, from the asks file's own `answered` list; null when it has none. Never counted as waiting. */
const obj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const filled = (s) => typeof s === 'string' && !!s.trim();
function answeredOf(model) {
  if (!obj(model.asks) || !Array.isArray(model.asks.answered)) return null;
  const t = (x) => { const v = parseDue(x.answered_at); return Number.isFinite(v) ? v : -Infinity; };
  return model.asks.answered.filter((x) => obj(x) && filled(x.answer)).sort((a, b) => (t(b) - t(a)) || 0);
}
/** The answered list, folded away: "Answered (N)". Its question, the answer, the day in the page's own style, and what came of it. */
function answeredPart(model, past) {
  if (!past) return '';
  const day = (s) => (Number.isFinite(parseDue(s)) ? constant(dayTag(s, model.now)) : 'date not recorded');
  const one = (x) => html`<li class="it"><p><b>${filled(x.question) ? x.question : 'Question not recorded'}</b></p><p>You answered: <b>${x.answer}</b>, ${day(x.answered_at)}.</p>${filled(x.outcome) ? html`<p class="quiet">${x.outcome}</p>` : ''}</li>`;
  return html`<details class="answered" id="answered-past"><summary>Answered (<span class="answered-n">${past.length}</span>)</summary><ul class="list" id="answered-past-list">${past.map(one)}</ul></details>`;
}
function waiting(model) {
  const past = answeredOf(model); const v = waitingView(model); const all = [...v.open, ...v.other, ...v.done]; const at = addresses(all); const now = model.now; const doubt = waitingDoubts(model);
  const item = (a) => html`<li><a class="row" href="#${at.get(a)}" data-occ="${a.occurrence_id ?? ''}"><span class="row-main"><b class="q">${a.question}</b><span class="row-preview whole">${!a.answered && stateOf(a) ? html`<b>${stateOf(a)}</b> ` : ''}${a.answered ? html`Saved: ${a.answered.answer}` : withOther(model, a) ? html`Not your turn yet.${isLate(a, now) || isMarked(a, now) ? html` <b>${lateLine(a, now)}</b>` : Number.isFinite(parseDue(a.due_at)) ? ` By ${by(a.due_at, now)}` : ''}` : isLate(a, now) || isMarked(a, now) ? html`<b>${lateLine(a, now)}</b>` : Number.isFinite(parseDue(a.due_at)) ? `By ${by(a.due_at, now)}` : WE.date}</span></span><span class="btn small" aria-hidden="true">${a.answered || a.plain || withOther(model, a) ? 'Open' : 'Answer'}</span></a></li>`;
  const empty = v.open.length ? '' : doubt.length ? html`<h3>${QUIET.waiting.else}</h3><p>Do not count on this page until we have checked.</p>` : html`<h3>${constant(none(model, 'waiting', 'span', 'big'))}</h3><p class="calm quiet" hidden>Checked at ${clock(waitingSource(model))}.</p>`;
  const body = html`${doubt.length && v.open.length ? html`<p class="stale">This list may be missing something. We could not check everything.</p>` : ''}${empty}${v.open.length ? html`<ul class="list">${v.open.map(item)}</ul>` : ''}${[...new Set(v.other.map((a) => withOther(model, a)))].map((t) => html`<h3>With ${who(model, t)}</h3><ul class="list">${v.other.filter((a) => withOther(model, a) === t).map(item)}</ul>`)}<div id="answered-now"${v.done.length ? '' : constant(' hidden')}><h3>Saved answers</h3><p class="quiet">${WE.name} We do not know yet if Claude has seen them.</p><ul class="list" id="answered-list">${v.done.map(item)}</ul></div>${answeredPart(model, past)}${doubt.length ? html`<h3>What we could not check</h3><ul>${gapsOf(doubt).map((g) => html`<li>${g}</li>`)}</ul>` : ''}<p id="sendstate" class="small" role="status" hidden></p><noscript><p class="stale">Answers cannot be saved without JavaScript.</p></noscript>`;
  return { view: view('waiting', 'Waiting for you', '', body), cards: all.map((a) => cardView(model, a, at.get(a), !!past)), find: [...all.map((a) => ({ to: at.get(a), title: a.question, where: a.answered ? 'Saved answers' : withOther(model, a) ? `With ${who(model, withOther(model, a))}` : 'Waiting for you' })), ...(past || []).map((x) => ({ to: 'waiting', title: filled(x.question) ? x.question : 'Question not recorded', where: 'Answered' }))] };
}

function problems(model) {
  const v = problemView(model); const gaps = [...gapsOf(v.doubt), ...v.unknown];
  // What is not known of several is said once, over all of them.
  const bare = (r) => !r.health && !!r.owner && !r.step && r.act === null && !r.uncarded && !r.notYet; const many = v.rows.filter((r) => bare(r) && !r.request).length; const first = v.rows.filter(bare);
  const doubt = many === 0 ? '' : html`<p class="doubt">The next step${many > 1 ? ` of these ${many}` : ''} is not written down, and we don't know yet if you have something to do.</p>`;
  const holds = (r) => (r.owner === 'You' ? 'It waits for you.' : `${r.owner} has it.`);
  const has = (r) => (bare(r) ? `${holds(r)}` : r.owner && r.step ? `${holds(r)} Next: ${stop(r.step)} ${nextBy(r, model.now)}` : r.owner ? `${holds(r)} Next step not written down.` : 'Nobody is named. Next step not written down.');
  const you = (r) => (r.asks && r.act === null ? "We don't know yet if you have something to do." : r.notYet ? 'Not your turn yet.' : r.act === 'none' ? (v.unsure ? 'For this one, you have nothing to do.' : 'You: nothing to do.') : r.act ? html`You: <a href="#waiting">there is a card for you</a>.` : "You: we don't know yet.");
  const machine = (r) => html`<li class="it"><h3>${r.title}</h3><p class="late-word">${r.what}</p>${r.details.length ? html`<details><summary>Details</summary>${r.details.map((d) => html`<p class="quiet">${d}</p>`)}</details>` : ''}</li>`; const top = v.rows.filter((r) => r.health); const rest = v.rows.filter((r) => !r.health && !bare(r));
  const one = (r) => html`<li class="it" data-occ="${r.occ ?? ''}"><h3>${r.link ? html`<a href="${r.link}">${r.title}</a>` : r.area ? html`<a href="records.html#area-${r.area}">${r.title}</a>` : r.title}</h3><p class="${r.late ? 'late-word' : ''}">${r.uncarded ? constant(none(model, 'uncarded', 'span')) : r.what}</p>${has(r) ? html`<p>${has(r)}</p>` : ''}${bare(r) || (r.uncarded && r.act === 'none') ? '' : html`<p>${you(r)}</p>`}${r.details.length ? html`<details><summary>Details</summary>${r.details.map((d) => html`<p class="quiet">${withNames(model, d)}</p>`)}</details>` : ''}</li>`;
  const empty = v.rows.length ? '' : v.unsure ? html`<h3>${QUIET.trouble.else}</h3><p>Do not count on this page until we have checked.</p>` : html`<h3>${constant(none(model, problemQuiet(model), 'span', 'big'))}</h3>${doneProven(model) ? html`<p class="calm" hidden>Everything we marked done has a record.</p>` : ''}<p class="calm quiet" hidden>Checked at ${clock(problemSource(model))}.</p>`;
  return { view: view('problems', 'Problems', '', html`${v.unsure && v.rows.length ? html`<p class="stale">This list may be missing something. We could not check everything.</p>` : ''}${empty}${top.length ? html`<ul class="list">${top.map(machine)}</ul>` : ''}${first.length ? html`<ul class="list">${first.map(one)}</ul>${doubt}` : ''}${rest.length ? html`${first.length ? html`<h3>Also</h3>` : ''}<ul class="list">${rest.map(one)}</ul>` : ''}${gaps.length ? html`<h3>What we could not check</h3><ul>${gaps.map((g) => html`<li>${g}</li>`)}</ul>` : ''}`), find: v.rows.map((r) => ({ to: 'problems', title: r.title, where: 'Problems' })) };
}

function roadmap(model) {
  const cols = ['now', 'next', 'later']; const all = roadItems(model).sort((a, b) => cols.indexOf(a.h) - cols.indexOf(b.h)); const doubt = doubts(model, QUIET.planned.needs).length > 0;
  const name = (x) => x.plain_title || x.title || x.id || 'Title not recorded';
  const group = (x) => (roadClosed(x) ? 'Finished' : !HORIZONS.includes(x.h) ? 'Horizon not recognised' : x.status === 'in_progress' ? 'Being done now' : x.h === 'now' ? (x.status === 'approved' ? 'Agreed, not started' : 'Also for now') : x.h === 'next' ? 'Next, not promised' : x.h === 'later' ? 'Later, not promised' : 'Horizon not recognised');
  // The heading says what is usual there; any other status is said.
  const USUAL = { 'Being done now': 'in_progress', 'Agreed, not started': 'approved', 'Next, not promised': 'proposed', 'Later, not promised': 'proposed', Finished: 'done' };
  const day = (x) => (Number.isFinite(parseDue(x.forecast)) ? constant(dayTag(x.forecast, model.now).replace('>Today<', '>today<').replace('>Tomorrow<', '>tomorrow<')) : 'no date given');
  // What was missed is the promise: the baseline, as Connect passes it, a plain date. The forecast never stands in for it.
  const due = (x) => (typeof x.baseline === 'string' && Number.isFinite(parseDue(x.baseline)) ? x.baseline : null);
  const state = (x) => (Object.hasOwn(USUAL, group(x)) && USUAL[group(x)] === x.status ? '' : typeof x.status === 'string' && x.status.trim() ? `${plain(ROADMAP_STATUS, x.status)}. ` : "We don't know its state. ");
  const one = (x) => html`<li class="it"><b>${name(x)}</b><p>${x.status === 'missed' ? html`Missed. ${due(x) ? html`It was due ${day({ forecast: due(x) })}. ` : ''}${next(x).step ? stop(next(x).step) : who(model, x.owner)}` : html`${state(x)}${who(model, x.owner)}, ${day(x)}`}</p></li>`;
  const part = (g) => { const xs = all.filter((x) => group(x) === g); return xs.length ? html`<h3>${g}</h3><ul class="list">${xs.map(one)}</ul>` : ''; };
  return { view: view('roadmap', 'Roadmap', '', html`${doubt ? html`<p class="stale">${QUIET.planned.else}. ${all.length ? 'This list may be missing something.' : ''}</p>` : ''}${all.length || doubt ? '' : html`<h3>${constant(none(model, 'planned', 'span', 'big'))}</h3>`}${['Being done now', 'Agreed, not started', 'Also for now', 'Next, not promised', 'Later, not promised', 'Horizon not recognised', 'Finished'].map(part)}`), find: all.map((x) => ({ to: 'roadmap', title: name(x), where: 'Roadmap' })) };
}

const THEMES = [['today', 'Today', 'As it is now'], ['retro', 'Retro', 'Pixels and arcade colours'], ['sea', 'Sea', 'Soft, round and full of colour'], ['bold', 'Bold', 'Bigger words, the strongest contrast']];
const settings = () => view('settings', 'Settings', '', html`<fieldset><legend>Theme</legend>${THEMES.map(([k, n, d]) => html`<label class="theme"><input type="radio" name="theme" value="${k}"><span class="swatch ${k}" aria-hidden="true"><i></i><i></i><i></i><i></i></span><span class="row-main"><b>${n}</b><span class="quiet">${d}</span></span></label>`)}</fieldset><fieldset><legend>Light or dark</legend><div class="seg">${[['light', 'Light'], ['dark', 'Dark'], ['system', 'System']].map(([k, n]) => html`<label><input type="radio" name="mode" value="${k}"><span>${n}</span></label>`)}</div></fieldset><p id="kept" class="quiet" role="status">Kept on this device.</p><noscript><p class="stale">Themes need JavaScript.</p></noscript>`);

/** A date never breaks across lines. Text only: tags, attributes, form fields and what is already a time are left alone. */
const wholeDates = (s) => String(s).split(/(<time[^>]*>[^<]*<\/time>|<textarea[\s\S]*?<\/textarea>|<[^>]*>)/).map((p, i) => (i % 2 ? p : p.replace(/\d{4}-\d\d-\d\d(T[\d:.]+Z)?/g, '<span class="d">$&</span>'))).join('');
function shell(model, title, body, attrs = '') {
  return `<!doctype html>\n<html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta http-equiv="Content-Security-Policy" content="${CSP}"><link rel="icon" href="data:,"><meta name="referrer" content="no-referrer"><meta name="robots" content="noindex, nofollow"><meta name="color-scheme" content="light dark"><title>${esc(title)}</title><script src="chat/lib/theme.js"></script><link rel="stylesheet" href="chat/lib/look.css"><link rel="stylesheet" href="mc.css"><script src="mc.js" defer></script></head>${html`<body data-built="${model.now}" data-limit="${Number(model.max_source_age_minutes) || 0}" data-whole="${waitingDoubts(model).length || doubts(model, QUIET.trouble.needs).length ? 'no' : 'yes'}" data-waiting="${waitingSource(model) ?? ''}" data-problems="${problemSource(model) ?? ''}" data-roadmap="${(isRow(model.roadmap) && model.roadmap.generated_at) ?? ''}" data-records="${problemSource(model) ?? ''}"${constant(attrs)}>`}${wholeDates(body)}</body></html>\n`;
}
const stale = (model) => html`<p class="stale" id="checker-stale" role="alert" hidden><b>Not updated since ${clock(model.now) || 'unknown time'}${Number.isFinite(parseDue(model.now)) ? `, ${shortDay(model.now)}` : ''}.</b> Everything below may be out of date.</p>${model.fresh ? '' : html`<p class="stale" role="alert"><b>Source stale or unreadable.</b> What is below may be out of date.</p>`}`;
export function indexPage(model) {
  const r = rows(model); const w = waiting(model); const p = problems(model); const m = roadmap(model);
  const find = [...w.find, ...p.find, ...m.find];
  return shell(model, 'Mission Control', html`<a class="skip" href="#waiting">Skip to what waits for you</a>${stale(model)}<main class="app"><h1 class="sr-only" id="home-t" tabindex="-1">Mission Control</h1><section class="pane home" id="list" aria-labelledby="home-t"><div class="scroll"><nav aria-label="Mission Control" id="rows"><ul class="list">${listRow('waiting', 'Waiting for you', r.waiting, 'waiting')}${listRow('problems', 'Problems', r.problems, 'problems')}${listRow('roadmap', 'Roadmap', r.roadmap, 'roadmap')}</ul><div class="off"><b>Conversations</b><p>Not switched on yet.</p></div><p class="acct"><a href="records.html">Records</a><a href="#settings">Settings</a></p></nav><div id="found" hidden><p class="quiet" id="found-n" role="status"></p><ul class="list">${find.map((f) => html`<li hidden><a class="row" href="#${f.to}"><span class="row-main"><b class="row-name">${f.title}</b><span class="row-preview">${f.where}</span></span></a></li>`)}</ul></div></div><div class="searchbar"><label for="search" class="sr-only">Search</label><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg><input id="search" type="search" placeholder="Search" autocomplete="off"></div></section><div class="pane conv"><div class="conv-empty"><p>Choose a row to open it.</p></div>${w.view}${w.cards}${p.view}${m.view}${settings()}</div></main>`, constant(' class="fits"'));
}

/** Tables stack into labelled rows on a phone, so no column is cut off or hidden. Roles keep them tables to screen readers. */
const stackable = (s) => s.replace(/<table>([\s\S]*?)<\/table>/g, (_, t) => { const heads = [...t.matchAll(/<th>([^<]*)<\/th>/g)].map((m) => m[1]); const body = t.replace(/<tr>([\s\S]*?)<\/tr>/g, (_r, cells) => { let i = 0; return `<tr role="row">${cells.replace(/<td/g, () => { const h = heads[i++]; return `<td role="cell"${h ? ` data-label="${h}"` : ''}`; })}</tr>`; }); return `<table role="table">${body.replace(/<th>/g, '<th scope="col" role="columnheader">').replace(/<(thead|tbody)>/g, '<$1 role="rowgroup">')}</table>`; });
function comingUp(model) {
  const cal = tidyCommitments(model.commitments); const now = model.now; const notAuto = new Set(cal.exceptions.filter((e) => e.kind === 'not_automated').map((e) => e.responsibility_id)); const all = grouped(model, openItems(cal).sort(byUrgency));
  const tr = (i) => `<tr><td>${dayTag(i.due_at, now)}</td><td>${esc(titleOf(model, i))}${i.repeat ? ` <span class="quiet">${esc(i.repeat)}</span>` : ''}${unprovenMark(i)}</td><td>${esc(who(model, i.acting_owner))}</td><td>${notAuto.has(i.responsibility_id) || i.automation === 'NOT_AUTOMATED' ? 'Not automated' : i.automation === 'AUTOMATED' ? 'Automated' : 'Unknown'}</td></tr>`;
  return `<section id="next"><h2>Coming up</h2>${all.length ? `<table><thead><tr><th>Due</th><th>Commitment</th><th>Owner</th><th>Automation</th></tr></thead><tbody>${all.map(tr).join('')}</tbody></table>` : ''}${all.length && !commitmentsDoubt(model).length ? '' : none(model, 'due')}</section>`;
}
/** Work that is ready: what a person or a limit holds is no problem, and stays in sight here. */
function readyWork(model) {
  const r = idleByOwner(tidyCommitments(model.commitments), model.now, cappedAgents(model)); const human = ([o]) => o.startsWith('human:'); const idle = Object.entries(r.byOwner);
  const line = (label, xs) => (xs.length ? `<p>${label}: ${xs.map(([o, n]) => esc(`${who(model, o)} ${n}`)).join(', ')}</p>` : '');
  const said = line('Agent work that has not started, with no named blocker', idle.filter((x) => !human(x))) + line('Ready, waiting on a person', idle.filter(human)) + line('Ready, owner already at their limit', Object.entries(r.atCap));
  return said ? `<section id="ready"><h2>Work that is ready</h2>${said}</section>` : '';
}
const stamp = (s) => (Number.isFinite(parseDue(s)) ? `<time datetime="${esc(s)}">${esc(s)}</time>` : 'at an unknown time');
const taskList = (model, tasks) => `<ul>${tasks.map((t) => `<li>${taskLink(model, t)} <span class="quiet">${esc(t.kind)}${t.overdue ? ', overdue' : ''}</span></li>`).join('')}</ul>`;
function areas(model) {
  const row = (k) => `<tr><td>${esc(k.name)}</td><td>${esc(fmt(k))}</td><td>${k.target == null ? 'not set' : esc(`${k.better === 'lower' ? 'at most' : 'at least'} ${k.target}`)}</td><td>${k.source === 'github' ? 'GitHub' : k.source === 'bndp' ? 'Commitments register' : esc(k.needs ? `Needs: ${k.needs}` : 'Not stated')}</td><td>${esc(LABEL[k.status] ?? 'Unknown')}</td></tr>`;
  return `<section id="areas"><h2>Business areas</h2>${model.functions.map((f) => `<details id="area-${esc(f.id)}"><summary>${esc(f.name)}: ${f.connected} of ${f.kpis.length} set up${f.attention ? `, ${f.attention} need${f.attention === 1 ? 's' : ''} attention` : ''}</summary><p class="quiet">Owner: ${esc(f.owner ? who(model, f.owner) : 'Unassigned')}</p><table><thead><tr><th>KPI</th><th>Value</th><th>Target</th><th>Source</th><th>Status</th></tr></thead><tbody>${f.kpis.map(row).join('')}</tbody></table></details>`).join('')}</section>`;
}
function team(model) {
  const n = (x) => (x == null ? 'unknown' : esc(x));
  return `<section id="team"><h2>Team</h2><table><thead><tr><th>Agent</th><th>Status</th><th>Working on now</th><th>Accepted, 7 days</th><th>Answers that needed a lookup first, 7 days</th><th>Identity</th><th>Current tasks</th></tr></thead><tbody>${model.agents.map((a) => `<tr><td><b>${esc(who(model, a.id))}</b><br><span class="quiet">${esc(a.role)} · ${esc(VENDOR.get(a.vendor) ?? (a.vendor || 'Vendor not recorded'))} · ${esc(plain(WAKE, a.wake))}</span></td><td><span title="${esc(a.status)}">${esc(plain(AGENT_STATUS, a.status))}</span></td><td>${n(a.wip)}</td><td>${n(a.accepted)}</td><td>${n(a.lazy)}</td><td>${a.attributable ? 'Own identity' : 'Shares a login, not attributable'}</td><td>${a.tasks.length ? taskList(model, a.tasks.slice(0, 6)) + (a.tasks.length > 6 ? `<details><summary>and ${a.tasks.length - 6} more</summary>${taskList(model, a.tasks.slice(6))}</details>` : '') : none(model, 'tasks', 'span')}</td></tr>`).join('')}</tbody></table></section>`;
}
export function recordsPage(model) {
  return shell(model, 'Records | Mission Control', `<a class="skip" href="#main">Skip to content</a><div class="records"><header class="bar conv-head"><a class="round-btn" href="index.html" aria-label="Back to the list"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7"/></svg></a><div class="who"><h1 class="who-name">Records</h1><p class="quiet">${clock(model.observed_at) ? `Data from ${clock(model.observed_at)}, ${shortDay(model.observed_at)}` : 'We do not know when the data is from'}</p></div></header><main class="say" id="main" data-src="records">${stale(model)}${stackable(readyWork(model) + comingUp(model) + areas(model) + team(model))}<details><summary>Exact times</summary><p class="quiet">Data read ${stamp(model.observed_at)}, built ${stamp(model.now)}</p></details></main></div>`);
}
