import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { mkdtempSync } from '../tools/temp.mjs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildModel } from '../tools/model.mjs';
import { build } from '../tools/build.mjs';

const NOW = '2026-01-10T12:00:00Z';
const fx = (f) => JSON.parse(readFileSync(new URL(`../fixtures/${f}`, import.meta.url), 'utf8'));
const defs = JSON.parse(readFileSync(new URL('../kpis/functions.example.json', import.meta.url), 'utf8'));
const BAD = ['javascript:window.x=1', ' javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'java\nscript:alert(1)', 'data:text/html,x', 'vbscript:x', 'http://example.com/', 'https:example.com/', ' https://example.com/', 'https:/example.com/', '//example.com/', '/relative', 'blob:https://example.com/x', 'https://user:pw@example.com/', 'file:///etc/passwd', '', null, undefined, 5, {}, ['https://example.com/']];

test('every link built from data is https or plain text, on every page', () => {
  for (const url of [...BAD, 'https://example.com/ok']) {
    const m = buildModel(fx('snapshot.json'), defs, fx('directory.json'), NOW);
    m.attention = [{ title: 'RAISED', url, since: NOW }];
    for (const x of m.agents) x.tasks = [];
    m.agents[0].tasks = Array.from({ length: 9 }, (_, n) => ({ kind: 'issue', title: `TASK${n}`, url }));
    m.functions[0].owner = m.agents[0].id;
    m.asks = [{ n: 1, id: 'RR-CMT-001', kind: 'task', question: 'ASK', options: [], due_at: NOW, link: url }];
    const out = mkdtempSync(join(tmpdir(), 'mcl-')); build(m, out);
    const hrefs = readdirSync(out, { recursive: true }).filter((f) => String(f).endsWith('.html'))
      .flatMap((f) => [...readFileSync(join(out, f), 'utf8').matchAll(/<a\b[^>]*\bhref="([^"]*)"/g)].map((x) => x[1]));
    const own = /^#(main|for-you|problems|next|more)$|^(\.\.\/\.\.\/)?(index\.html(#[a-z-]+)?|f\/[a-z]+\/index\.html)$/;
    const external = hrefs.filter((h) => !own.test(h));
    if (url === 'https://example.com/ok') { assert.ok(external.length >= 3); assert.deepEqual([...new Set(external)], [url]); }
    else assert.deepEqual(external, [], String(url));
    const home = readFileSync(join(out, 'index.html'), 'utf8');
    for (const t of ['RAISED', 'ASK', 'TASK0']) assert.match(home, new RegExp(t));
  }
});
