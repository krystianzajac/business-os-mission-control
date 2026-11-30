// Mission Control v1 static dashboard builder. Writes an overview page and one page per function.
//   node tools/build.mjs --snapshot SNAPSHOT.json --directory DIRECTORY.json --out DIR [--now ISO]
// Read-only except the For you cards, whose answer buttons post to /api/answers (same origin, behind the
// site gate). No external requests. Message bodies never appear.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { buildModel } from './model.mjs';
import { href } from './status.mjs';
import { parseDue, londonDay, dayTag, dueLine, byUrgency } from './dates.mjs';
import { answerClient } from './answers-client.mjs';
import { calmClient } from './calm-client.mjs';
import { sameIssue, openItems, needsYou, calmState, commitmentsDoubt, roadmapDoubt, doubts, decisionsShown, QUIET } from './foryou.mjs';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const link = (url, text) => (href(url) ? `<a href="${esc(href(url))}">${esc(text)}</a>` : esc(text));
const fmt = (k) => {
  if (k.status === 'not_connected') return 'Not set up yet';
  if (k.value == null) return 'Unknown';
  return k.unit === 'hours' ? `${k.value} h` : k.unit === 'days' ? `${k.value} ${k.value === 1 ? 'day' : 'days'}` : k.unit === 'minutes' ? `${k.value} min` : k.unit === 'GBP' ? `£${k.value}` : String(k.value);
};
const LABEL = { ok: 'On target', attention: 'Needs attention', info: 'Tracking', not_connected: 'Not set up yet', unknown: 'Unknown' };
const name = (model, id) => (id ? who(model, id) : 'Unassigned');

const CSS = `:root{color-scheme:dark;--bg:#0b0b0c;--card:#18181b;--text:#fff;--muted:#b9b4ab;--rule:#2a2a2e;--ok:#3ecf8e;--warn:#ff6b00;--off:#6b6b73;--btn:#26262b;--input:#0f0f11;--edge:#77777f}
:root[data-theme="light"]{color-scheme:light;--bg:#fbfaf7;--card:#fff;--text:#1d1d1b;--muted:#5f5b53;--rule:#e2ded6;--ok:#1d7f53;--warn:#b84700;--off:#8a8a92;--btn:#f1efe9;--input:#fff;--edge:#807b74}
@media (prefers-color-scheme: light){:root:not([data-theme="dark"]){color-scheme:light;--bg:#fbfaf7;--card:#fff;--text:#1d1d1b;--muted:#5f5b53;--rule:#e2ded6;--ok:#1d7f53;--warn:#b84700;--off:#8a8a92;--btn:#f1efe9;--input:#fff;--edge:#807b74}}
.themebtn{font:500 .82rem ui-sans-serif,system-ui;padding:6px 12px;border-radius:999px;border:1px solid var(--rule);background:var(--btn);color:var(--text);cursor:pointer}
[hidden]{display:none!important}*{box-sizing:border-box}html{scroll-padding-bottom:90px}body{margin:0;padding-bottom:calc(env(safe-area-inset-bottom) + 90px);background:var(--bg);color:var(--text);font:400 16px/1.5 Inter,ui-sans-serif,system-ui,sans-serif}
a{color:var(--text)}.wrap{max-width:1200px;margin:0 auto;padding:0 max(20px,env(safe-area-inset-right)) 0 max(20px,env(safe-area-inset-left))}
header{padding:12px 0 4px}time{white-space:nowrap}header .wrap{display:flex;gap:4px 12px;flex-wrap:wrap;align-items:baseline;justify-content:space-between}
.brand{font:700 1rem/1 ui-sans-serif,system-ui;letter-spacing:.02em;text-decoration:none}.brand b{color:var(--warn)}
.meta{color:var(--muted);font-size:.85rem}h1{font:700 clamp(1.8rem,4vw,2.6rem)/1.1 ui-sans-serif,system-ui;letter-spacing:-.02em;margin:32px 0 8px}
h2{font:600 1.25rem/1.2 ui-sans-serif,system-ui;margin:40px 0 14px}.grid{display:grid;gap:14px;grid-template-columns:repeat(auto-fill,minmax(260px,1fr))}
.card{background:var(--card);border:1px solid var(--rule);border-radius:8px;padding:16px}.card h3{margin:0 0 10px;font:600 1rem/1.2 ui-sans-serif,system-ui}
.kpi{display:flex;justify-content:space-between;gap:12px;padding:8px 0;border-top:1px solid var(--rule);font-size:.92rem}.kpi:first-of-type{border-top:0}
.v{font-weight:600;white-space:nowrap}.dot{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:8px;vertical-align:middle}
.ok{background:var(--ok)}.attention{background:var(--warn)}.info{background:var(--muted)}.not_connected,.unknown{background:var(--off)}
.small{color:var(--muted);font-size:.82rem}.calm.big{font:600 1.3rem/1.3 ui-sans-serif,system-ui}.calm.big:before,.calm.mid:before{content:"";display:inline-block;width:10px;height:10px;border-radius:50%;background:var(--ok);margin-right:12px}
table{width:100%;border-collapse:collapse;font-size:.92rem}th,td{text-align:left;padding:10px 8px;border-top:1px solid var(--rule);vertical-align:top}th{color:var(--muted);font-weight:500}
.tag{display:inline-block;flex:none;align-self:flex-start;line-height:1.4;font-size:.75rem;border:1px solid var(--rule);border-radius:999px;padding:2px 8px;color:var(--muted);white-space:nowrap}.warnt{color:var(--warn)}
footer{color:var(--muted);font-size:.8rem;padding:40px 0;border-top:1px solid var(--rule);margin-top:48px}
.ask{display:flex;gap:14px;background:var(--card);border:1px solid var(--rule);border-radius:10px;padding:16px;margin:0 0 12px}
.askn{flex:0 0 32px;height:32px;border-radius:50%;background:var(--btn);color:var(--text);font-weight:700;display:grid;place-items:center}
.ask.done{border-style:dashed}.q{font:600 1.05rem/1.35 ui-sans-serif,system-ui;margin:2px 0 6px}
.rec{margin:8px 0;font-size:.92rem}.opts{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0 4px}
.sendnote,.opts button{font:600 .95rem ui-sans-serif,system-ui;padding:9px 16px;border-radius:999px;border:1px solid var(--edge);background:var(--btn);color:var(--text);cursor:pointer;min-height:44px}
.opts button.pri{background:var(--ok);color:var(--bg);border-color:var(--ok)}.sendnote:disabled,.opts button:disabled{opacity:.5;cursor:default}
details summary{cursor:pointer;color:var(--muted);font-size:.85rem}textarea{width:100%;min-height:70px;margin-top:6px;background:var(--input);color:var(--text);border:1px solid var(--rule);border-radius:8px;padding:8px;font:inherit}
.st{font-size:.88rem;margin:6px 0 0}.nav4u{color:var(--warn);font-weight:600;text-decoration:none}
.problem{border:1px solid var(--warn);border-radius:8px;padding:10px;color:var(--warn)}.problem button{font:600 .88rem ui-sans-serif,system-ui;min-height:44px;padding:8px 16px;border-radius:999px;border:1px solid var(--warn);background:var(--btn);color:var(--text);cursor:pointer}.rep{color:var(--muted);font-size:.82rem}.opts button[data-answer="Done"]{display:inline-grid;place-items:center;touch-action:manipulation}.opts button[data-answer="Done"] span{grid-area:1/1}.opts button span+span,.opts button.armed span:first-child{visibility:hidden}.opts button.armed span+span{visibility:visible}.due{margin:0;font-weight:600;font-size:.88rem}.skip{position:absolute;left:8px;top:-80px;background:var(--card);color:var(--text);padding:12px;z-index:9}.skip:focus{top:8px}.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}.unset{color:var(--muted);font-weight:400}:focus-visible{outline:3px solid var(--warn);outline-offset:2px}.opts button.pri:focus-visible{outline-color:var(--text)}nav{position:sticky;top:0;z-index:5;background:var(--bg);border-bottom:1px solid var(--rule)}.calm.mid{font:600 1rem/1.3 ui-sans-serif,system-ui}nav .wrap{max-width:760px;margin:0 auto;display:flex;padding:0 8px}nav a{flex:1;display:flex;align-items:center;justify-content:center;min-height:44px;text-decoration:none;font-size:.9rem;text-align:center}section[id]{scroll-margin-top:56px}section{max-width:760px}#more{max-width:none}.l{display:flex;justify-content:space-between;gap:12px;background:var(--card);border:1px solid var(--rule);padding:12px 14px;margin-top:-1px}.l>span:first-child{min-width:0}.l>.small,.l>.warnt{white-space:nowrap}details{margin:8px 0}h3{margin:14px 0 8px}main section>details>summary{min-height:44px;padding:11px 14px;background:var(--card);border:1px solid var(--rule);border-radius:8px;color:var(--text);font-size:1rem}.one{margin:0 0 8px}main section>details.one>summary{display:flex;justify-content:space-between;align-items:baseline;gap:12px}.oneq{min-width:0}.one>summary .small{white-space:nowrap}.one[open]>summary{margin-bottom:8px}.opts{display:grid;grid-template-columns:1fr 1fr}.opts button{min-width:0}.opts button:first-child{grid-column:1/-1}.opts button[data-answer="Discuss"]{background:none;border-color:transparent;color:var(--muted)}.d{white-space:nowrap}body{overflow-wrap:break-word}td{overflow-wrap:anywhere}.card,.kpi>span:first-child{min-width:0}.opts button{max-width:100%}
header a,main a,button,.themebtn,.problem button,summary{min-height:44px}header a,main a{display:inline-flex;align-items:center}summary{padding:11px 0}.problem button{vertical-align:middle}@media(max-width:760px){main section>details.one>summary,.oneq,.one>summary .small{display:block}.one>summary .small{white-space:normal}body{overflow-wrap:anywhere}table,tbody,tr,td{display:block;width:100%}thead{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
tr{border-top:1px solid var(--rule);padding:10px 0}td{border:0;padding:2px 0}td[data-label]:before{content:attr(data-label) ": ";color:var(--muted);font-weight:400}}`;

