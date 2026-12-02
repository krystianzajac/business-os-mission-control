import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtempSync } from '../tools/temp.mjs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { section, row, cards, problems, line, text as words, open } from './pages.mjs';
import { buildModel } from '../tools/model.mjs';
import { build } from '../tools/build.mjs';

const NOW = '2026-01-10T12:00:00Z';
const fx = (f) => JSON.parse(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'));
const item = (n, o) => ({ occurrence_id: `R${n}@2026-01-12`, responsibility_id: `R${n}`, title: `Item ${n}.`, state: 'scheduled', due_at: '2026-01-12T17:00:00Z', ready_at: NOW, acting_owner: 'agent:eng', automation: 'AUTOMATED', ...o });
const home = (c, change = () => {}) => {
  const m = buildModel(fx('fixtures/snapshot.json'), fx('kpis/functions.example.json'), fx('fixtures/directory.json'), NOW);
  m.commitments = { from: NOW, to: '2026-01-24T12:00:00Z', items: [], ready_open: [], exceptions: [], ...c }; m.asks = { generated_at: NOW, answers_read_at: NOW, asks: [] }; m.roadmap = { generated_at: NOW, views: {}, exceptions: [] }; change(m);
  const out = mkdtempSync(join(tmpdir(), 'mch9-')); build(m, out); return readFileSync(join(out, 'index.html'), 'utf8') + readFileSync(join(out, 'records.html'), 'utf8');
};
const exc = (n, o) => ({ level: 'action', kind: 'missed', occurrence_id: `R${n}@2026-01-08`, responsibility_id: `R${n}`, acting_owner: 'agent:eng', detail: `detail ${n}`, ...o });

test('order: Waiting for you, Problems, Roadmap, conversations, then Records and Settings; nothing else on the list', () => {
  const all = home({}); const nav = all.match(/<nav[\s\S]*?<\/nav>/)[0]; assert.deepEqual([...new Set([...nav.matchAll(/href="([^"]*)"/g)].map((m) => m[1]))], ['#waiting', '#problems', '#roadmap', 'records.html', '#settings']); assert.match(line(nav), /Roadmap.*Conversations Not switched on yet\. Records Settings$/);
  assert.ok(all.indexOf('id="checker-stale"') < all.indexOf('<main')); for (const id of ['waiting', 'problems', 'roadmap', 'settings', 'next', 'areas', 'team']) assert.ok(section(all, id), id); assert.doesNotMatch(all, /Signed in as/);
});
test('every problem and everything overdue is visible without opening anything more than Problems', () => {
  const h = home({ exceptions: [...Array.from({ length: 20 }, (_, n) => exc(n)), exc(31, { kind: 'completed_without_evidence', occurrence_id: 'R31@2026-01-12' })], items: [item(30, { due_at: '2026-01-09T17:00:00Z' }), item(31, { state: 'completed', due_at: '2026-01-14T17:00:00Z' }), item(32)] });
  const p = open(section(h, 'problems')); for (let n = 0; n < 20; n++) assert.match(p, new RegExp(`data-occ="R${n}@2026-01-08"`)); assert.match(p, /Item 30\./); assert.match(p, /Late\. It was due/); assert.match(p, /Item 31\./); assert.match(p, /Marked done without evidence/); assert.doesNotMatch(p, /Item 32\./);
  const k = open(section(home({}, (m) => { for (const f of m.functions) for (const x of f.kpis) x.status = 'ok'; m.functions[2].kpis[0] = { ...m.functions[2].kpis[0], status: 'attention', value: 9, name: 'A bad number' }; }), 'problems')); assert.match(k, /A bad number/); assert.match(k, /needs attention/);
});
test('the row counts problems, and an unproven source is never counted as none', () => {
  const quiet = (m) => { m.attention = []; for (const a of m.agents) a.tasks = []; m.requests = []; for (const f of m.functions) for (const x of f.kpis) if (x.source !== 'bndp') x.status = 'ok'; }; const of = (c, o = quiet) => { const h = home(c, o); return { ...row(h, 'problems').claim, s: section(h, 'problems'), n: problems(h).length }; };
  const two = of({ exceptions: [exc(1), exc(2)] }); assert.equal(two.count, String(two.n)); assert.ok(two.n >= 2); assert.equal(of({}).count, '0');
  for (const bad of [{ items: null }, { from: '2026-01-10T10:00:00Z' }, { exceptions: undefined }]) { const x = of(bad); assert.equal(x.count, '?', JSON.stringify(bad)); assert.match(x.s, /We could not check everything/); assert.doesNotMatch(x.s, /class="calm /); }
  const part = of({ from: '2026-01-10T10:00:00Z', exceptions: [exc(1)] }); assert.equal(part.count, '?'); assert.equal(part.mark, 'late'); assert.match(part.s, /This list may be missing something/); assert.match(part.words, /We could not check the rest/);
  assert.equal(of({}, (m) => { quiet(m); m.functions[0].kpis[0].status = 'unknown'; }).count, '?');
});
test('a problem names its own record, and its id, code and detail stay in Details', () => {
  const h = home({ exceptions: [exc(1), exc(2)], items: [item(1, { title: 'Next one' })] }, (m) => { m.titles = new Map([['R2', 'Plain name of two']]); });
  const p = section(h, 'problems'); assert.doesNotMatch(open(p).replace(/<[^>]*>/g, '|'), /Next one|R1|missed|detail 1/); assert.match(open(p), /Plain name of two/); assert.match(open(p), /Title not recorded/);
  assert.match(p, /<details><summary>Details<\/summary>[\s\S]*?R1[\s\S]*?missed[\s\S]*?detail 1/);
});

test('Coming up, on Records, lists everything that is open, with repeats folded and counted', () => {
  const items = [...Array.from({ length: 9 }, (_, n) => item(n, { due_at: `2026-01-${12 + n}T17:00:00Z` })), item(20, { acting_owner: 'human:founder' }), item(21, { occurrence_id: 'R21@2026-01-12' }), item(21, { occurrence_id: 'R21@2026-01-13', due_at: '2026-01-13T17:00:00Z' })];
  const s = section(home({ items }, (m) => { m.schedule = new Map([['R21', { kind: 'calendar', rrule: 'FREQ=DAILY' }]]); }), 'next'); for (const n of [...Array(9).keys(), 20, 21]) assert.equal((s.match(new RegExp(`Item ${n}\\.`, 'g')) || []).length, 1); assert.match(s, /daily, 2 listed/); assert.equal(open(s), s);
  assert.match(open(section(home({}), 'next')), /Nothing due in the window/); assert.doesNotMatch(open(section(home({ items: null }), 'next')), /Nothing due/);
});
test('plain titles come from the record, and the full title is the fallback', () => {
  const h = home({ items: [item(1), item(2)] }, (m) => { m.titles = new Map([['R1', 'Plain one']]); m.roadmap = { views: { pm: { now: [{ id: 'a', title: 'Long road', plain_title: 'Short road', status: 'in_progress', owner: 'agent:eng' }, { id: 'b', title: 'Only long', status: 'approved', owner: 'agent:eng' }] } }, exceptions: [] }; });
  const s = open(section(h, 'next')); assert.match(s, /Plain one/); assert.match(s, /Item 2\./); assert.match(open(section(h, 'roadmap')), /Short road/); assert.match(open(section(h, 'roadmap')), /Only long/);
});

test('Roadmap: being done now, next and later not promised, finished; problems are never folded', () => {
  const x = (id, status) => ({ id, title: `Road ${id}.`, status, owner: 'agent:eng', forecast: '2026-02-01' });
  const h = home({}, (m) => { m.roadmap = { generated_at: NOW, views: { pm: { now: [x('n1', 'approved'), x('n2', 'done'), x('n3', 'missed'), x('n4', 'odd_one'), x('n5', undefined)], next: [x('x1', 'proposed'), x('x2', 'in_progress'), x('x3', 'missed')], later: [x('l1', 'proposed'), x('l2', 'dropped')] } }, exceptions: [{ level: 'action', kind: 'review_overdue', id: 'n1' }] }; });
  const s = section(h, 'roadmap'); const part = (a, b) => [...s.slice(s.indexOf(`<h3>${a}`), b ? s.indexOf(`<h3>${b}`) : undefined).matchAll(/Road (\w+)\./g)].map((y) => y[1]); assert.deepEqual(part('Being done now', 'Agreed, not started'), ['x2']); assert.deepEqual(part('Agreed, not started', 'Also for now'), ['n1']); assert.deepEqual(part('Also for now', 'Next, not promised'), ['n3', 'n4', 'n5']); assert.deepEqual(part('Next, not promised', 'Later, not promised'), ['x1', 'x3']); assert.deepEqual(part('Later, not promised', 'Finished'), ['l1']); assert.deepEqual(part('Finished'), ['n2', 'l2']); assert.equal(open(s), s); assert.match(open(section(h, 'problems')), /Road n1\.[\s\S]*?Review overdue/);
  assert.match(s, /Sun 1 Feb/); assert.equal(row(h, 'roadmap').claim.count, undefined); assert.match(open(section(home({}, (m) => { m.roadmap = { views: {}, exceptions: [{ level: 'action', kind: 'source_unreadable', id: 'roadmap' }] }; }), 'problems')), /The roadmap: we could not read all of it/);
});
test('Records: every area and every agent is there, with its state in words', () => {
  const h = home({}, (m) => { m.functions = m.functions.slice(0, 5).map((f, n) => ({ ...f, attention: n ? 0 : 1, kpis: [{ id: 'k', name: 'K', value: 1, status: ['attention', 'ok', 'not_connected', 'unknown', 'info'][n], source: 'x' }] })); const [a] = m.agents; m.agents = ['ACTIVE', 'ACTIVE', 'DEGRADED', 'SUSPENDED', undefined].map((status, n) => ({ ...a, id: `agent:a${n}`, status, attributable: n !== 1 })); });
  assert.equal((section(h, 'areas').match(/<details id="area-/g) || []).length, 5); assert.match(section(h, 'areas'), /<summary>[^<]*1 needs attention<\/summary>/); const t = section(h, 'team'); assert.deepEqual([...t.matchAll(/data-label="Status"><span title="[^"]*">([^<]*)/g)].map((m) => m[1]), ['Active', 'Active', 'Limited', 'Suspended', 'Unknown']); assert.equal((t.match(/Shares a login, not attributable/g) || []).length, 1); for (const x of ['Accepted, 7 days', 'Identity', 'Current tasks']) assert.match(t, new RegExp(x));
});
test('the row says how many things wait, and "?" when that is not known, with what is known beside it', () => {
  const of = (n, c = {}) => row(home({ items: Array.from({ length: n }, (_, k) => item(k + 1, { acting_owner: 'human:founder' })), ...c }, (m) => { m.attention = []; }), 'waiting').claim; assert.equal(of(1).count, '1'); assert.equal(of(2).count, '2'); assert.equal(of(0).count, '0'); const old = { from: '2026-01-10T10:00:00Z' };
  for (const n of [1, 2]) { assert.equal(of(n, old).count, '?'); assert.match(of(n, old).words, /Item 1\.[\s\S]*We could not check the rest/); } assert.equal(of(0, old).count, '?'); assert.match(of(0, old).words, /We could not check what waits for you/); assert.equal(of(0, { items: null }).count, '?');
});
test('a card keeps its note, its result line and the stale banner', () => {
  const h = home({}, (m) => { m.asks = { generated_at: NOW, answers_read_at: NOW, asks: [{ n: 1, id: 'RR-CMT-001', kind: 'task', question: 'Q', why: 'W', options: ['Done'], due_at: '2026-01-12T17:00:00Z' }] }; });
  const s = cards(h)[0].html; assert.match(s, /Add a note/); assert.match(s, /class="st" role="status"/); assert.match(h, /id="checker-stale"/); assert.match(section(h, 'waiting'), /id="sendstate"/);
});

test('an overdue item that is also flagged is one problem', () => {
  const late = item(1, { occurrence_id: 'R1@2026-01-09', due_at: '2026-01-09T17:00:00Z' }); const p = section(home({ items: [late], exceptions: [exc(1, { occurrence_id: 'R1@2026-01-09' })] }), 'problems'); assert.equal((p.match(/data-occ="R1@2026-01-09"/g) || []).length, 1);
});
test('doubt about the commitments, or an unknown number, is said even when nothing else is flagged', () => {
  const bare = (m) => { m.attention = []; for (const a of m.agents) a.tasks = []; m.requests = []; for (const f of m.functions) f.kpis = []; }; const mark = (h) => row(h, 'problems').claim.count;
  assert.equal(mark(home({ from: '2026-01-10T10:00:00Z' }, bare)), '?'); assert.equal(mark(home({}, bare)), '0');
  const one = home({}, (m) => { bare(m); m.functions[0].kpis = [{ id: 'k', name: 'K', value: null, status: 'unknown', source: 'x' }]; }); assert.equal(mark(one), '?'); assert.match(section(one, 'problems'), /One number is not known\. A problem may be hidden there/);
});
test('a recorded answer carries a plain date, open or closed', () => {
  const card = (closes) => cards(home({}, (m) => { m.schedule = new Map([['RR-CMT-001', { kind: 'one_off' }]]); m.asks = { generated_at: NOW, answers_read_at: NOW, asks: [{ n: 1, id: 'RR-CMT-001', kind: 'task', question: 'Q', options: ['Done'], closes, due_at: '2026-01-12T17:00:00Z', answered: { answer: 'Done', at: '2026-01-08T09:00:00Z' } }] }; }))[0].html;
  for (const c of [card(['Done']), card([])]) { assert.match(c, /Saved: <b>Done<\/b>, <time datetime="2026-01-08">Thu 8 Jan 2026<\/time>/); assert.doesNotMatch(c.replace(/datetime="[^"]*"|data-occ="[^"]*"|data-at="[^"]*"/g, ''), /2026-01-08/); }
});
test('Safari cannot cover the end of a page: what stands at the bottom keeps clear of its bar', () => {
  const css = readFileSync(new URL('../tools/mc.css', import.meta.url), 'utf8'); const look = readFileSync(new URL('../../chat/lib/look.css', import.meta.url), 'utf8'); assert.match(home({}), /viewport-fit=cover/); assert.match(css, /\.act \{[^}]*env\(safe-area-inset-bottom\)/); assert.match(look, /\.searchbar \{[^}]*env\(safe-area-inset-bottom\)/); assert.match(css, /body\.fits \{ height: 100dvh/); assert.match(css, /\.records \.say \{[^}]*env\(safe-area-inset-bottom\)/);
});
test('quiet copy: no exclamation, nothing that hurries, and every caveat still said', () => {
  const pages = [home({ items: [item(1, { acting_owner: 'human:founder' })], exceptions: [exc(1)] }), home({}, (m) => { m.attention = []; }), home({ items: null, from: 'x' })];
  for (const h of pages) { const t = h.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<!doctype[^>]*>|<[^>]*>/g, ' '); assert.doesNotMatch(t, /!|\b(hurry|urgent|asap|immediately|right away|act now|alert)\b/i); }
  const src = readFileSync(new URL('../tools/answers-client.mjs', import.meta.url), 'utf8');
  for (const s of ['may not have been saved. Tap again.', 'was not saved. Tap again.', 'Sent: ']) assert.ok(src.includes(s), s);
  assert.match(pages[2], /We could not check what waits for you/); assert.match(pages[2], /The list of promised work: we could not read all of it, or it is too old/); assert.match(pages[2], /Do not count on this page until we have checked/); assert.match(pages[1], /Not confirmed as current\. Reload to check/); assert.match(pages[0], /Everything below may be out of date/);
});
