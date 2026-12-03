import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, utimesSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtempSync } from '../tools/temp.mjs';
import { problems, row, line, open } from './pages.mjs';

const NOW = '2026-01-10T12:00:00Z'; const mc = new URL('..', import.meta.url).pathname;
/** The list page as the command line builds it, with a health folder or without. */
function page(health) {
  const out = mkdtempSync(join(tmpdir(), 'mch-'));
  execFileSync(process.execPath, ['tools/build.mjs', '--snapshot', 'fixtures/snapshot.json', '--directory', 'fixtures/directory.json', '--kpis', 'kpis/functions.example.json', '--now', NOW, '--out', out, ...(health ? ['--health', health] : [])], { cwd: mc, stdio: 'pipe' });
  return readFileSync(join(out, 'index.html'), 'utf8');
}
/** A health folder: readings written this many minutes before NOW (none when null), and an ALERT line when given. */
function folder(minutes, alert) {
  const d = mkdtempSync(join(tmpdir(), 'mchd-'));
  if (minutes !== null) { const f = join(d, 'readings.log'); writeFileSync(f, '1767960000 150 1\n'); const t = new Date(Date.parse(NOW) - minutes * 60e3); utimesSync(f, t, t); }
  if (alert !== undefined) writeFileSync(join(d, 'ALERT'), alert);
  return d;
}
const machine = (h) => problems(h).filter((p) => /This Mac/.test(p)).map((p) => line(open(p)));

test('without --health the pages are the same as before, and say nothing about the machine', () => { const h = page(); assert.doesNotMatch(h, /This Mac/); assert.equal(h, page()); });
test('healthy: fresh readings and no alert add nothing', () => { assert.equal(page(folder(1)), page()); assert.equal(page(folder(1, '')), page()); assert.equal(page(folder(1, '\n')), page()); });
test('a disk alert is the first problem, in plain words, with its time; the raw line only in Details', () => {
  const h = page(folder(1, '2026-01-10T11:40:00Z disk 72 GB free; falling: 50 GB in about 90 min\n')); const first = problems(h)[0];
  assert.equal(line(open(first)), 'This Mac is short of disk space Since 11:40 today.'); assert.match(first, /The alert says: disk 72 GB free; falling: 50 GB in about 90 min/);
  assert.equal(Number(row(h, 'problems').claim.count), Number(row(page(), 'problems').claim.count) + 1);
  assert.deepEqual(machine(page(folder(1, '2026-01-10T11:40:00Z disk unreadable'))), ["This Mac's free disk space cannot be read Since 11:40 today."]);
});
test('a memory alert, alone or with the disk', () => {
  assert.deepEqual(machine(page(folder(1, '2026-01-09T23:05:00Z ; memory pressure critical'))), ['This Mac is short of memory Since 23:05 Fri 9 Jan.']);
  assert.deepEqual(machine(page(folder(1, '2026-01-10T11:40:00Z disk 70 GB free; memory pressure critical'))), ['This Mac is short of disk space and memory Since 11:40 today.']);
});
test('readings older than 10 minutes: the health check has stopped; 10 minutes is still current', () => {
  assert.deepEqual(machine(page(folder(25))), ["This Mac's health check has stopped No reading since 11:35 today."]); assert.deepEqual(machine(page(folder(10))), []);
  assert.deepEqual(machine(page(folder(25, '2026-01-10T11:30:00Z memory pressure critical'))), ['This Mac is short of memory Since 11:30 today.', "This Mac's health check has stopped No reading since 11:35 today."]);
});
test('no readings at all, or no folder: the health check has stopped', () => {
  assert.deepEqual(machine(page(folder(null))), ["This Mac's health check has stopped There are no readings."]);
  assert.deepEqual(machine(page(join(folder(null), 'not-there'))), ["This Mac's health check has stopped There are no readings."]);
});
test('alert text we do not know is shown as text, escaped, never as markup', () => {
  const h = page(folder(1, '2026-01-10T11:40:00Z <img src=x onerror=alert(1)><script>x</script>&"‮')); const p = problems(h)[0];
  assert.match(p, /This Mac has a health alert/); assert.match(p, /It says: &lt;img src=x onerror=alert\(1\)&gt;&lt;script&gt;x&lt;\/script&gt;&amp;&quot;\./); assert.doesNotMatch(p, /<img|<script|‮/);
  assert.match(line(open(problems(page(folder(1, 'something odd')))[0])), /This Mac has a health alert .* It says: something odd\./);
});