/** Record codes in plain words. A missing code is Unknown; an unrecognised one is shown as recorded (underscores as spaces), never guessed. */
const ROADMAP_STATUS = new Map([['proposed', 'Proposed'], ['approved', 'Approved'], ['in_progress', 'In progress'], ['done', 'Done'], ['dropped', 'Dropped'], ['missed', 'Missed']]);
const AGENT_STATUS = new Map([['ACTIVE', 'Active'], ['DEGRADED', 'Limited'], ['UNKNOWN', 'Unknown'], ['SUSPENDED', 'Suspended'], ['RETIRED', 'Retired']]);
const VENDOR = new Map([['openai', 'OpenAI'], ['anthropic', 'Anthropic']]);
const WAKE = new Map([['EVENT', 'Woken by events'], ['SESSION', 'Works when a session is open'], ['HUMAN_ASSISTED', "Works with a person's help"], ['SCHEDULED', 'Set to run on a schedule']]);
const EXCEPTION = new Map(Object.entries({
  // Connect schedule.mjs
  missed: 'Missed', stalled: 'Stalled', duplicate: 'Duplicate record', completed_without_evidence: 'Marked done without evidence',
  unnamed_blocker: 'Blocked with no valid blocker named', unknown_outcome: 'Outcome unknown', silent_change: 'Changed with no reason recorded',
  overdue_running: 'Still running past its due date', no_owner: 'No available owner', owner_without_deputy: 'No deputy named',
  not_automated: 'Not automated', checker_stale: 'Checker has not run on time', unreadable_record: 'Record could not be read', orphan_record: 'Record belongs to no known responsibility', invalid_responsibility: 'Responsibility is not valid, so it is not scheduled', source_unreadable: 'Source could not be read',
  // Connect roadmap.mjs
  now_without_decision: 'Committed with no decision reference', now_without_capacity: 'Committed with no confirmed capacity',
  review_overdue: 'Review overdue', forecast_slipped: 'Forecast is after the baseline', missed_not_recorded: 'Baseline date passed, not recorded as done or missed',
  baseline_changed_without_decision: 'Baseline changed with no decision reference', dangling_dependency: 'Depends on an unknown item',
  done_without_actual: 'Done with no actual date', no_work_refs_for_in_progress: 'In progress with no link to the work' }));
