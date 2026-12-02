import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { mkdtempSync } from '../tools/temp.mjs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { files, both, section, row, cards, problems, line, text as words, open } from './pages.mjs';
import { buildModel, kpiStatus } from '../tools/model.mjs';
import { build } from '../tools/build.mjs';
const fx = (f) => JSON.parse(readFileSync(new URL(`../fixtures/${f}`, import.meta.url), 'utf8'));
const defs = JSON.parse(readFileSync(new URL('../kpis/functions.example.json', import.meta.url), 'utf8'));
const NOW = '2026-01-10T12:00:00Z';

test('not-connected KPIs never get a value', () => {
  const m = buildModel(fx('snapshot.json'), defs, fx('directory.json'), NOW);
  for (const f of m.functions) for (const k of f.kpis) if (!['github', 'bndp'].includes(k.source)) { assert.equal(k.value, null); assert.equal(k.status, 'not_connected'); }
});
test('status against target: lower and higher is better', () => {
  assert.equal(kpiStatus({ source: 'github', target: 3, better: 'lower' }, 4), 'attention');
  assert.equal(kpiStatus({ source: 'github', target: 3, better: 'lower' }, 3), 'ok');
  assert.equal(kpiStatus({ source: 'github', target: 1, better: 'higher' }, 0), 'attention');
  assert.equal(kpiStatus({ source: 'github', better: 'neutral' }, 7), 'info');
});
test('stale source: GitHub KPIs become unknown, attention is not shown as empty', () => {
  const m = buildModel({ ...fx('snapshot.json'), observed_at: '2026-01-10T09:00:00Z' }, defs, fx('directory.json'), NOW);
  assert.equal(m.fresh, false); assert.equal(m.attention, null);
  assert.ok(m.functions.flatMap((f) => f.kpis).filter((k) => k.source === 'github').every((k) => k.status === 'unknown'));
});
test('founder-decision issues are attention items, not agent tasks; requests to an agent are its tasks', () => {
  const m = buildModel(fx('snapshot.json'), defs, fx('directory.json'), NOW);
  const all = m.agents.flatMap((a) => a.tasks.map((t) => t.title));
  assert.ok(!all.includes('Decide product name'));
  assert.ok(m.agents.find((a) => a.id === 'agent:arch').tasks.some((t) => t.kind === 'request'));
});
test('dashboard builds an overview and one page per function, with no message bodies', () => {
  const out = mkdtempSync(join(tmpdir(), 'mcdist-'));
  build(buildModel(fx('snapshot.json'), defs, fx('directory.json'), NOW), out);
  assert.deepEqual(readdirSync(out).sort(), ['build-files.json', 'index.html', 'mc.css', 'mc.js', 'records.html']);
  const html = (readFileSync(join(out, 'index.html'), 'utf8') + readFileSync(join(out, 'records.html'), 'utf8')); assert.equal((html.match(/<details id="area-/g) || []).length, defs.functions.length);
  assert.match(html, /<h1[^>]*>Mission Control<\/h1>/); assert.equal(html.includes('SECRET-BODY-CANARY'), false);
});
test('stalled PRs and accepted outcomes per agent are measured from source, unknown when unattributable', () => {
  const snap = structuredClone(fx('snapshot.json'));
  snap.repos[0].issues.push({ number: 99, title: 'old PR', html_url: 'u', created_at: '2026-01-05T00:00:00Z', updated_at: '2026-01-05T00:00:00Z', labels: [], pull_request: true });
  snap.repos[0].merged = [{ number: 98, merged_at: '2026-01-09T00:00:00Z', created_at: '2026-01-08T00:00:00Z', author_id: 1 }];
  const m = buildModel(snap, defs, fx('directory.json'), NOW);
  assert.ok(m.functions.find((f) => f.id === 'programme').kpis.find((k) => k.id === 'stalled_items').value >= 1);
  assert.equal(m.agents.find((a) => a.id === 'agent:eng').accepted, 1);
  assert.equal(m.agents.find((a) => a.id === 'agent:arch').accepted, null);
  assert.equal(m.functions.find((f) => f.id === 'executive').kpis.find((k) => k.id === 'founder_minutes').status, 'not_connected');
});

test('commitments section: exceptions first, calm when none, absent when no data', async () => {
  const { build } = await import('../tools/build.mjs');
  const base = buildModel(fx('snapshot.json'), defs, fx('directory.json'), NOW);
  const out1 = mkdtempSync(join(tmpdir(), 'mcc-'));
  build({ ...base, commitments: { from: NOW, to: '2026-01-24T12:00:00Z', items: [{ due_at: '2026-01-12T09:00:00Z', title: 'Weekly summary', acting_owner: 'agent:eng', responsibility_id: 'RR-EXE-001', automation: 'NOT_AUTOMATED' }], exceptions: [{ level: 'action', kind: 'missed', detail: 'due passed', responsibility_id: 'RR-EXE-001', acting_owner: 'agent:eng' }] } }, out1);
  const h1 = (readFileSync(join(out1, 'index.html'), 'utf8') + readFileSync(join(out1, 'records.html'), 'utf8'));
  assert.ok(section(h1, 'problems')); assert.match(line(section(h1, 'problems')), /Missed\./); assert.match(h1, /Not automated/);
  const out2 = mkdtempSync(join(tmpdir(), 'mcc-'));
  build({ ...base, requests: [], attention: [], agents: [], functions: [], asks: { generated_at: NOW, answers_read_at: NOW, asks: [] }, roadmap: { generated_at: NOW, views: {}, exceptions: [] }, commitments: { from: NOW, to: '2026-01-24T12:00:00Z', items: [], ready_open: [], exceptions: [] } }, out2);
  assert.match(readFileSync(join(out2, 'index.html'), 'utf8'), /Nothing we track is late or stuck/);
  const out3 = mkdtempSync(join(tmpdir(), 'mcc-'));
  build(base, out3);
  assert.match(readFileSync(join(out3, 'index.html'), 'utf8'), /The list of promised work: we could not read all of it, or it is too old/);
});

test('roadmap section: three horizons, action exceptions shown, absent without data', async () => {
  const { build } = await import('../tools/build.mjs');
  const base = buildModel(fx('snapshot.json'), defs, fx('directory.json'), NOW);
  const out = mkdtempSync(join(tmpdir(), 'mcr-'));
  build({ ...base, roadmap: { views: { pm: { now: [{ id: 'RM-PM-001', title: 'Ship it', status: 'approved', owner: 'agent:eng', forecast: '2026-02-01' }], next: [], later: [] } }, exceptions: [{ level: 'action', kind: 'now_without_decision', id: 'RM-PM-001' }] } }, out);
  const h = readFileSync(join(out, 'index.html'), 'utf8');
  assert.match(h, /Agreed, not started/); assert.match(h, /Ship it/); assert.match(line(section(h, 'problems')), /Ship it Committed with no decision reference\./);
  const out2 = mkdtempSync(join(tmpdir(), 'mcr-'));
  build(base, out2);
  assert.equal(row(readFileSync(join(out2, 'index.html'), 'utf8'), 'roadmap').claim.count, '?');
});

test('roadmap badges: plain words, unknown stays unknown, pill never stretched by its flex row', async () => {
  const { build } = await import('../tools/build.mjs');
  const base = buildModel(fx('snapshot.json'), defs, fx('directory.json'), NOW);
  const out = mkdtempSync(join(tmpdir(), 'mcb-'));
  const now = ['in_progress', undefined, 'on_hold'].map((status, n) => ({ id: `RM-${n}`, title: `T${n}`, status, owner: 'agent:eng' }));
  build({ ...base, roadmap: { views: { pm: { now } }, exceptions: [] } }, out);
  const h = readFileSync(join(out, 'index.html'), 'utf8');
  assert.deepEqual([...section(h, 'roadmap').matchAll(/<p>(?:([^<.]*)\. )?Engineer, /g)].map((m) => m[1] ?? 'the heading says it'), ['the heading says it', 'We don&#39;t know its state', 'on hold']);
});

test('exceptions: plain words, code kept as tooltip, unknown and unrecognised never guessed', async () => {
  const { build } = await import('../tools/build.mjs');
  const base = buildModel(fx('snapshot.json'), defs, fx('directory.json'), NOW);
  const out = mkdtempSync(join(tmpdir(), 'mce-'));
  const exceptions = ['completed_without_evidence', undefined, 'brand_new_kind', 'constructor'].map((kind) => ({ level: 'action', kind, responsibility_id: 'R', acting_owner: 'human:founder' }));
  build({ ...base, commitments: { from: NOW, to: NOW, items: [], exceptions } }, out);
  const h = readFileSync(join(out, 'index.html'), 'utf8');
  assert.deepEqual(cards(h).flatMap((c) => [...c.html.matchAll(/class="warnt" title="([^"]*)">([^<]*)</g)]).map((x) => [x[1], x[2]]), [['completed_without_evidence', 'Marked done without evidence'], ['', 'Unknown'], ['brand_new_kind', 'brand new kind'], ['constructor', 'constructor']]);
  build({ ...base, commitments: { from: NOW, to: NOW, items: [], exceptions: exceptions.map((e) => ({ ...e, acting_owner: 'agent:eng' })) } }, out);
  const said = problems(readFileSync(join(out, 'index.html'), 'utf8')).filter((x) => /<summary>Details/.test(x)).map(line); for (const [w, code] of [['Marked done without evidence.', 'completed_without_evidence'], ['Unknown.', ''], ['brand new kind.', 'brand_new_kind'], ['constructor.', 'constructor']]) assert.ok(said.some((x) => x.includes(w) && x.includes(code)), w);
});
test('names: the directory name where there is one, the recorded id otherwise, never a guess', async () => {
  const { build } = await import('../tools/build.mjs');
  const dir = fx('directory.json');
  dir.principals.push({ id: 'agent:twin-a', display_name: 'Twin', status: 'RETIRED' }, { id: 'agent:twin-b', display_name: 'Twin', status: 'RETIRED' }, { id: 'agent:blank', display_name: ' ', status: 'RETIRED' });
  const owners = ['agent:eng', 'agent:twin-a', 'agent:blank', 'agent:not-listed'];
  const page = (d) => {
    const out = mkdtempSync(join(tmpdir(), 'mcn-'));
    build({ ...buildModel(fx('snapshot.json'), defs, d, NOW), commitments: { from: NOW, to: NOW, items: [], exceptions: owners.map((o) => ({ level: 'action', kind: 'no_owner', detail: `owner ${o} unavailable`, responsibility_id: 'R', acting_owner: o })) } }, out);
    const h = readFileSync(join(out, 'index.html'), 'utf8');
    const ps = problems(h).map((x) => [/<p>([^<]*?) has it\./.exec(x)?.[1], /owner ([^<]*) unavailable/.exec(x)?.[1]]).filter((x) => x[1]); return [ps.map((x) => x[0]), ps.map((x) => x[1])];
  };
  assert.deepEqual(page(dir), [['Engineer', 'twin-a', 'blank', 'not-listed'], ['Engineer', 'agent:twin-a', 'agent:blank', 'agent:not-listed']]);
  assert.deepEqual(page(null), [['eng', 'twin-a', 'blank', 'not-listed'], owners]);
});

test('agents table: a shared or blank directory name stays as the id', async () => {
  const { build } = await import('../tools/build.mjs');
  const dir = fx('directory.json');
  for (const [id, display_name] of [['agent:twin-a', 'Twin'], ['agent:twin-b', 'Twin'], ['agent:blank', ' ']]) dir.principals.push({ ...dir.principals[0], id, display_name, transports: [] });
  const out = mkdtempSync(join(tmpdir(), 'mcg-')); build(buildModel(fx('snapshot.json'), defs, dir, NOW), out);
  const h = (readFileSync(join(out, 'index.html'), 'utf8') + readFileSync(join(out, 'records.html'), 'utf8'));
  assert.deepEqual([...h.matchAll(/data-label="Agent"><b>([^<]*)</g)].map((m) => m[1]), ['Engineer', 'Architect', 'twin-a', 'twin-b', 'blank']);
});

test('names in text: only a whole known id becomes a name, never part of a longer one', async () => {
  const { build } = await import('../tools/build.mjs');
  const same = ['agent:eng_other', 'agent:eng-2', 'agent:eng.x', 'agent:engX', 'agent:eng:sub', 'agent:eng/x', 'agent:eng@host', 'x-agent:eng', 'my.agent:eng', 'agent:eng\u00e9', 'agent:en', ...[...'+~%#=$&*|\\^_'].flatMap((c) => [`agent:eng${c}x`, `x${c}agent:eng`, `agent:eng${c}`, `${c}agent:eng`])];
  const cases = [...same.map((t) => [t, t]), ['agent:eng', 'Engineer'], ['agent:eng.', 'Engineer.'], ['(agent:eng), x', '(Engineer), x']];
  const out = mkdtempSync(join(tmpdir(), 'mcw-'));
  build({ ...buildModel(fx('snapshot.json'), defs, fx('directory.json'), NOW), commitments: { from: NOW, to: NOW, items: [], exceptions: cases.map(([t]) => ({ level: 'action', kind: 'missed', detail: `[ ${t} ]`, responsibility_id: 'R' })) } }, out);
  assert.deepEqual([...readFileSync(join(out, 'index.html'), 'utf8').matchAll(/<p class="quiet">\[ (.*?) \]<\/p>/g)].map((m) => m[1].replace(/&amp;/g, '&')), cases.map(([, t]) => t));
});

test('automation: only AUTOMATED reads Automated; missing or unrecognised is Unknown', async () => {
  const { build } = await import('../tools/build.mjs');
  const values = ['AUTOMATED', 'NOT_AUTOMATED', undefined, null, '', 'automated', 'PARTLY'];
  const items = values.map((automation, n) => ({ title: `T${n}`, due_at: NOW, acting_owner: 'agent:eng', responsibility_id: `R${n}`, automation }));
  items.push({ ...items[0], responsibility_id: 'FLAGGED' });
  const out = mkdtempSync(join(tmpdir(), 'mct-'));
  build({ ...buildModel(fx('snapshot.json'), defs, fx('directory.json'), NOW), commitments: { from: NOW, to: NOW, items, exceptions: [{ level: 'info', kind: 'not_automated', responsibility_id: 'FLAGGED' }] } }, out);
  assert.deepEqual([...(readFileSync(join(out, 'index.html'), 'utf8') + readFileSync(join(out, 'records.html'), 'utf8')).matchAll(/data-label="Automation">(?:<span[^>]*>)?([^<]*)/g)].map((m) => m[1]), ['Automated', 'Not automated', 'Unknown', 'Unknown', 'Unknown', 'Unknown', 'Unknown', 'Not automated']);
});

test('coming up: finished work is not listed or counted; unproven completion and unknown states still are', async () => {
  const { build, applyBndp } = await import('../tools/build.mjs');
  const mk = () => buildModel(fx('snapshot.json'), defs, fx('directory.json'), NOW);
  const items = ['scheduled', 'completed', 'cancelled', 'superseded', 'completed', undefined, 'brand_new'].map((state, n) => ({ occurrence_id: `R${n}@x`, responsibility_id: `R${n}`, title: `Item ${n}`, state, due_at: '2026-01-12T09:00:00Z', acting_owner: 'human:founder' }));
  const commitments = { from: NOW, to: '2026-01-24T12:00:00Z', items, exceptions: [{ level: 'action', kind: 'completed_without_evidence', occurrence_id: 'R4@x', responsibility_id: 'R4', acting_owner: 'human:founder' }] };
  const out = mkdtempSync(join(tmpdir(), 'mcu-')); build({ ...mk(), commitments }, out);
  const h = (readFileSync(join(out, 'index.html'), 'utf8') + readFileSync(join(out, 'records.html'), 'utf8'));
  const listed = (start) => { const p = h.slice(h.indexOf(start)); return [...p.slice(0, p.indexOf('</table>')).matchAll(/Item (\d)/g)].map((m) => +m[1]); };
  assert.deepEqual(listed('id="next"'), [0, 4, 5, 6]); assert.deepEqual([...section(h, 'waiting').matchAll(/class="q">Item (\d)/g)].map((m) => +m[1]).sort(), [0, 4, 5, 6]);
  const due = (c) => applyBndp({ ...mk(), commitments: c }).functions.flatMap((f) => f.kpis).find((k) => k.id === 'bndp_due_14d');
  assert.equal(due(commitments).value, 4);
  const unread = { from: NOW, to: NOW, items: [], exceptions: [{ level: 'action', kind: 'source_unreadable' }] };
  assert.equal(due(unread).value, null); assert.equal(due(unread).status, 'unknown');
  const out2 = mkdtempSync(join(tmpdir(), 'mcu-')); build({ ...mk(), commitments: unread }, out2);
  assert.doesNotMatch((readFileSync(join(out2, 'index.html'), 'utf8') + readFileSync(join(out2, 'records.html'), 'utf8')), /Nothing due in the window/);
});

test('sources: no page prints undefined; commitments KPIs name their register', async () => {
  const { build } = await import('../tools/build.mjs');
  const m = buildModel(fx('snapshot.json'), defs, fx('directory.json'), NOW);
  m.functions[0].kpis.push({ id: 'x', name: 'No source given', value: null, status: 'unknown', source: 'manual' });
  const out = mkdtempSync(join(tmpdir(), 'mcs-')); build(m, out);
  const pages = ['index.html', 'records.html'].map((f) => readFileSync(join(out, f), 'utf8').replace(/<script[\s\S]*?<\/script>/g, ''));
  for (const h of pages) assert.doesNotMatch(h, /undefined/);
  assert.ok(pages.some((h) => /Commitments register/.test(h))); assert.ok(pages.some((h) => /Not stated/.test(h)));
});

test('the order of what waits: late, due today, no date, then by date and number; answered after open', async () => {
  const { build } = await import('../tools/build.mjs');
  const ask = (n, due_at, o) => ({ n, id: `RR-CMT-0${n}`, kind: 'task', question: `Q${n}`, options: [], due_at, ...o });
  const base = buildModel(fx('snapshot.json'), defs, fx('directory.json'), NOW);
  base.attention = []; base.schedule = new Map([['RR-CMT-016', { kind: 'one_off' }]]);
  base.asks = [ask(10, '2026-01-20T17:00:00Z'), ask(11, undefined), ask(12, '2026-01-11T17:00:00Z', { kind: 'decision' }), ask(13, '2026-01-09T17:00:00Z'), ask(14, '2026-01-10T17:00:00Z'), ask(15, '2026-01-11T17:00:00Z'), ask(16, '2026-01-30T17:00:00Z', { closes: ['Done'], answered: { answer: 'Done', at: NOW } }), ask(17, 'garbage'), ask(18, '2026-01-10T23:30:00Z')];
  const out = mkdtempSync(join(tmpdir(), 'mco-')); build(base, out);
  const s = section(readFileSync(join(out, 'index.html'), 'utf8'), 'waiting');
  const rows = [...s.matchAll(/class="q">Q(\d+)<\/b><span class="row-preview whole">([\s\S]*?)<\/span>/g)].map((c) => [c[1], line(c[2])]);
  assert.deepEqual(rows, [['13', 'Late. It was due Fri 9 Jan.'], ['14', 'By 17:00 today'], ['18', 'By 23:30 today'], ['11', 'No date given.'], ['17', 'No date given.'], ['12', 'By 17:00 tomorrow'], ['15', 'By 17:00 tomorrow'], ['10', 'By 17:00 Tue 20 Jan'], ['16', 'Saved: Done']]);
});
test('for you is one list: cards and open human commitments, nothing from GitHub, and calm only when all are known empty', async () => {
  const { build } = await import('../tools/build.mjs');
  const item = (id, o) => ({ occurrence_id: `${id}@2026-01-12`, responsibility_id: id, title: `Title ${id}`, state: 'scheduled', due_at: '2026-01-12T17:00:00Z', ready_at: NOW, acting_owner: 'human:founder', ...o });
  const render = (o, c) => {
    const out = mkdtempSync(join(tmpdir(), 'mcq-'));
    build({ ...buildModel(fx('snapshot.json'), defs, fx('directory.json'), NOW), attention: [], asks: { generated_at: NOW, answers_read_at: NOW, asks: [] }, commitments: c === null ? undefined : { from: NOW, to: '2026-01-24T12:00:00Z', items: [], ready_open: [], exceptions: [], ...c }, ...o }, out);
    const h = readFileSync(join(out, 'index.html'), 'utf8'); const s = section(h, 'waiting');
    return { h, s, nav: row(h, 'waiting').claim.count, cards: [...s.matchAll(/<b class="q">([^<]*)/g)].map((m) => m[1]), calm: /Nothing is waiting for you/.test(s) };
  };
  const ask = { n: 1, id: 'RR-CMT-001', kind: 'task', question: 'Carded', options: ['Done'], due_at: '2026-01-11T17:00:00Z' };
  const all = render({ asks: { generated_at: NOW, asks: [ask] }, attention: [{ title: 'Raised', url: 'https://github.com/o/x/issues/9', since: NOW }] },
    { items: [item('RR-CMT-001', { due_at: '2026-01-11T17:00:00Z' }), item('RR-CMT-002'), item('RR-CMT-003', { state: 'completed' }), item('RR-CMT-004', { acting_owner: 'agent:eng' })], exceptions: [{ level: 'action', kind: 'missed', responsibility_id: 'RR-CMT-005', acting_owner: 'human:founder' }, { level: 'action', kind: 'missed', responsibility_id: 'RR-CMT-001', acting_owner: 'human:founder' }] });
  assert.deepEqual(all.cards.sort(), ['Carded', 'RR-CMT-001', 'RR-CMT-005', 'Title RR-CMT-002']);
  const cs = cards(all.h).map((c) => c.html); assert.equal(cs.filter((c) => /No card yet/.test(c)).length, 3); assert.ok(cs.some((c) => />Missed</.test(c))); assert.equal(section(all.h, 'waiting').match(/class="q"/g).length, 4); assert.match(all.h, /Raised/); assert.equal(all.calm, false);
  assert.doesNotMatch(all.h, /Other decisions raised|Nothing requires your attention/);
  assert.equal(render({}, {}).calm, true);
  // Anything unknown is never calm, and says so.
  for (const [o, c] of [[{ attention: null }, {}], [{}, null], [{}, { exceptions: [{ level: 'action', kind: 'source_unreadable' }] }], [{}, { from: '2026-01-10T10:00:00Z' }], [{ fresh: false }, {}]]) {
    const r = render(o, c); assert.equal(r.calm, false, JSON.stringify([o, c])); assert.match(r.s, /We could not check (what waits for you|everything)/);
  }
});

test('agent status and wake in plain words: a limitation stays visible, missing is Unknown, unrecognised as recorded', async () => {
  const { build } = await import('../tools/build.mjs');
  const dir = fx('directory.json'); const p0 = dir.principals[0];
  dir.principals = [['ACTIVE', 'SESSION'], ['DEGRADED', 'HUMAN_ASSISTED'], ['UNKNOWN', 'SCHEDULED'], ['SUSPENDED', undefined], [undefined, 'SESSION'], ['ON_LEAVE', 'CARRIER_PIGEON'], ['ACTIVE', 'EVENT']].map(([status, mode], n) => ({ ...p0, id: `agent:a${n}`, display_name: `A${n}`, transports: [], status, wake: { mode } }));
  const out = mkdtempSync(join(tmpdir(), 'mcv-')); build(buildModel(fx('snapshot.json'), defs, dir, NOW), out);
  const t = section((readFileSync(join(out, 'index.html'), 'utf8') + readFileSync(join(out, 'records.html'), 'utf8')), 'team');
  const rows = t.split('<tr role="row">').slice(2).map((r) => [r.match(/data-label="Status"><span title="[^"]*">([^<]*)</)[1], r.match(/ · ([^·<]*)<\/span>/)[1]]);
  assert.deepEqual(rows, [['Active', 'Works when a session is open'], ['Limited', 'Works with a person\'s help'].map((s) => s.replace("'", '&#39;')), ['Unknown', 'Set to run on a schedule'], ['Suspended', 'Unknown'], ['Unknown', 'Works when a session is open'], ['ON LEAVE', 'CARRIER PIGEON'], ['Active', 'Woken by events']]);
  assert.match(t, /title="DEGRADED"/);
});

test('blank codes, missing owners and near-identical names are never shown as blank or as one name', async () => {
  const { build } = await import('../tools/build.mjs');
  const dir = fx('directory.json'); dir.principals.push({ id: 'agent:sp-a', display_name: 'Same Name', status: 'RETIRED' }, { id: 'agent:sp-b', display_name: 'Same  Name', status: 'RETIRED' });
  const kinds = ['  ', [], {}, 7, null]; const owners = ['agent:sp-a', 'agent:sp-b', null, undefined, ''];
  const out = mkdtempSync(join(tmpdir(), 'mcb2-'));
  build({ ...buildModel(fx('snapshot.json'), defs, dir, NOW), commitments: { from: NOW, to: NOW, items: [], exceptions: kinds.map((kind, n) => ({ level: 'action', kind, responsibility_id: 'R', acting_owner: owners[n] })) } }, out);
  const ps = problems(readFileSync(join(out, 'index.html'), 'utf8')).filter((x) => /<h3>Title not recorded/.test(x)).map(line); assert.equal(ps.length, 5); for (const x of ps) assert.match(x, /^Title not recorded Unknown\./);
  assert.equal(ps.filter((x) => /sp-a has it/.test(x)).length, 1); assert.equal(ps.filter((x) => /sp-b has it/.test(x)).length, 1); assert.equal(ps.filter((x) => /Nobody is named/.test(x)).length, 3);
});
test('coming up: a repeat is one row with its recorded frequency; late, unproven or unusual occurrences keep their own row; the KPI counts all', async () => {
  const { build, applyBndp } = await import('../tools/build.mjs');
  const occ = (rid, day, o) => ({ occurrence_id: `${rid}@2026-01-${day}`, responsibility_id: rid, title: `T ${rid}`, state: 'scheduled', due_at: `2026-01-${day}T17:00:00Z`, acting_owner: 'agent:eng', automation: 'NOT_AUTOMATED', ...o });
  const items = [occ('A', '09', {}), occ('A', '10', { state: 'completed' }), occ('A', '11', {}), occ('A', '12', {}), occ('A', '13', { state: 'blocked' }), occ('A', '14', {}), occ('B', '12', {}), occ('B', '13', {}), occ('C', '12', {}), occ('D', '12', {}), occ('D', '19', {})].sort((a, b) => a.due_at.localeCompare(b.due_at));
  const commitments = { from: NOW, to: '2026-01-24T12:00:00Z', items, exceptions: [{ level: 'action', kind: 'completed_without_evidence', occurrence_id: 'A@2026-01-10', responsibility_id: 'A', acting_owner: 'agent:eng' }] };
  const schedule = new Map([['A', { kind: 'calendar', rrule: 'FREQ=DAILY' }], ['D', { kind: 'calendar', rrule: 'FREQ=DAILY;INTERVAL=7' }]]);
  const mk = () => buildModel(fx('snapshot.json'), defs, fx('directory.json'), NOW);
  const out = mkdtempSync(join(tmpdir(), 'mcr2-')); build({ ...mk(), commitments, schedule }, out);
  const p = section((readFileSync(join(out, 'index.html'), 'utf8') + readFileSync(join(out, 'records.html'), 'utf8')), 'next'); const rows = p.slice(0, p.indexOf('</table>')).split('data-label="Due"').slice(1);
  const got = rows.map((r) => [r.match(/datetime="2026-01-(\d\d)/)[1], r.match(/T (\w)/)[1], (r.match(/class="quiet">([^<]*)</) || [])[1]]);
  assert.deepEqual(got, [['09', 'A', undefined], ['10', 'A', undefined], ['11', 'A', 'daily, 3 listed'], ['12', 'B', 'repeats, 2 listed'], ['12', 'C', undefined], ['12', 'D', 'repeats, 2 listed'], ['13', 'A', undefined]]);
  const word = (rule) => { const o = mkdtempSync(join(tmpdir(), 'mcr3-')); build({ ...mk(), commitments: { ...commitments, items: items.filter((i) => i.responsibility_id === 'B') }, schedule: new Map([['B', rule]]) }, o); return section((readFileSync(join(o, 'index.html'), 'utf8') + readFileSync(join(o, 'records.html'), 'utf8')), 'next').match(/class="quiet">(\w+),/)[1]; };
  for (const [rrule, w] of [['FREQ=DAILY', 'daily'], ['FREQ=WEEKLY', 'weekly'], ['FREQ=WEEKLY;BYDAY=MO', 'weekly'], ['FREQ=MONTHLY;BYMONTHDAY=1', 'monthly'], ['FREQ=MONTHLY;BYDAY=-1FR', 'monthly'], ['FREQ=WEEKLY;BYDAY=MO,WE', 'repeats'], ['FREQ=DAILY;BYDAY=MO', 'repeats'], ['FREQ=WEEKLY;BYDAY=MO;INTERVAL=2', 'repeats'], ['FREQ=MONTHLY;BYDAY=FR', 'repeats'], [undefined, 'repeats']]) assert.equal(word({ kind: 'calendar', rrule }), w, rrule);
  assert.equal(word({ kind: 'business_day', ordinal: 1 }), 'repeats');
  assert.equal(applyBndp({ ...mk(), commitments }).functions.flatMap((f) => f.kpis).find((k) => k.id === 'bndp_due_14d').value, 11);
});

test('the stale line: hour and day in London, and an unknown time says so', () => {
  const page = (o) => files({ ...buildModel(fx('snapshot.json'), defs, fx('directory.json'), NOW), ...o })['index.html']; assert.match(line(page({})), /Not updated since 12:00, Sat 10 Jan 2026\. Everything below may be out of date/); assert.match(line(page({ now: '2026-07-01T22:49:45Z' })), /Not updated since 23:49, Wed 1 Jul 2026/); assert.match(line(page({ now: 'x' })), /Not updated since unknown time\./);
});
test('coming up: nothing open is hidden without saying so, and all of it can be opened', async () => {
  const { build } = await import('../tools/build.mjs');
  const items = Array.from({ length: 20 }, (_, n) => ({ occurrence_id: `R${n}@2026-01-12`, responsibility_id: `R${n}`, title: `Item ${n}.`, state: 'scheduled', due_at: '2026-01-12T17:00:00Z', acting_owner: 'agent:eng', automation: 'AUTOMATED' }));
  const page = (k, tasks = 2) => { const out = mkdtempSync(join(tmpdir(), 'mcm-')); const m = buildModel(fx('snapshot.json'), defs, fx('directory.json'), NOW); m.agents[0].tasks = Array.from({ length: tasks }, (_, n) => ({ kind: 'issue', title: `Task ${n}.`, url: 'https://example.com/' })); build({ ...m, commitments: { from: NOW, to: '2026-01-24T12:00:00Z', items: items.slice(0, k), exceptions: [] } }, out); return (readFileSync(join(out, 'index.html'), 'utf8') + readFileSync(join(out, 'records.html'), 'utf8')); };
  const next = (h) => section(h, 'next');
  for (const k of [1, 12, 13, 20]) {
    const s = next(page(k)); assert.deepEqual([...s.matchAll(/Item (\d+)\./g)].map((m) => +m[1]), items.slice(0, k).map((_, n) => n), String(k));
  }
  const t = page(1, 9); for (let n = 0; n < 9; n++) assert.match(t, new RegExp(`Task ${n}\\.`)); assert.match(t, /<summary>and 3 more<\/summary>/);
  // Listed by due date even when the records are not in that order, and repeats say how many they stand for.
  const out = mkdtempSync(join(tmpdir(), 'mcm2-')); build({ ...buildModel(fx('snapshot.json'), defs, fx('directory.json'), NOW), commitments: { from: NOW, to: '2026-01-24T12:00:00Z', items: [{ ...items[0], due_at: '2026-01-20T17:00:00Z' }, items[1], { ...items[2], due_at: null }], exceptions: [] } }, out);
  assert.deepEqual([...next((readFileSync(join(out, 'index.html'), 'utf8') + readFileSync(join(out, 'records.html'), 'utf8'))).matchAll(/Item (\d+)\./g)].map((m) => +m[1]), [1, 0, 2]);
});

test('plain words: no system names on any page, and nothing is softened', async () => {
  const { build } = await import('../tools/build.mjs');
  const m = buildModel(fx('snapshot.json'), defs, fx('directory.json'), NOW);
  m.agents[0].tasks = [{ kind: 'request', title: 'AB-PRODUCT-QUAL-001-RESULT', from: 'agent:arch', url: 'https://example.com/' }, { kind: 'request', title: 'AB-PRODUCT-QUAL-002-RESULT', from: undefined, url: 'https://example.com/' }, { kind: 'request', title: 'A human title', from: 'agent:arch', url: 'https://example.com/' }];
  m.functions[0].kpis.push({ id: 'd', name: 'Age', value: 0, unit: 'days', status: 'ok', source: 'github' }, { id: 'e', name: 'Age1', value: 1, unit: 'days', status: 'ok', source: 'github' });
  m.agents[1].vendor = 'openai'; m.agents[0].vendor = 'some-new-vendor';
  const out = mkdtempSync(join(tmpdir(), 'mcx-')); build(m, out);
  const read = (f) => readFileSync(join(out, f), 'utf8').replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, '');
  const home = read('index.html') + read('records.html'); const exec = read('records.html');
  for (const h of [home, exec]) { const t = h.replace(/<[^>]*>/g, '\n'); assert.doesNotMatch(t, /\bWIP\b|BNDP|authoritative read|Lazy answer|AB-PRODUCT-QUAL|\b0 d\b|never drop a ball|reference deployment|Dropped balls/); }
  assert.match(home, /Request from Architect/); assert.match(home, /title="AB-PRODUCT-QUAL-001-RESULT"/); assert.match(home, /Request, sender not recorded/); assert.match(home, /A human title/);
  assert.match(home, /0 days/); assert.match(home, /1 day</); assert.match(home, /OpenAI/); assert.match(home, /some-new-vendor/); assert.match(home, /Limited/); assert.match(home, /not attributable/);
  assert.match(exec, />GitHub</);
});

test('phone tables: every column stays, each cell labelled with its heading', async () => {
  const { build } = await import('../tools/build.mjs');
  const out = mkdtempSync(join(tmpdir(), 'mcp-'));
  build(buildModel(fx('snapshot.json'), defs, fx('directory.json'), NOW), out);
  const h = (readFileSync(join(out, 'index.html'), 'utf8') + readFileSync(join(out, 'records.html'), 'utf8'));
  assert.doesNotMatch(h, /nth-child\(5\)/);
  for (const l of ['Agent', 'Answers that needed a lookup first, 7 days', 'Identity', 'Current tasks']) assert.match(h, new RegExp(`data-label="${l}"`));
  assert.match(section(h, 'areas'), /data-label="Status"/);
});

test('checker heartbeat: every page carries a browser-side staleness check against its build time', async () => {
  const { build } = await import('../tools/build.mjs');
  const out = mkdtempSync(join(tmpdir(), 'mch-'));
  build(buildModel(fx('snapshot.json'), defs, fx('directory.json'), NOW), out);
  const h = readFileSync(join(out, 'index.html'), 'utf8');
  assert.match(h, /id="checker-stale"[^>]*hidden/); assert.match(readFileSync(join(out, 'mc.js'), 'utf8'), /banner\.hidden = env\.now\(\) - built <= 2 \* 3600 \* 1000/); assert.match(readFileSync(join(out, 'index.html'), 'utf8'), /data-built="/); assert.match(readFileSync(join(out, 'records.html'), 'utf8'), /id="checker-stale"/); assert.match(h, new RegExp(NOW.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
});

test('BNDP KPIs: dropped balls counted from Scheduler exceptions, unknown without records', async () => {
  const { applyBndp } = await import('../tools/build.mjs');
  const base = () => buildModel(fx('snapshot.json'), defs, fx('directory.json'), NOW);
  const m = applyBndp({ ...base(), commitments: { items: [{}, {}], exceptions: [{ level: 'action', kind: 'missed' }, { level: 'info', kind: 'not_automated' }] } });
  const k = (mm, id) => mm.functions.flatMap((f) => f.kpis).find((x) => x.id === id);
  assert.equal(k(m, 'bndp_dropped').value, 1); assert.equal(k(m, 'bndp_dropped').status, 'attention');
  assert.equal(k(m, 'bndp_not_automated').value, 1); assert.equal(k(m, 'bndp_due_14d').value, 2);
  const none = applyBndp(base());
  assert.equal(k(none, 'bndp_dropped').status, 'unknown');
});

test('for you: human-owned commitments appear there, agent-owned ones do not', async () => {
  const { build } = await import('../tools/build.mjs');
  const base = buildModel(fx('snapshot.json'), defs, fx('directory.json'), NOW);
  const out = mkdtempSync(join(tmpdir(), 'mca-'));
  build({ ...base, commitments: { from: NOW, to: NOW, items: [{ due_at: '2026-01-12T17:00:00Z', title: 'Owner step: branch protection', acting_owner: 'human:founder', responsibility_id: 'RR-CMT-006' }, { due_at: '2026-01-11T09:00:00Z', title: 'Agent task', acting_owner: 'agent:eng', responsibility_id: 'RR-CMT-002' }], exceptions: [] } }, out);
  const h = readFileSync(join(out, 'index.html'), 'utf8');
  const yours = section(h, 'waiting'); assert.match(yours, /Owner step: branch protection/); assert.doesNotMatch(yours, /Agent task/);
});

test('for you: one card per ask, answered cards greyed, GitHub requests not among them', async () => {
  const base = buildModel(fx('snapshot.json'), defs, fx('directory.json'), NOW);
  base.attention = [{ title: 'Decision: covered', source: 'envelope', message_id: 'EX-X-007', url: 'https://github.com/o/example-repo/issues/7#issuecomment-1', since: NOW }, { title: 'Agent question', url: 'https://github.com/o/x/issues/9', since: NOW }];
  base.asks = [{ id: 'RR-CMT-014', n: 3, kind: 'decision', question: 'Show it?', why: 'Blocks launch', recommendation: 'Yes, one entry', options: ['Yes', 'No'], primary: 'Yes', ref: 'EX-X-007', due_at: '2026-01-12T17:00:00Z' },
    { id: 'RR-CMT-007', n: 8, kind: 'task', question: 'Codex setup', why: 'Identity', options: ['Done'], closes: ['Done'], due_at: '2026-01-12T17:00:00Z', answered: { answer: 'Done', at: NOW } }];
  base.schedule = new Map([['RR-CMT-007', { kind: 'one_off' }]]);
  const out = mkdtempSync(join(tmpdir(), 'mcf-')); build(base, out);
  const h = readFileSync(join(out, 'index.html'), 'utf8');
  assert.equal(section(h, 'waiting').split('Saved answers')[0].match(/class="q"/g).length, 1); assert.match(h, /Show it\?/); assert.match(h, /class="btn pri" data-answer="Yes"/); assert.match(h, /data-answer="Discuss"/);
  const late = mkdtempSync(join(tmpdir(), 'mcf2-')); build({ ...base, asks: [{ ...base.asks[1], answered: { answer: 'Discuss', at: NOW } }] }, late); const lh = readFileSync(join(late, 'index.html'), 'utf8');
  assert.match(lh, /Saved: <b>Discuss<\/b>[^<]*[\s\S]{0,160}Still open: <span class="small">unknown whether this answer closes it/); assert.doesNotMatch(lh, /class="act ask done"/); assert.match(lh, /data-answer="Done"/);
  assert.match(h, /class="act ask done"/); assert.match(h, /Saved: <b>Done<\/b>/); assert.match(h, /We can&#39;t prove who answers here|We can't prove who answers here/); assert.doesNotMatch(h, /goes straight to the agents/);
  assert.doesNotMatch(h, /Decision: covered/); assert.match(h, /Agent question/);
});

test('answers endpoint: validates input and degrades to 503 without storage', async () => {
  const { validate, onRequestPost, onRequestGet } = await import('../functions/api/answers.js');
  assert.equal(validate({ id: 'RR-CMT-014', answer: 'Yes' }), null);
  assert.equal(validate({ id: 'x; drop', answer: 'Yes' }), 'id');
  assert.equal(validate({ id: 'RR-CMT-014', answer: '' }), 'answer');
  assert.equal(validate({ id: 'RR-CMT-014', answer: 'Yes', note: 'n'.repeat(2001) }), 'note');
  const req = (body, origin = 'https://mc.example') => new Request('https://mc.example/api/answers', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await onRequestPost({ request: req({ id: 'RR-CMT-014', answer: 'Yes' }), env: {} })).status, 503);
  const store = new Map(); const ANSWERS = { put: async (k, v) => store.set(k, v), get: async (k) => store.get(k), list: async () => ({ keys: [...store.keys()].map((name) => ({ name })), list_complete: true }) };
  assert.equal((await onRequestPost({ request: req({ id: 'RR-CMT-014', answer: 'Yes' }, 'https://evil.example'), env: { ANSWERS } })).status, 403);
  assert.equal((await onRequestPost({ request: req({ id: 'RR-CMT-014', answer: 'Yes', note: 'go', tapped_at: new Date().toISOString() }), env: { ANSWERS } })).status, 201);
  const got = await (await onRequestGet({ env: { ANSWERS } })).json();
  assert.equal(got.answers.length, 1); assert.equal(got.answers[0].answer, 'Yes'); assert.match(got.answers[0].identity, /not individually verified/);
});

test('idle KPI: agents and people shown separately, per owner', async () => {
  const { applyBndp, idleByOwner } = await import('../tools/build.mjs');
  const items = [
    { ready_at: '2026-01-10T09:00:00Z', state: 'scheduled', acting_owner: 'agent:eng' },
    { ready_at: '2026-01-10T10:00:00Z', state: 'due', acting_owner: 'agent:eng' },
    { ready_at: '2026-01-10T10:00:00Z', state: 'scheduled', acting_owner: 'human:founder' },
    { ready_at: '2026-01-10T10:00:00Z', state: 'blocked', acting_owner: 'agent:eng' },
    { ready_at: '2026-01-10T10:00:00Z', state: 'running', acting_owner: 'agent:eng' },
    { ready_at: '2026-01-11T10:00:00Z', state: 'scheduled', acting_owner: 'agent:eng' },
    { ready_at: '2026-01-10T11:30:00Z', state: 'scheduled', acting_owner: 'agent:eng' },
  ];
  assert.deepEqual(idleByOwner({ ready_open: items }, NOW).byOwner, { 'agent:eng': 2, 'human:founder': 1 }, 'ready 30 minutes ago is within the grace');
  const m = applyBndp({ ...buildModel(fx('snapshot.json'), defs, fx('directory.json'), NOW), commitments: { from: NOW, items: [], ready_open: items, exceptions: [] } });
  const k = m.functions.flatMap((f) => f.kpis).find((x) => x.id === 'bndp_idle');
  assert.equal(k.value, 2); assert.equal(k.status, 'attention');
  const p = m.functions.flatMap((f) => f.kpis).find((x) => x.id === 'bndp_waiting_person');
  assert.equal(p.value, 1); assert.equal(p.status, 'info');
  const calm = applyBndp({ ...buildModel(fx('snapshot.json'), defs, fx('directory.json'), NOW), commitments: { from: NOW, items: [], ready_open: items.slice(3), exceptions: [] } });
  assert.equal(calm.functions.flatMap((f) => f.kpis).find((x) => x.id === 'bndp_idle').status, 'ok');
  const out = mkdtempSync(join(tmpdir(), 'mci-'));
  build({ ...buildModel(fx('snapshot.json'), defs, fx('directory.json'), NOW), commitments: { from: NOW, to: NOW, items: [], ready_open: items, exceptions: [] } }, out);
  assert.match(line(section((readFileSync(join(out, 'index.html'), 'utf8') + readFileSync(join(out, 'records.html'), 'utf8')), 'ready')), /no named blocker: Engineer 2 Ready, waiting on a person: founder 1/);
});

test('idle: blocked without a named blocker (Connect unnamed_blocker) is idle, not a dropped ball', async () => {
  const { applyBndp, idleByOwner } = await import('../tools/build.mjs');
  const c = { from: NOW, items: [], ready_open: [{ ready_at: '2026-01-10T09:00:00Z', state: 'blocked', acting_owner: 'agent:eng' }], exceptions: [{ level: 'action', kind: 'unnamed_blocker', acting_owner: 'agent:eng', responsibility_id: 'RR-ENG-001' }] };
  assert.deepEqual(idleByOwner(c, NOW).byOwner, { 'agent:eng': 1 });
  const m = applyBndp({ ...buildModel(fx('snapshot.json'), defs, fx('directory.json'), NOW), commitments: c });
  const k = (id) => m.functions.flatMap((f) => f.kpis).find((x) => x.id === id).value;
  assert.equal(k('bndp_idle'), 1); assert.equal(k('bndp_dropped'), 0);
});

test('idle: an agent at its WIP cap is not idle; a missing ready time makes idle unknown, not 0', async () => {
  const { applyBndp, idleByOwner } = await import('../tools/build.mjs');
  const items = [{ ready_at: '2026-01-10T09:00:00Z', state: 'scheduled', acting_owner: 'agent:eng' }];
  assert.deepEqual(idleByOwner({ ready_open: items }, NOW, new Set(['agent:eng'])), { byOwner: {}, atCap: { 'agent:eng': 1 }, unknown: 0 });
  const base = buildModel(fx('snapshot.json'), defs, fx('directory.json'), NOW);
  const capped = { ...base, agents: base.agents.map((a) => (a.id === 'agent:eng' ? { ...a, wip: 2, wip_cap: 2 } : a)) };
  const k = (m, id) => m.functions.flatMap((f) => f.kpis).find((x) => x.id === id);
  assert.equal(k(applyBndp({ ...capped, commitments: { from: NOW, items: [], ready_open: items, exceptions: [] } }), 'bndp_idle').value, 0);
  const out = mkdtempSync(join(tmpdir(), 'mcc-'));
  build({ ...capped, commitments: { from: NOW, to: NOW, items: [], ready_open: items, exceptions: [] } }, out);
  assert.match((readFileSync(join(out, 'index.html'), 'utf8') + readFileSync(join(out, 'records.html'), 'utf8')), /Ready, owner already at their limit: Engineer 1/);
  const m = applyBndp({ ...base, commitments: { from: NOW, items: [], ready_open: [...items, { state: 'due', acting_owner: 'agent:eng' }], exceptions: [] } });
  assert.equal(k(m, 'bndp_idle').value, null); assert.equal(k(m, 'bndp_idle').status, 'unknown');
  assert.equal(k(m, 'bndp_waiting_person').status, 'unknown');
});

test('idle: unreadable, stale or snapshot-stale sources give unknown, never 0/ok', async () => {
  const { applyBndp } = await import('../tools/build.mjs');
  const base = buildModel(fx('snapshot.json'), defs, fx('directory.json'), NOW);
  const k = (m, id) => m.functions.flatMap((f) => f.kpis).find((x) => x.id === id);
  const ok = applyBndp({ ...base, commitments: { from: NOW, to: NOW, items: [], ready_open: [], exceptions: [] } });
  assert.equal(k(ok, 'bndp_idle').value, 0); assert.equal(k(ok, 'bndp_idle').status, 'ok');
  const cases = {
    unreadable: { ...base, commitments: { from: NOW, to: NOW, items: [], ready_open: [], exceptions: [{ level: 'action', kind: 'source_unreadable', detail: 'commitments file could not be read', responsibility_id: '-', acting_owner: '' }] } },
    stale_feed: { ...base, commitments: { from: '2026-01-10T10:00:00Z', to: NOW, items: [], ready_open: [], exceptions: [] } },
    no_from: { ...base, commitments: { items: [], ready_open: [], exceptions: [] } },
    no_list: { ...base, commitments: { from: NOW, to: NOW, items: [], exceptions: [] } },
    list_not_a_list: { ...base, commitments: { from: NOW, to: NOW, items: [], ready_open: {}, exceptions: [] } },
    unreadable_entry: { ...base, commitments: { from: NOW, to: NOW, items: [], ready_open: [null], exceptions: [] } },
    stale_snapshot: { ...base, fresh: false, commitments: { from: NOW, to: NOW, items: [], ready_open: [], exceptions: [] } },
  };
  for (const [name, m0] of Object.entries(cases)) {
    const m = applyBndp(m0);
    for (const id of ['bndp_idle', 'bndp_waiting_person']) { assert.equal(k(m, id).value, null, `${name} ${id}`); assert.equal(k(m, id).status, 'unknown', `${name} ${id}`); }
  }
});

test('idle reads ready_open, not the dated items; the page says unknown when the list is absent', () => {
  const base = buildModel(fx('snapshot.json'), defs, fx('directory.json'), NOW); const w = { ready_at: '2026-01-10T08:00:00Z', state: 'scheduled', acting_owner: 'agent:eng', due_at: '2030-01-01T09:00:00Z', title: 'Far work', responsibility_id: 'RR-ENG-001' };
  const page = (c) => { const out = mkdtempSync(join(tmpdir(), 'mcr-')); build({ ...base, commitments: { from: NOW, to: NOW, exceptions: [], ...c } }, out); return (readFileSync(join(out, 'index.html'), 'utf8') + readFileSync(join(out, 'records.html'), 'utf8')); };
  assert.match(page({ items: [], ready_open: [w] }), /no named blocker: Engineer 1/); assert.doesNotMatch(page({ items: [w], ready_open: [] }), /no named blocker: Engineer|which work is ready/);
  for (const ready_open of [undefined, null, {}]) assert.match(page({ items: [w], ready_open }), /We could not read which work is ready/);
});

test('lazy-answer defects: counted per agent and in Quality for 7 days, only from directory authors, unknown when stale or without a directory', () => {
  const snap = structuredClone(fx('snapshot.json'));
  snap.repos[0].comments.push(
    { id: 901, issue_number: 1, html_url: 'u', created_at: '2026-01-09T00:00:00Z', user: { login: 'owner', id: 9 }, body: 'Deferred to the human.\n### Defect LAZY-ANSWER agent:eng\n' },
    { id: 902, issue_number: 1, html_url: 'u', created_at: '2026-01-01T00:00:00Z', user: { login: 'owner', id: 9 }, body: '### Defect LAZY-ANSWER agent:eng' },
    { id: 903, issue_number: 1, html_url: 'u', created_at: '2026-01-09T00:00:00Z', user: { login: 'owner', id: 9 }, body: 'quoted: `### Defect LAZY-ANSWER agent:arch` is not a defect line' },
    { id: 904, issue_number: 1, html_url: 'u', created_at: '2026-01-09T00:00:00Z', user: { login: 'stranger', id: 777 }, body: '### Defect LAZY-ANSWER agent:arch' });
  const m = buildModel(snap, defs, fx('directory.json'), NOW);
  const k = m.functions.find((f) => f.id === 'quality').kpis.find((x) => x.id === 'lazy_answers_7d');
  assert.equal(k.value, 1); assert.equal(k.status, 'attention');
  assert.equal(m.agents.find((a) => a.id === 'agent:eng').lazy, 1);
  assert.equal(m.agents.find((a) => a.id === 'agent:arch').lazy, 0);
  const stale = buildModel({ ...snap, observed_at: '2026-01-10T09:00:00Z' }, defs, fx('directory.json'), NOW);
  assert.equal(stale.agents.find((a) => a.id === 'agent:eng').lazy, null);
  const noDir = buildModel(snap, defs, null, NOW);
  assert.equal(noDir.functions.find((f) => f.id === 'quality').kpis.find((x) => x.id === 'lazy_answers_7d').status, 'unknown');
  const out = mkdtempSync(join(tmpdir(), 'mcl-'));
  build(m, out);
  assert.match((readFileSync(join(out, 'index.html'), 'utf8') + readFileSync(join(out, 'records.html'), 'utf8')), /Answers that needed a lookup first, 7 days/);
});

test('lazy-answer defects: directory and comment ids match as strings, as in status.mjs', () => {
  const snap = structuredClone(fx('snapshot.json'));
  snap.repos[0].comments.push({ id: 905, issue_number: 1, html_url: 'u', created_at: '2026-01-09T00:00:00Z', user: { login: 'owner', id: '9' }, body: '### Defect LAZY-ANSWER agent:eng' });
  const dir = structuredClone(fx('directory.json'));
  const m = buildModel(snap, defs, dir, NOW);
  assert.equal(m.agents.find((a) => a.id === 'agent:eng').lazy, 1);
  for (const p of dir.principals) for (const t of p.transports || []) t.user_id = String(t.user_id);
  snap.repos[0].comments.at(-1).user.id = 9;
  assert.equal(buildModel(snap, defs, dir, NOW).agents.find((a) => a.id === 'agent:eng').lazy, 1);
});

test('idle: an entry in a state nobody can read makes idle unknown; every known state does not', async () => {
  const { idleByOwner } = await import('../tools/build.mjs'); const n = (state) => idleByOwner({ ready_open: [{ ready_at: '2026-01-10T08:00:00Z', state, acting_owner: 'agent:eng' }] }, NOW).unknown;
  for (const s of [undefined, null, '', 'Scheduled', 'ready', 7, {}]) assert.equal(n(s), 1, JSON.stringify(s));
  for (const s of ['scheduled', 'due', 'running', 'blocked', 'awaiting_authority', 'completed', 'missed', 'cancelled', 'unknown', 'superseded']) assert.equal(n(s), 0, s);
});

test('ideas are counted only in the backlog the configuration names; without one the count is unknown', () => {
  const j = (f) => JSON.parse(readFileSync(new URL('../' + f, import.meta.url), 'utf8')); const snap = j('fixtures/snapshot.json'), fns = j('kpis/functions.example.json'), dir = j('fixtures/directory.json');
  const idea = (repo, issue_number) => ({ issue_number, created_at: '2026-01-10T11:00:00Z', user: { login: 'x', id: 1 }, body: '### Idea `IDEA-X-1`' });
  const R = snap.repos[0].name; const withIdeas = (ideas) => ({ ...snap, ...(ideas ? { ideas } : {}), repos: [{ ...snap.repos[0], comments: [...(snap.repos[0].comments || []), idea(R, 902), idea(R, 903)] }, ...snap.repos.slice(1)] });
  const value = (s) => buildModel(s, fns, dir, '2026-01-10T12:00:00Z').functions.flatMap((f) => f.kpis).find((k) => k.id === 'ideas_logged').value;
  assert.equal(value(withIdeas({ repo: R, issue: 902 })), 1); assert.equal(value(withIdeas({ repo: R, issue: 903 })), 1);
  for (const bad of [undefined, null, {}, { repo: R }, { repo: R, issue: '902' }, { repo: 5, issue: 902 }]) assert.equal(value(withIdeas(bad)), null, JSON.stringify(bad));
});
