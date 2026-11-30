import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtempSync } from '../tools/temp.mjs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildModel } from '../tools/model.mjs';
import { build } from '../tools/build.mjs';

const NOW = '2026-01-10T12:00:00Z';
const fx = (f) => JSON.parse(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'));
const item = (n, o) => ({ occurrence_id: `R${n}@2026-01-12`, responsibility_id: `R${n}`, title: `Item ${n}.`, state: 'scheduled', due_at: '2026-01-12T17:00:00Z', ready_at: NOW, acting_owner: 'agent:eng', automation: 'AUTOMATED', ...o });
const home = (c, change = () => {}) => {
  const m = buildModel(fx('fixtures/snapshot.json'), fx('kpis/functions.example.json'), fx('fixtures/directory.json'), NOW);
  m.commitments = { from: NOW, to: '2026-01-24T12:00:00Z', items: [], ready_open: [], exceptions: [], ...c }; m.asks = { generated_at: NOW, asks: [] }; change(m);
  const out = mkdtempSync(join(tmpdir(), 'mch9-')); build(m, out); return readFileSync(join(out, 'index.html'), 'utf8');
};
const section = (h, id) => { const i = h.indexOf(`<section id="${id}"`); assert.ok(i >= 0, id); return h.slice(i, h.indexOf('</section>', i)); };
const open = (s) => s.replace(/<details[\s\S]*?<\/details>/g, ''); // what is visible before anything is opened
const exc = (n, o) => ({ level: 'action', kind: 'missed', occurrence_id: `R${n}@2026-01-08`, responsibility_id: `R${n}`, acting_owner: 'agent:eng', detail: `detail ${n}`, ...o });

test('order: For you, Problems, Coming up, Roadmap, More; nav reaches each on every page', () => {
  const h = home({}, (m) => { m.roadmap = { views: {}, exceptions: [] }; }); const at = ['for-you', 'problems', 'next', 'roadmap', 'more'].map((id) => h.indexOf(`<section id="${id}"`));
  assert.ok(at.every((x) => x > 0)); assert.deepEqual([...at].sort((a, b) => a - b), at);
  const nav = h.match(/<nav[\s\S]*?<\/nav>/)[0]; for (const id of ['for-you', 'problems', 'next', 'more']) assert.match(nav, new RegExp(`href="index\\.html#${id}"`));
  assert.match(h, /nav\{[^}]*position:sticky/); assert.ok(h.indexOf('id="checker-stale"') < h.indexOf('<section id="for-you"'));
  assert.match(h.match(/<footer[\s\S]*?<\/footer>/)[0], /id="themebtn"/); assert.doesNotMatch(h.match(/<header[\s\S]*?<\/header>/)[0], /themebtn/);
});

test('every problem and everything overdue is visible without opening anything', () => {
  const h = home({ exceptions: Array.from({ length: 20 }, (_, n) => exc(n)), items: [item(30, { due_at: '2026-01-09T17:00:00Z' }), item(31, { state: 'completed', due_at: '2026-01-14T17:00:00Z' }), item(32)].concat([]) , }, (m) => { m.commitments.exceptions.push(exc(31, { kind: 'completed_without_evidence', occurrence_id: 'R31@2026-01-12' })); });
  const p = open(section(h, 'problems')); for (let n = 0; n < 20; n++) assert.match(p, new RegExp(`data-occ="R${n}@2026-01-08"`)); assert.match(p, /Item 30\./); assert.match(p, /Overdue/); assert.match(p, /Item 31\./); assert.match(p, /Marked done without evidence/); assert.doesNotMatch(p, /Item 32\./);
  const k = open(section(home({}, (m) => { for (const f of m.functions) for (const x of f.kpis) x.status = 'ok'; m.functions[2].kpis[0] = { ...m.functions[2].kpis[0], status: 'attention', value: 9, name: 'A bad number' }; }), 'problems')); assert.match(k, /A bad number/); assert.match(k, /Needs attention/); assert.match(k, /href="f\//);
});

test('the nav counts problems, and an unproven source is never counted as none', () => {
  const quiet = (m) => { for (const a of m.agents) a.tasks = []; for (const f of m.functions) for (const x of f.kpis) if (x.source !== 'bndp') x.status = 'ok'; };
  assert.match(home({ exceptions: [exc(1), exc(2)] }, quiet), /Problems \((\d+)\)/); assert.match(home({}, quiet), />Problems \(0\)</);
  for (const bad of [{ items: null }, { from: '2026-01-10T10:00:00Z' }, { exceptions: undefined }]) { const h = home(bad, quiet); assert.match(h, />Problems \(\?\)</, JSON.stringify(bad)); assert.match(section(h, 'problems'), /unknown/i); assert.doesNotMatch(section(h, 'problems'), /class="calm /); }
  const part = home({ from: '2026-01-10T10:00:00Z', exceptions: [exc(1)] }, quiet); assert.match(part, />Problems \(1\+\)</); assert.match(section(part, 'problems'), /There may be more/);
  assert.match(home({}, (m) => { quiet(m); m.functions[0].kpis[0].status = 'unknown'; }), />Problems \(\?\)</);
});

test('a problem names its own record, and its id, code and detail stay in Details', () => {
  const h = home({ exceptions: [exc(1), exc(2)], items: [item(1, { title: 'Next one' })] }, (m) => { m.titles = new Map([['R2', 'Plain name of two']]); });
  const p = section(h, 'problems'); assert.doesNotMatch(open(p).replace(/<[^>]*>/g, '|'), /Next one|R1|missed|detail 1/); assert.match(open(p), /Plain name of two/); assert.match(open(p), /Title not recorded/);
  assert.match(p, /<details><summary>Details<\/summary>[\s\S]*?R1[\s\S]*?missed[\s\S]*?detail 1/);
});

test('Coming up shows the first four ordinary agent items that are not daily; everything else is one disclosure away and counted', () => {
  const items = [...Array.from({ length: 9 }, (_, n) => item(n, { due_at: `2026-01-${12 + n}T17:00:00Z` })), item(20, { acting_owner: 'human:founder' }), item(21, { occurrence_id: 'R21@2026-01-12' }), item(21, { occurrence_id: 'R21@2026-01-13', due_at: '2026-01-13T17:00:00Z' })];
  const h = home({ items }, (m) => { m.schedule = new Map([['R21', { kind: 'calendar', rrule: 'FREQ=DAILY' }]]); }); const s = section(h, 'next');
  assert.deepEqual([...open(s).matchAll(/Item (\d+)\./g)].map((x) => +x[1]), [0, 1, 2, 3]);
  assert.match(s, /<summary>Show all 11, with owners and daily jobs<\/summary>/);
  const table = s.slice(s.indexOf('<details')); for (const n of [...Array(9).keys(), 20, 21]) assert.match(table, new RegExp(`Item ${n}\\.`)); assert.match(table, /daily, 2 listed/);
  // A daily job the rule does not prove daily is not hidden: without the schedule it counts as ordinary.
  assert.match(open(section(home({ items: items.slice(-2) }), 'next')), /Item 21\./);
  assert.match(open(section(home({}), 'next')), /Nothing due in the window/); assert.doesNotMatch(open(section(home({ items: null }), 'next')), /Nothing due/);
});

test('plain titles come from the record, and the full title is the fallback', () => {
  const h = home({ items: [item(1), item(2)] }, (m) => { m.titles = new Map([['R1', 'Plain one']]); m.roadmap = { views: { pm: { now: [{ id: 'a', title: 'Long road', plain_title: 'Short road', status: 'in_progress', owner: 'agent:eng' }, { id: 'b', title: 'Only long', status: 'approved', owner: 'agent:eng' }] } }, exceptions: [] }; });
  const s = open(section(h, 'next')); assert.match(s, /Plain one/); assert.match(s, /Item 2\./); assert.match(open(section(h, 'roadmap')), /Short road/); assert.match(open(section(h, 'roadmap')), /Only long/);
});

test('Roadmap shows what is now or in progress; the rest is counted and one disclosure away; problems are never collapsed', () => {
  const x = (id, status) => ({ id, title: `Road ${id}.`, status, owner: 'agent:eng', forecast: '2026-02-01' });
  const h = home({}, (m) => { m.roadmap = { views: { pm: { now: [x('n1', 'approved'), x('n2', 'done'), x('n3', 'missed'), x('n4', 'odd_one'), x('n5', undefined)], next: [x('x1', 'proposed'), x('x2', 'in_progress'), x('x3', 'missed')], later: [x('l1', 'proposed'), x('l2', 'dropped')] } }, exceptions: [{ level: 'action', kind: 'review_overdue', id: 'n1' }] }; });
  const s = section(h, 'roadmap'); assert.deepEqual([...open(s).matchAll(/Road (\w+)\./g)].map((y) => y[1]), ['n1', 'n3', 'n4', 'n5', 'x2', 'x3']); assert.match(open(section(h, 'problems')), /Road n1\.[\s\S]*?Review overdue/);
  assert.match(s, /<summary>Next and later \(2\), done or dropped \(2\)<\/summary>/); for (const id of ['n2', 'x1', 'l1', 'l2']) assert.match(s, new RegExp(`Road ${id}\\.`));
  assert.match(open(s), /Sun 1 Feb/); assert.match(open(section(home({}, (m) => { m.roadmap = { views: {}, exceptions: [{ level: 'action', kind: 'source_unreadable', id: 'roadmap' }] }; }), 'problems')), /Roadmap unknown/);
});

test('More: the closed lines count every area and agent, including limited, shared and unknown', () => {
  const h = home({}, (m) => {
    m.functions = m.functions.slice(0, 5).map((f, n) => ({ ...f, kpis: [{ id: 'k', name: 'K', value: 1, status: ['attention', 'ok', 'not_connected', 'unknown', 'info'][n], source: 'x' }] }));
    const [a] = m.agents; m.agents = ['ACTIVE', 'ACTIVE', 'DEGRADED', 'SUSPENDED', undefined].map((status, n) => ({ ...a, id: `agent:a${n}`, status, attributable: n !== 1 }));
  });
  const s = section(h, 'more'); assert.match(s, /<summary>Business areas: 1 needs attention, 1 unknown, 1 not set up yet, 2 others<\/summary>/);
  assert.match(s, /<summary>Team: 2 active, 1 limited, 1 suspended, 1 unknown, 1 sharing a login<\/summary>/);
  for (const t of ['Accepted, 7 days', 'Identity', 'Current tasks']) assert.match(s, new RegExp(t));
});

test('the heading says how many things need you, and stays plain when that is not known', () => {
  assert.match(home({ items: [item(1, { acting_owner: 'human:founder' })] }, (m) => { m.attention = []; }), /<h1>1 thing needs you<\/h1>/);
  assert.match(home({ items: [item(1, { acting_owner: 'human:founder' }), item(2, { acting_owner: 'human:founder' })] }, (m) => { m.attention = []; }), /<h1>2 things need you<\/h1>/);
  const unsure = (n) => home({ items: Array.from({ length: n }, (_, k) => item(k, { acting_owner: 'human:founder' })), from: '2026-01-10T10:00:00Z' }, (m) => { m.attention = []; });
  assert.match(unsure(1), /<h1>At least 1 thing needs you<\/h1>/); assert.match(unsure(2), /<h1>At least 2 things need you<\/h1>/); assert.match(unsure(0), /<h1>For you<\/h1>/);
  assert.match(home({}, (m) => { m.attention = []; }), /<h1>For you<\/h1>/); assert.match(home({ items: null }, (m) => { m.attention = []; }), /<h1>For you<\/h1>/);
});

test('a card keeps its note, its result line and the stale banner', () => {
  const h = home({}, (m) => { m.asks = { generated_at: NOW, asks: [{ n: 1, id: 'RR-CMT-001', kind: 'task', question: 'Q', why: 'W', options: ['Done'], due_at: '2026-01-12T17:00:00Z' }] }; });
  const s = section(h, 'for-you'); assert.match(s, /Add a note/); assert.match(s, /class="st" role="status"/); assert.match(h, /id="checker-stale"/); assert.match(s, /id="sendstate"/);
});

test('an overdue item that is also flagged is one problem, and is never offered as coming up', () => {
  const late = item(1, { occurrence_id: 'R1@2026-01-09', due_at: '2026-01-09T17:00:00Z' });
  const p = section(home({ items: [late], exceptions: [exc(1, { occurrence_id: 'R1@2026-01-09' })] }), 'problems'); assert.equal((p.match(/data-occ="R1@2026-01-09"/g) || []).length, 1);
  assert.doesNotMatch(open(section(home({ items: [late, item(2)] }), 'next')), /Item 1\./);
});

test('doubt about the commitments, or an unknown number, is said even when nothing else is flagged', () => {
  const bare = (m) => { for (const a of m.agents) a.tasks = []; for (const f of m.functions) f.kpis = []; };
  assert.match(home({ from: '2026-01-10T10:00:00Z' }, bare), />Problems \(\?\)</); assert.match(home({}, bare), />Problems \(0\)</);
  const one = home({}, (m) => { bare(m); m.functions[0].kpis = [{ id: 'k', name: 'K', value: null, status: 'unknown', source: 'x' }]; });
  assert.match(one, />Problems \(\?\)</); assert.match(section(one, 'problems'), /1 number unknown\. It may hide a problem/);
  assert.match(section(home({}, (m) => { bare(m); m.functions = m.functions.slice(0, 1); }), 'more'), /Business areas: 1 other</);
});

test('a recorded answer carries a plain date, open or closed', () => {
  const card = (closes) => section(home({}, (m) => { m.schedule = new Map([['RR-CMT-001', { kind: 'one_off' }]]); m.asks = { generated_at: NOW, asks: [{ n: 1, id: 'RR-CMT-001', kind: 'task', question: 'Q', options: ['Done'], closes, due_at: '2026-01-12T17:00:00Z', answered: { answer: 'Done', at: '2026-01-08T09:00:00Z' } }] }; }), 'for-you');
  for (const c of [card(['Done']), card([])]) { assert.match(c, /Recorded: <b>Done<\/b>, <time datetime="2026-01-08">Thu 8 Jan 2026<\/time>/); assert.doesNotMatch(c.replace(/datetime="[^"]*"|data-occ="[^"]*"/g, ''), /2026-01-08/); }
});

test('a card and a decision from the same GitHub issue read as related, and neither hides the other', () => {
  const page = (o = {}, d = {}, more = []) => section(home({}, (m) => { m.attention = [].concat({ title: 'RAISED', source: 'label', url: 'https://github.com/o/r/issues/65', since: NOW, ...d }, more); m.asks = { generated_at: NOW, asks: [{ n: 15, id: 'RR-CMT-029', kind: 'task', question: 'CARD', options: ['Done'], ref: 'r#65', due_at: '2026-01-12T17:00:00Z', ...o }] }; }), 'for-you');
  const both = (s) => { assert.match(s, /CARD/); assert.match(s, /RAISED/); }; const related = (s) => { both(s); assert.match(s, /Raised on GitHub; see 15/); assert.match(s, /Also raised on GitHub, below/); }; const apart = (s) => { both(s); assert.doesNotMatch(s, /see 15|Also raised/); };
  related(page()); related(page({ ref: 'o/r#65' })); related(page({}, { source: 'envelope', message_id: 'X-Y-1', url: 'https://github.com/o/r/issues/65#issuecomment-9' })); related(page({}, { url: 'https://github.com/o/r/pull/65' }));
  for (const ref of ['r#6', 'r#650', 'q#65', 'x/r#65', 'r', '#65', '', null, 5]) apart(page({ ref }));
  for (const url of ['https://github.com/o/r/issues/650', 'https://evil.com/o/r/issues/65', 'https://github.com/o/r/issues/65/x', 'javascript:alert(1)//github.com/o/r/issues/65', null]) apart(page({}, { url }));
  const gone = { closes: ['Done'], occurrence_id: 'RR-CMT-029@x', answered: { answer: 'Done', at: NOW, occurrence_id: 'RR-CMT-029@x' } }; apart(page(gone)); related(page({ ...gone, closes: [] }));
  const two = page({}, {}, [{ title: 'SECOND', source: 'label', url: 'https://github.com/o/r/issues/66', since: NOW }]); related(two); assert.equal((two.match(/see 15/g) || []).length, 1);
});

test('Safari cannot cover the end of a page: room for its floating bar on every page', () => {
  const h = home({}); assert.match(h, /viewport-fit=cover/); assert.match(h, /body\{[^}]*padding-bottom:calc\(env\(safe-area-inset-bottom\) \+ 90px\)/);
});

test('quiet copy: no exclamation, nothing that hurries, and every caveat still said', () => {
  const pages = [home({ items: [item(1, { acting_owner: 'human:founder' })], exceptions: [exc(1)] }), home({}, (m) => { m.attention = []; }), home({ items: null, from: 'x' })];
  for (const h of pages) { const t = h.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<!doctype[^>]*>|<[^>]*>/g, ' '); assert.doesNotMatch(t, /!|\b(hurry|urgent|asap|immediately|right away|act now|alert)\b/i); }
  const src = readFileSync(new URL('../tools/answers-client.mjs', import.meta.url), 'utf8');
  for (const s of ['does not prove who tapped', 'Who tapped is not verified', 'may have been recorded', 'do not send it again', 'Refused: not recorded']) assert.ok(src.includes(s), s);
  assert.match(pages[2], /may be incomplete/); assert.match(pages[2], /Problems unknown: commitments not confirmed/); assert.match(pages[1], /Not confirmed as current\. Reload to check/); assert.match(pages[0], /Everything below may be out of date/);
});