const plain = (map, code) => (typeof code === 'string' && code.trim() ? map.get(code) ?? code.replace(/_/g, ' ') : 'Unknown');
/** An exception in plain words; its recorded code stays available as the tooltip. */
const exception = (e) => `<span class="warnt" title="${esc(e.kind)}">${esc(plain(EXCEPTION, e.kind))}</span>`;

/** Tables stack into labelled rows on a phone, so no column is cut off or hidden. Roles keep them tables to screen readers. */
const stackable = (html) => html.replace(/<table>([\s\S]*?)<\/table>/g, (_, t) => {
  const heads = [...t.matchAll(/<th>([^<]*)<\/th>/g)].map((m) => m[1]);
  const rows = t.replace(/<tr>([\s\S]*?)<\/tr>/g, (_r, cells) => { let i = 0; return `<tr role="row">${cells.replace(/<td/g, () => { const h = heads[i++]; return `<td role="cell"${h ? ` data-label="${h}"` : ''}`; })}</tr>`; });
  return `<table role="table">${rows.replace(/<th>/g, '<th scope="col" role="columnheader">').replace(/<(thead|tbody)>/g, '<$1 role="rowgroup">')}</table>`;
});

/** A date never breaks across lines. Text only: attributes, scripts and form fields are left alone. */
const wholeDates = (html) => html.split(/(<script[\s\S]*?<\/script>|<textarea[\s\S]*?<\/textarea>|<[^>]*>)/).map((p, i) => i % 2 ? p : p.replace(/\d{4}-\d\d-\d\d(T[\d:]+Z)?/g, '<span class="d">$&</span>')).join('');

/** "22:49, 29 Nov" in London, with the exact time in the markup. */
function when(iso) {
  const t = Date.parse(iso); if (!iso || !Number.isFinite(t)) return 'unknown time';
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', day: 'numeric', month: 'short' }).formatToParts(t).map((x) => [x.type, x.value]));
  return `<time datetime="${esc(iso)}">${p.hour}:${p.minute}, ${p.day} ${p.month}</time>`;
}

function page(model, title, body, depth) {
  const up = depth ? '../../' : '';
  return `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow"><title>${esc(title)} | Mission Control</title><script>try{var t=localStorage.getItem('mc-theme');if(t==='light'||t==='dark')document.documentElement.dataset.theme=t;}catch(e){}</script><style>${CSS}</style></head><body><a class="skip" href="#main">Skip to content</a>
<div class="wrap banners"><p id="checker-stale" class="warnt" role="alert" hidden><strong>Not updated since ${when(model.now).replace(/<[^>]*>/g, '')}.</strong> Everything below may be out of date.</p>
<script>(function(){var b=Date.parse(${JSON.stringify(model.now)});if(isFinite(b)&&Date.now()-b>${2 * 3600 * 1000}){var e=document.getElementById('checker-stale');if(e)e.hidden=false;}})();</script>${model.fresh ? '' : '<p class="warnt" role="alert"><strong>Source stale or unreadable.</strong> Values below are not current.</p>'}</div>
<header><div class="wrap"><a class="brand" href="${up}index.html">Mission Control</a><span class="meta">Data from ${when(model.observed_at)}</span></div></header>
<nav aria-label="Sections"><div class="wrap">${[['for-you', `For you (${needsYou(model).filter((a) => !a.answered).length})`], ['problems', `Problems (${problemCount(problemList(model))})`], ['next', 'Next'], ['more', 'More']].map(([id, t]) => `<a href="${up}index.html#${id}">${t}</a>`).join('')}</div></nav>
<main class="wrap" id="main">${wholeDates(stackable(body))}</main>
<footer class="wrap"><button type="button" class="themebtn" id="themebtn" aria-label="Colour theme">Theme: System</button> Data read ${wholeDates(esc(model.observed_at || 'unknown'))} · built ${wholeDates(esc(model.now))}. Every value comes from a named source or says "Not set up yet". ${model.totals.connected} of ${model.totals.kpis} connected.</footer>
<script>(function(){var b=document.getElementById('themebtn'),o=['system','light','dark'],L={system:'System',light:'Light',dark:'Dark'};
function cur(){return document.documentElement.dataset.theme||'system'}function show(){b.textContent='Theme: '+L[cur()];b.setAttribute('aria-label','Colour theme: '+L[cur()]+'. Click to change.')}
b.addEventListener('click',function(){var n=o[(o.indexOf(cur())+1)%3];if(n==='system')delete document.documentElement.dataset.theme;else document.documentElement.dataset.theme=n;try{localStorage.setItem('mc-theme',n)}catch(e){}show();});show();})();</script></body></html>`;
}

const value = (k) => `<span class="${k.status === 'not_connected' ? 'unset' : 'v'}">${esc(fmt(k))}</span>`;
/** The status in words beside the value: shown when it needs attention, for screen readers otherwise. */
const statusWord = (k) => (k.status === 'attention' ? `<span class="warnt small">${LABEL.attention}</span>` : k.status === 'not_connected' ? '' : `<span class="sr">${esc(LABEL[k.status] ?? 'Unknown')}</span>`);
function kpiRows(f) {
  return f.kpis.map((k) => `<div class="kpi"><span><span class="dot ${k.status}" aria-hidden="true"></span>${esc(k.name)} ${statusWord(k)}</span>${value(k)}</div>`).join('');
}

/** The directory's name for a principal; with none, the id as recorded without its type prefix. */
const who = (model, id) => (model.names && model.names.get(id)) ?? (id ? String(id).replace(/^(human|agent):/, '') : 'Not recorded');
/** Free text from the records: a known principal id becomes its name only when it stands alone between spaces or ordinary punctuation. */
const withNames = (model, text) => String(text || '').replace(/(?<![^\s(["',])(?:human|agent):[a-z0-9-]+(?=[.,;:!?)\]"']*(?:\s|$))/g, (id) => (model.names && model.names.get(id)) ?? id);
/** Grace after the ready time before not-started work counts as idle (covers a scheduled wake). */
export const IDLE_GRACE_MS = 3600e3;
/** Started or settled: not idle. Any state that is neither these nor scheduled or due cannot be read, so idle is unknown. */
const OTHER_STATES = ['running', 'blocked', 'awaiting_authority', 'completed', 'missed', 'cancelled', 'unknown', 'superseded'];
const hasReady = (cal) => Array.isArray(cal && cal.ready_open);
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
function idleSourceOk(model) {
  const c = model.commitments; const age = Date.parse(model.now) - Date.parse(c && c.from);
  const maxMs = (model.max_source_age_minutes ?? 30) * 60e3;
  return hasReady(c) && Array.isArray(c.items) && Array.isArray(c.exceptions) && model.fresh !== false && !(model.sources && model.sources.snapshot.length) && c.items.every(isRow) && c.exceptions.every(isRow) && !unreadable(c) && Number.isFinite(age) && age >= 0 && age <= maxMs;
}
function isRow(x) { return x !== null && typeof x === 'object' && !Array.isArray(x); }
const cappedAgents = (model) => new Set((model.agents || []).filter((a) => Number.isInteger(a.wip_cap) && a.wip >= a.wip_cap).map((a) => a.id));

const FREQ = [[/^FREQ=DAILY$/, 'daily'], [/^FREQ=WEEKLY(;BYDAY=[A-Z]{2})?$/, 'weekly'], [/^FREQ=MONTHLY(;BYMONTHDAY=-?\d+|;BYDAY=-?\d[A-Z]{2})?$/, 'monthly']];
/** One row per repeating responsibility, at its next date. Only ordinary future occurrences fold together: anything late, flagged or in another state keeps its own row. Frequency comes from the recorded rule, else just "repeats". */
function grouped(model, items) {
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
const rowsOf = (x) => (Array.isArray(x) ? x.filter(isRow) : []);
const tidyCommitments = (c) => ({ ...(typeof c === 'object' && !Array.isArray(c) ? c : {}), items: rowsOf(c && c.items), exceptions: rowsOf(c && c.exceptions) });
const unreadable = (c) => (c.exceptions || []).some((e) => e.kind === 'source_unreadable');
const unproven = (i) => (i.state === 'completed' ? ` <span class="warnt small">${esc(EXCEPTION.get('completed_without_evidence'))}</span>` : '');

const titleOf = (model, x) => (model.titles && model.titles.get(x.responsibility_id)) || x.plain_title || x.title;
const row = (left, right, cls = 'small') => `<div class="l"><span>${left}</span><span class="${cls}">${right}</span></div>`;
const nth = (n, one, many) => `${n} ${n === 1 ? one : many}`;

const STUCK = new Map([['blocked', 'Blocked'], ['awaiting_authority', 'Waiting for approval'], ['missed', 'Missed'], ['unknown', 'Outcome unknown']]);
const HORIZONS = ['now', 'next', 'later'];
/** Every roadmap item, under whatever horizon it was recorded; an unknown one is shown, and is doubt. */
const roadItems = (model) => { const v = model.roadmap && model.roadmap.views; return isRow(v) ? Object.values(v).filter(isRow).flatMap((h) => Object.keys(h).flatMap((c) => rowsOf(h[c]).map((x) => ({ ...x, h: c })))) : []; };
const roadClosed = (x) => ['done', 'dropped'].includes(x.status);
/** Every problem there is, of every kind: commitments, overdue requests, the roadmap, and numbers that need attention. */
function problemList(model) {
  const cal = tidyCommitments(model.commitments); const now = Date.parse(model.now); const rows = []; const warn = (s) => `<span class="warnt">${s}</span>`;
  const flagged = new Set();
  for (const e of cal.exceptions.filter((x) => x.level === 'action')) {
    if (e.occurrence_id) flagged.add(e.occurrence_id);
    const own = e.occurrence_id && [...cal.items, ...rowsOf(cal.ready_open)].find((i) => i.occurrence_id === e.occurrence_id);
    rows.push({ occ: e.occurrence_id, title: esc(titleOf(model, { ...own, responsibility_id: e.responsibility_id }) || 'Title not recorded'), what: [exception(e)], owner: e.acting_owner, details: [e.responsibility_id, e.occurrence_id, e.kind, withNames(model, e.detail)] });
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
  const asked = new Set();
  for (const a of model.agents) for (const t of a.tasks.filter((x) => x.overdue)) { const k = JSON.stringify([t.url, t.title]); if (asked.has(k)) continue; asked.add(k); rows.push({ title: taskLink(model, t), what: [warn('Overdue request')], owner: a.id, details: [] }); }
  // One row per roadmap item, by the item and not its id; an exception is on every item it names, and alone if it names none.
  const all = roadItems(model); const roads = new Map(); const road = (x) => { if (!roads.has(x)) roads.set(x, { title: esc(x.plain_title || x.title || x.id || 'Title not recorded'), what: [], owner: x.owner, details: [x.id] }); return roads.get(x); };
  for (const e of rowsOf(model.roadmap && model.roadmap.exceptions)) if (e.kind !== 'source_unreadable' && e.level !== 'info') {
    const named = e.id ? all.filter((x) => x.id === e.id) : [];
    for (const r of named.length ? named.map(road) : [{ title: esc(e.id || 'Title not recorded'), what: [], details: [e.id] }]) { r.what.push(exception(e)); r.details.push(e.kind, e.detail); if (!named.length) rows.push(r); }
  }
  for (const x of all.filter((y) => !roadClosed(y))) {
    const why = []; if (!['proposed', 'approved', 'in_progress'].includes(x.status)) why.push(warn(esc(plain(ROADMAP_STATUS, x.status))));
    if (parseDue(x.forecast) < now) why.push(`${warn('Past its forecast')}, ${dayTag(x.forecast, model.now)}`);
    if (why.length) road(x).what.push(...why);
  }
  for (const r of roads.values()) rows.push(r);
  const decided = (k) => ['decisions_waiting', 'decision_oldest_hours'].includes(k.id) && decisionsShown(model, (model.functions.flatMap((f) => f.kpis).find((x) => x.id === 'decisions_waiting') || {}).value); // already cards in For you
  const requests = (k) => k.id === 'requests_overdue' && asked.size >= k.value; // each is already a row
  const kpis = model.functions.flatMap((f) => f.kpis.filter((k) => k.status === 'attention' && k.id !== 'bndp_dropped' && !requests(k) && !decided(k)).map((k) => ({ f, k })));
  const roadUnsure = roadmapDoubt(model).length > 0; const unsure = commitmentsDoubt(model).length > 0; const unknown = model.functions.flatMap((f) => f.kpis).filter((k) => k.status === 'unknown').length;
  return { rows, commitmentRows, kpis, unsure: unsure || roadUnsure, commitmentsUnsure: unsure, roadUnsure, unknown, count: rows.length + kpis.length };
}
/** "3", "0" only when everything was read, otherwise "3+" or "?". */
const problemCount = (p) => (p.unsure || p.unknown ? (p.count ? `${p.count}+` : '?') : String(p.count));

function problems(model) {
  const p = problemList(model); const capped = cappedAgents(model);
  const r = idleByOwner(tidyCommitments(model.commitments), model.now, capped); const idle = Object.entries(r.byOwner); const human = ([o]) => o.startsWith('human:');
  const line = (cls, label, xs) => xs.length ? `<p class="${cls}">${label}: ${xs.map(([o, n]) => esc(`${who(model, o)} ${n}`)).join(', ')}</p>` : '';
  const idleHtml = (hasReady(model.commitments) ? '' : '<p class="warnt">Idle unknown: the commitments data lacks a list of ready work</p>') + (r.unknown ? `<p class="warnt">Idle unknown: ${r.unknown} open commitment${r.unknown === 1 ? ' lacks' : 's lack'} a readable ready time or state</p>` : '')
    + line('warnt', 'Agent work that has not started, with no named blocker', idle.filter((x) => !human(x))) + line('small', 'Ready, waiting on a person', idle.filter(human))
    + line('small', 'Ready, owner already at their limit', Object.entries(r.atCap));
  const rows = p.rows.map((x) => `<div class="l" data-occ="${esc(x.occ)}"><span><b>${x.title}</b><br>${x.what.join('. ')}<br><span class="small owner">${esc(who(model, x.owner))}</span>${x.details.some((d) => d) ? `<details><summary>Details</summary>${x.details.filter((d) => d != null && d !== '').map((d) => `<p class="small">${esc(d)}</p>`).join('')}</details>` : ''}</span></div>`).join('');
  const nums = p.kpis.map(({ f, k }) => `<div class="l"><span><a href="f/${esc(f.id)}/index.html">${esc(k.name)}: ${esc(fmt(k))}</a></span><span class="warnt">${LABEL.attention}</span></div>`).join('');
  const more = p.count ? ' There may be more.' : '';
  const state = (p.commitmentsUnsure || !p.commitmentRows ? none(model, 'late', 'p', 'mid') : '') + (p.roadUnsure ? `<p class="warnt">${esc(QUIET.roadmap.else)}</p>` : '') + (p.unsure && more ? `<p class="warnt">${more.trim()}</p>` : '');
  const gaps = p.unknown ? `<p class="warnt">${nth(p.unknown, 'number', 'numbers')} unknown. ${p.unknown === 1 ? 'It' : 'They'} may hide a problem.${p.count && !p.unsure ? ' There may be more.' : ''}</p>` : '';
  return `<section id="problems"><h2>Problems</h2>${rows}${nums}${state}${gaps}${idleHtml}</section>`;
}

function comingUp(model) {
  const cal = tidyCommitments(model.commitments); const now = model.now;
  const notAuto = new Set(cal.exceptions.filter((e) => e.kind === 'not_automated').map((e) => e.responsibility_id));
  const next = grouped(model, openItems(cal).sort(byUrgency));
  const tr = (i) => `<tr><td class="small">${dayTag(i.due_at, now)}</td><td>${esc(titleOf(model, i))}${i.repeat ? ` <span class="rep">${esc(i.repeat)}</span>` : ''}${unproven(i)}</td><td>${esc(who(model, i.acting_owner))}</td><td>${notAuto.has(i.responsibility_id) || i.automation === 'NOT_AUTOMATED' ? '<span class="warnt">Not automated</span>' : i.automation === 'AUTOMATED' ? 'Automated' : '<span class="small">Unknown</span>'}</td></tr>`;
  const daily = (i) => { const r = model.schedule && model.schedule.get(i.responsibility_id); return !!r && r.kind === 'calendar' && r.rrule === 'FREQ=DAILY'; };
  const short = next.filter((i) => String(i.acting_owner || '').startsWith('agent:') && !daily(i) && !(parseDue(i.due_at) < Date.parse(now))).slice(0, 4);
  const all = next.length ? `<details><summary>Show all ${next.length}, with owners and daily jobs</summary><table><thead><tr><th>Due</th><th>Commitment</th><th>Owner</th><th>Automation</th></tr></thead><tbody>${next.map(tr).join('')}</tbody></table></details>` : '';
  const empty = next.length && !commitmentsDoubt(model).length ? '' : none(model, 'due');
  return `<section id="next"><h2>Coming up</h2>${short.map((i) => row(`${esc(titleOf(model, i))}${i.repeat ? ` <span class="rep">${esc(i.repeat)}</span>` : ''}`, dayTag(i.due_at, now))).join('')}${all}${empty}</section>`;
}

function roadmap(model) {
  if (model.roadmap === undefined) return '';
  const cols = ['now', 'next', 'later']; const label = { now: 'Now (committed)', next: 'Next (planned, not promised)', later: 'Later (conditional)' };
  const all = roadItems(model).sort((a, b) => cols.indexOf(a.h) - cols.indexOf(b.h));
  const shown = (x) => !roadClosed(x) && (x.h === 'now' || !HORIZONS.includes(x.h) || ['in_progress', 'missed'].includes(x.status)); const horizon = (x) => label[x.h] || 'Horizon not recognised';
  const one = (x) => row(`${esc(x.plain_title || x.title)}<br><span class="small">${shown(x) ? `${horizon(x)} · ` : ''}${esc(who(model, x.owner))}${x.forecast ? ` · forecast ${dayTag(x.forecast, model.now)}` : ''}</span>`, esc(plain(ROADMAP_STATUS, x.status)), x.status === 'missed' ? 'tag warnt' : 'tag');
  const rest = all.filter((x) => !shown(x)); const done = rest.filter(roadClosed).length;
  const more = rest.length ? `<details><summary>Next and later (${rest.length - done}), done or dropped (${done})</summary>${[...cols, null].map((c) => { const xs = rest.filter((x) => (HORIZONS.includes(x.h) ? x.h : null) === c); return xs.length ? `<h3>${label[c] || 'Horizon not recognised'}</h3>${xs.map(one).join('')}` : ''; }).join('')}</details>` : '';
  const top = all.filter(shown).map(one).join('');
  return `<section id="roadmap"><h2>Roadmap</h2>${top}${top && !roadmapDoubt(model).length ? '' : none(model, 'roadmap')}${more}</section>`;
}

const ANSWER_JS = `(${answerClient})({document:document,fetch:function(u,o){return fetch(u,o)},setTimeout:function(f,n){return setTimeout(f,n)},clearTimeout:function(t){clearTimeout(t)},now:function(){return Date.now()},crypto:crypto,storage:{getItem:function(k){return sessionStorage.getItem(k)},setItem:function(k,v){sessionStorage.setItem(k,v)},removeItem:function(k){sessionStorage.removeItem(k)}},onShow:function(f){addEventListener('pageshow',f)},AbortController:AbortController,navigator:navigator});`;
/** Done keeps both labels in one grid cell, so arming it cannot change its size or move anything. */
const answerButton = (o, primary) => `<button type="button" data-answer="${esc(o)}"${primary ? ' class="pri"' : ''}>${o === 'Done' ? '<span>Done</span><span>Tap again to confirm</span>' : esc(o)}</button>`;

/**
 * The only way the page says nothing, no or none. Shipped hidden: calm-client shows it only while its sources are still
 * current in the reader's browser; until then, or when any of them is not proven, the reader sees that it is not known.
 */
function none(model, key, tag = 'p', cls = 'small') {
  const q = QUIET[key]; if (doubts(model, q.needs).length) return `<${tag} class="${tag === 'p' ? 'warnt' : 'small'}">${esc(q.else)}</${tag}>`;
  return `<${tag} class="calm ${cls}" hidden>${esc(q.say)}</${tag}><${tag} class="calmwait ${tag === 'p' ? 'warnt' : 'small'}">${tag === 'p' ? 'Not confirmed as current. Reload to check.' : esc(q.else)}</${tag}>`;
}
const oldestSource = (model) => [model.observed_at, model.commitments && model.commitments.from, model.asks && model.asks.generated_at, model.roadmap && model.roadmap.generated_at].filter((s) => typeof s === 'string' && Number.isFinite(Date.parse(s))).sort((a, b) => Date.parse(a) - Date.parse(b))[0] || null;
const calmScript = (model) => `<script>(${calmClient})({builtAt:${JSON.stringify(oldestSource(model)).replace(/</g, '\\u003c')},limitMinutes:${Number(model.max_source_age_minutes) || 0},now:function(){return Date.now()},all:function(s){return document.querySelectorAll(s)},on:function(t,f){(t==='visibilitychange'?document:window).addEventListener(t,f)},setInterval:function(f,n){setInterval(f,n)}});</script>`;

/** The occurrence id the answers API accepts: this record's id and a real date. Anything else is not sent. */
const occurrenceOf = (a) => { const o = typeof a.occurrence_id === 'string' ? a.occurrence_id : ''; const day = o.slice(`${a.id}@`.length); return o.startsWith(`${a.id}@`) && day.length === 10 && Number.isFinite(parseDue(day)) ? o : ''; };

/** Always a full card: overdue, due today, or anything that is not plainly fine to leave closed. Unknown counts as not fine. */
function showFull(model, a) {
  if (a.answered) return false;
  if (a.unclear) return true;
  if (a.raised) return false;
  const due = parseDue(a.due_at); const now = Date.parse(model.now);
  return !(due >= now) || londonDay(due) === londonDay(now) || (a.flags || []).length > 0 || STUCK.has(a.state);
}
/** One calm line that opens on tap. A plain disclosure: it needs no script, and the keyboard reaches it. */
const oneLine = (model, a, full) => `<details class="one"><summary><span class="oneq">${esc(a.question)}</span> <span class="small">${a.answered ? 'Recorded' : a.raised ? 'On GitHub' : dueLine(a.due_at, model.now).replace(/<\/?p[^>]*>/g, '')}</span></summary>${full}</details>`;

/** For you: every open question and task for a human, one card each, with one-tap answers. */
function forYou(model) {
  const asks = needsYou(model);
  const card = (a) => {
    if (a.plain) return `<article class="ask"><div style="flex:1;min-width:0">${a.raised ? '' : dueLine(a.due_at, model.now)}<p class="q">${link(a.link, a.question)}</p>${(a.flags || []).map((e) => `<p style="margin:0">${exception(e)} <span class="small">${esc(withNames(model, e.detail))}</span></p>`).join('')}${a.why ? `<p class="small" style="margin:0">${esc(a.why)}</p>` : ''}<p class="small" style="margin:6px 0 0">${a.raised ? (a.see.length ? `Raised on GitHub; see ${esc(a.see.join(', '))}` : 'Answer it on GitHub') : `${none(model, 'card', 'span')} · ${esc(a.id)}`}</p></div></article>`;
    const done = a.answered;
    const opts = [...new Set([...(Array.isArray(a.options) ? a.options : []), 'Discuss'])].map((o) => answerButton(o, a.kind === 'decision' && o !== 'Discuss' && typeof a.primary === 'string' && a.primary === o)).join('');
    return `<article class="ask${done ? ' done' : ''}" data-id="${esc(a.id)}" data-n="${esc(a.n)}" data-occurrence="${esc(occurrenceOf(a))}" data-occ="${esc(a.occurrence_id || (Number.isFinite(parseDue(a.due_at)) ? `${a.id}@${a.due_at}` : ''))}"><div class="askn">${esc(a.n)}</div><div style="flex:1;min-width:0">
${dueLine(a.due_at, model.now, done)}<p class="q">${esc(a.question)}</p><p class="small" style="margin:0">${esc(a.why)}</p>${a.recommendation ? `<p class="rec">${a.kind === 'task' ? 'Suggested' : 'Recommended'}: <b>${esc(a.recommendation)}</b></p>` : ''}${href(a.link) ? `<p class="small" style="margin:0">${link(a.link, 'Read more')}</p>` : ''}
<div class="opts">${opts}</div>${a.earlier ? `<p class="small">Recorded: <b>${esc(a.earlier.answer)}</b>, ${dayTag(a.earlier.at)}. Still open: ${a.because === 'unlisted' ? none(model, 'unlisted', 'span') : esc(a.because)}.</p>` : ''}<details><summary>Add a note</summary><textarea aria-label="Note for question ${esc(a.n)}" autocomplete="off"></textarea><button type="button" class="sendnote" disabled>Send note</button><p class="notest small" role="status"></p></details><p class="st" role="status">${done ? `Recorded: <b>${esc(done.answer)}</b>${done.note ? ` (${esc(done.note)})` : ''}, ${dayTag(done.at)}. Who tapped is not verified.` : ''}</p>
<p class="small" style="margin:6px 0 0">${a.kind === 'decision' ? 'Decision' : 'Task'} ${esc(a.n)} · ${esc(a.id)}${!done && asks.some((x) => x.raised && sameIssue(a.ref, x.link)) ? ' · Also raised on GitHub, below' : ''}</p></div></article>`;
  };
  const open = asks.filter((a) => !a.answered).length; const state = calmState(model);
  return `<section id="for-you"><h1>${open ? `${state.known ? '' : 'At least '}${nth(open, 'thing needs', 'things need')} you` : 'For you'}</h1>${open || !state.known ? '' : none(model, 'needs', 'p', 'big')}${state.known ? `<p class="small">Checked: cards, GitHub as collected, commitments due by ${dayTag(model.commitments.to, model.now)} or ready now.</p>` : `<p class="warnt" role="alert">This list may be incomplete. ${esc(state.why.join('; '))}.</p>`}
<p id="sendstate" class="small" role="status" hidden>Checking whether answers can be recorded.</p><noscript><p class="warnt">Answers cannot be recorded without JavaScript.</p></noscript>
${[...asks].sort(byUrgency).map((a, i) => ((i === 0 && !a.answered) || showFull(model, a) ? card(a) : oneLine(model, a, card(a)))).join('')}</section><script>${ANSWER_JS}</script>`;
}

/** A task's own title; a bare message id becomes who asked, with the id as the tooltip. */
const taskLink = (model, t) => { if (!/^[A-Z]{2,6}-[A-Z0-9-]+$/.test(t.title || '')) return link(t.url, t.title); const said = t.from ? `Request from ${who(model, t.from)}` : 'Request, sender not recorded'; return `<span title="${esc(t.title)}">${link(t.url, said)}</span>`; };
const taskList = (model, tasks) => `<ul style="margin:0;padding-left:18px">${tasks.map((t) => `<li>${taskLink(model, t)} <span class="small">${esc(t.kind)}${t.overdue ? ', overdue' : ''}</span></li>`).join('')}</ul>`;

/** One word for an area, worst first; nothing flagged is not a claim that all is well. */
const areaState = (f) => (f.kpis.some((k) => k.status === 'attention') ? 'attention' : f.kpis.some((k) => k.status === 'unknown') ? 'unknown' : f.kpis.length && f.kpis.every((k) => k.status === 'not_connected') ? 'unset' : 'plain');
function more(model) {
  const n = (s) => model.functions.filter((f) => areaState(f) === s).length;
  const areas = [[n('attention'), `${n('attention') === 1 ? 'needs' : 'need'} attention`], [n('unknown'), 'unknown'], [n('unset'), 'not set up yet'], [n('plain'), n('plain') === 1 ? 'other' : 'others']].filter(([k]) => k).map(([k, w]) => `${k} ${w}`).join(', ') || 'not recorded';
  const functions = model.functions.map((f) => `<div class="card"><h3><a href="f/${esc(f.id)}/index.html">${esc(f.name)}</a></h3>
<p class="small" style="margin:0 0 8px">Owner: ${esc(name(model, f.owner))} · ${f.connected} of ${f.kpis.length} set up${f.attention ? ` · <span class="warnt">${f.attention} need${f.attention === 1 ? 's' : ''} attention</span>` : ''}</p>${kpiRows(f)}</div>`).join('');
  const agents = `<table><thead><tr><th>Agent</th><th>Status</th><th>Working on now</th><th>Accepted, 7 days</th><th>Answers that needed a lookup first, 7 days</th><th>Identity</th><th>Current tasks</th></tr></thead><tbody>${model.agents.map((a) => `<tr><td><strong>${esc(who(model, a.id))}</strong><br><span class="small">${esc(a.role)} · ${esc(VENDOR.get(a.vendor) ?? (a.vendor || 'Vendor not recorded'))} · ${esc(plain(WAKE, a.wake))}</span></td>
<td><span class="tag${a.status === 'ACTIVE' ? '' : ' warnt'}" title="${esc(a.status)}">${esc(plain(AGENT_STATUS, a.status))}</span></td><td>${a.wip == null ? '<span class="small">unknown</span>' : a.wip}</td><td>${a.accepted == null ? '<span class="small">unknown</span>' : a.accepted}</td><td>${a.lazy == null ? '<span class="small">unknown</span>' : a.lazy ? `<span class="warnt">${a.lazy}</span>` : 0}</td><td>${a.attributable ? 'Own identity' : '<span class="warnt">Shares a login, not attributable</span>'}</td>
<td>${a.tasks.length ? taskList(model, a.tasks.slice(0, 6)) + (a.tasks.length > 6 ? `<details><summary>and ${a.tasks.length - 6} more</summary>${taskList(model, a.tasks.slice(6))}</details>` : '') : none(model, 'tasks', 'span')}</td></tr>`).join('')}</tbody></table>`;
  const words = new Map(); for (const a of model.agents) { const w = plain(AGENT_STATUS, a.status).toLowerCase(); words.set(w, (words.get(w) || 0) + 1); }
  const order = ['active', 'limited', 'suspended', 'unknown']; const rank = (w) => (order.includes(w) ? order.indexOf(w) : 9); const shared = model.agents.filter((a) => !a.attributable).length;
  const team = [...[...words].sort((a, b) => rank(a[0]) - rank(b[0])).map(([w, k]) => `${k} ${w}`), ...(shared ? [`${shared} sharing a login`] : [])].join(', ') || 'not recorded';
  return `<section id="more"><h2>More</h2><details><summary>Business areas: ${esc(areas)}</summary><div class="grid">${functions}</div></details><details><summary>Team: ${esc(team)}</summary>${agents}</details></section>`;
}

function overview(model) {
  return page(model, 'For you', `${forYou(model)}${problems(model)}${comingUp(model)}${roadmap(model)}${more(model)}${calmScript(model)}`, 0);
}

function functionPage(model, f) {
  const rows = f.kpis.map((k) => `<tr><td><span class="dot ${k.status}" aria-hidden="true"></span>${esc(k.name)}</td><td class="${k.status === 'not_connected' ? 'unset' : 'v'}">${esc(fmt(k))}</td><td>${k.target == null ? '<span class="small">not set</span>' : esc(`${k.better === 'lower' ? 'at most' : 'at least'} ${k.target}`)}</td><td class="small">${k.source === 'github' ? 'GitHub' : k.source === 'bndp' ? 'Commitments register' : esc(k.needs ? `Needs: ${k.needs}` : 'Not stated')}</td><td><span class="tag${k.status === 'attention' ? ' warnt' : k.status === 'not_connected' ? ' unset' : ''}">${esc(LABEL[k.status] ?? 'Unknown')}</span></td></tr>`).join('');
  const owners = model.agents.filter((a) => a.id === f.owner);
  const tasks = owners.flatMap((a) => a.tasks);
  return page(model, f.name, `<p class="small" style="margin-top:24px"><a href="../../index.html">Home</a> / ${esc(f.name)}</p><h1>${esc(f.name)}</h1>
<p class="small">Owner: ${esc(name(model, f.owner))}</p><h2>KPIs</h2><table><thead><tr><th>KPI</th><th>Value</th><th>Target</th><th>Source</th><th>Status</th></tr></thead><tbody>${rows}</tbody></table>
<h2>Owner's current tasks</h2>${tasks.length ? `<ul>${tasks.map((t) => `<li>${taskLink(model, t)} <span class="small">${esc(t.kind)}${t.overdue ? ', overdue' : ''}</span></li>`).join('')}</ul>` : none(model, 'tasks')}${calmScript(model)}`, 2);
}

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

export function build(model, out) {
  applyBndp(model);
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'index.html'), overview(model));
  for (const f of model.functions) { mkdirSync(join(out, 'f', f.id), { recursive: true }); writeFileSync(join(out, 'f', f.id, 'index.html'), functionPage(model, f)); }
}

function arg(n, d) { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const here = new URL('..', import.meta.url).pathname;
  let snap; try { snap = JSON.parse(readFileSync(arg('snapshot'), 'utf8')); } catch (e) { snap = { observed_at: null, repos: [], read_error: String(e.message) }; }
  let dir = null; try { dir = JSON.parse(readFileSync(arg('directory'), 'utf8')); } catch { dir = null; }
  // The business's own KPI definitions live outside the repository; kpis/functions.example.json shows the form.
  const kpis = arg('kpis', process.env.MC_FUNCTIONS || join(process.env.ABOS_HOME || join(homedir(), '.ai-business-os'), 'config', 'functions.json'));
  let defs; try { defs = JSON.parse(readFileSync(kpis, 'utf8')); } catch (e) { console.error(`build: cannot read the KPI definitions at ${kpis} (${e.code || e.message}). Copy kpis/functions.example.json there, or pass --kpis FILE or MC_FUNCTIONS.`); process.exit(2); }
  const model = buildModel(snap, defs, dir, arg('now', new Date().toISOString().replace(/\.\d+Z$/, 'Z')), Number(arg('max-source-age-minutes', 30)));
  if (arg('roadmap')) { try { model.roadmap = JSON.parse(readFileSync(arg('roadmap'), 'utf8')); } catch { model.roadmap = { views: {}, exceptions: [{ level: 'action', kind: 'source_unreadable', id: 'roadmap' }] }; } }
  if (arg('commitments')) { try { model.commitments = JSON.parse(readFileSync(arg('commitments'), 'utf8')); } catch { model.commitments = { from: model.now, to: model.now, items: [], exceptions: [{ level: 'action', kind: 'source_unreadable', detail: 'commitments file could not be read', responsibility_id: '-', acting_owner: '' }] }; } }
  if (arg('responsibilities')) { try { const r = JSON.parse(readFileSync(arg('responsibilities'), 'utf8')); const list = Array.isArray(r) ? r : r.responsibilities; model.schedule = new Map(list.map((x) => [x.id, x.rule])); model.titles = new Map(list.filter((x) => typeof (x.plain_title || x.title) === 'string').map((x) => [x.id, x.plain_title || x.title])); } catch { model.schedule = null; } }
  if (arg('asks')) { try { model.asks = JSON.parse(readFileSync(arg('asks'), 'utf8')); } catch { model.asks = null; } }
  build(model, arg('out'));
  console.log(JSON.stringify({ fresh: model.fresh, kpis: model.totals, attention: model.attention ? model.attention.length : null, agents: model.agents.length }));
}
