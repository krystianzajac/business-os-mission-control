// Phone layout check in a real browser: no page may scroll sideways and no date may break across lines at 320 to 1280px,
// no page raises a script error, the theme button really changes the theme, arming Done moves no button, every control is at least 44px tall, a closed line has its due words under the question up to 760px and at the right above, and tables stack into rows (cells and rows) up to 760px and not above.
//   MC_BROWSER=/path/to/chrome-headless-shell npm run check:layout [-- BUILT_DIR]
// Without BUILT_DIR it builds hostile fixtures (long words, every section, every state). No browser means exit 1, never a pass.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { mkdtempSync } from './temp.mjs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from './build.mjs';
import { buildModel } from './model.mjs';

const WIDTHS = [320, 360, 390, 430, 641, 760, 761, 1024, 1280];
const browser = process.env.MC_BROWSER;
if (!browser) { console.error('layout check not run: set MC_BROWSER to a headless Chromium'); process.exit(1); }

function hostile() {
  const here = new URL('..', import.meta.url).pathname;
  const fx = (f) => JSON.parse(readFileSync(join(here, 'fixtures', f), 'utf8'));
  const defs = JSON.parse(readFileSync(join(here, 'kpis/functions.example.json'), 'utf8'));
  const now = '2026-01-10T12:00:00Z', long = 'completed_without_evidence_'.repeat(5);
  const dirs = [];
  for (const [snap, name] of [['snapshot.json', 'full'], ['empty.json', 'empty']]) {
    const m = buildModel(fx(snap), defs, fx('directory.json'), now), out = join(mkdtempSync(join(tmpdir(), 'mcl-')), name);
    const ask = (n, o) => ({ n, id: long, kind: 'decision', question: long, why: long, recommendation: long, options: ['Yes', 'Done', long], due_at: now, link: 'https://example.com/', ...o });
    if (name === 'full') Object.assign(m, {
      asks: [ask(1), ask(2, { kind: 'task' }), ask(3, { answered: { answer: long, note: long, at: now } }), ask(4, { question: 'Is this a question of ordinary words, long enough to need more than one line beside its due date?', due_at: '2026-01-11T17:00:00Z' })],
      commitments: { from: now, to: '2026-01-24T12:00:00Z', items: [{ title: long, due_at: now, acting_owner: 'human:founder', responsibility_id: long }, { title: 'Short', due_at: now, acting_owner: `agent:${long}`, responsibility_id: 'r' }],
        exceptions: [{ level: 'action', kind: long, detail: long, responsibility_id: long, acting_owner: `agent:${long}` }] },
      roadmap: { views: { pm: { now: ['a b c d e', 'a b c d e f g h', long].map((title) => ({ title, status: 'in_progress', owner: 'agent:engineering-lead', forecast: '2026-12-04' })) } }, exceptions: [{ level: 'action', kind: long, id: long }] } });
    build(m, out); dirs.push(out);
  }
  return dirs;
}

// Runs in the page: opens every disclosure and fills status lines, then records what it measured in the DOM.
const PROBE = `var mcErr=[];addEventListener('error',function(e){mcErr.push(e.message)});addEventListener('unhandledrejection',function(e){mcErr.push(String(e.reason))});addEventListener('load',function(){document.querySelectorAll('details').forEach(function(d){d.open=true});document.querySelectorAll('.st').forEach(function(s){if(!s.textContent)s.textContent='x'.repeat(200)});
var c=document.documentElement.clientWidth,r={width:innerWidth,scroll:document.documentElement.scrollWidth,client:c,wide:[],broken:[],moved:0,armed:0,small:[],cells:0,unstacked:0,lines:0,badlines:[]};document.querySelectorAll('td,tbody tr').forEach(function(t){r.cells++;if(getComputedStyle(t).display!=='block')r.unstacked++});
document.querySelectorAll('body *').forEach(function(e){var b=e.getBoundingClientRect();if(b.right>c+.5&&getComputedStyle(e).position!=='absolute'&&r.wide.length<5)r.wide.push(e.tagName+' '+Math.round(b.right)+' '+e.textContent.slice(0,40))});
var w=document.createTreeWalker(document.body,4),n,x,m;while(n=w.nextNode()){if(/SCRIPT|STYLE/.test(n.parentElement.tagName))continue;x=/\\d{4}-\\d\\d-\\d\\d(T[\\d:]+Z)?/g;while(m=x.exec(n.data)){var g=document.createRange();g.setStart(n,m.index);g.setEnd(n,m.index+m[0].length);var t={};[].forEach.call(g.getClientRects(),function(q){t[Math.round(q.top)]=1});if(Object.keys(t).length>1&&r.broken.length<5)r.broken.push(n.data.trim().slice(0,60))}}
document.querySelectorAll('a,button,summary,textarea').forEach(function(e){if(e.className==='skip')return;var b=e.getBoundingClientRect();if(b.width&&b.height<43.5&&r.small.length<6)r.small.push(e.tagName+' '+Math.round(b.height)+' '+e.textContent.slice(0,24))});
document.querySelectorAll('details.one>summary').forEach(function(e){r.lines++;var q=e.children[0].getBoundingClientRect(),d=e.children[1].getBoundingClientRect(),k=getComputedStyle(e),w=e.clientWidth-parseFloat(k.paddingLeft)-parseFloat(k.paddingRight);
var good=innerWidth<=760?(d.top>=q.bottom-1&&Math.abs(q.width-w)<2&&Math.abs(d.width-w)<2):(d.left>=q.right&&Math.abs(d.right-(e.getBoundingClientRect().left+parseFloat(k.paddingLeft)+w))<2&&d.top<q.bottom);if(!good&&r.badlines.length<4)r.badlines.push([q.left,q.top,q.width,d.left,d.top,d.width].map(Math.round).join())});
var bx=function(){return [].map.call(document.querySelectorAll('.opts button'),function(b){var q=b.getBoundingClientRect();return [q.left,q.top,q.width,q.height].join()})};
document.querySelectorAll('.opts button[data-answer="Done"]').forEach(function(b){var was=bx();var lab=function(){return [].map.call(b.children,function(s){var q=s.getBoundingClientRect();return getComputedStyle(s).visibility+q.left+','+q.top+(q.width>0)}).join('|')},l0=lab();b.click();r.armed++;var l1=lab(),v=function(l){return l.split('|').map(function(x){return x.slice(0,3)}).join()};var c=[].map.call(b.children,function(s){var q=s.getBoundingClientRect();return [q.left+q.width/2,q.top+q.height/2]});if(c.length!==2||Math.abs(c[0][0]-c[1][0])>1||Math.abs(c[0][1]-c[1][1])>1)r.moved++;if(b.children.length!==2||v(l0)!=='vis,hid'||v(l1)!=='hid,vis')r.moved++;if(bx().join(';')!==was.join(';'))r.moved++});
var tb=document.getElementById('themebtn'),seen=[];if(tb)for(var k=0;k<3;k++){seen.push(tb.textContent+'|'+(document.documentElement.dataset.theme||'system'));tb.click()}r.theme=seen.join(' ');r.errors=mcErr.slice(0,3);r.pad=parseFloat(getComputedStyle(document.body).paddingBottom);
var s=document.createElement('meta');s.id='mc-probe';s.setAttribute('content',encodeURIComponent(JSON.stringify(r)));document.head.appendChild(s)});`;

const pages = (process.argv[2] ? [process.argv[2]] : hostile()).flatMap((d) => readdirSync(d, { recursive: true }).filter((f) => /^(index|f\/.*)\.html$|^f\/.+\/index\.html$/.test(f)).map((f) => [d, f]));
if (!pages.length) { console.error('layout check not run: no pages found'); process.exit(1); }
const tmp = mkdtempSync(join(tmpdir(), 'mcl-probe-'));
let bad = 0;
const seen = {}; let armed = 0; const lines = {};
// Asynchronous, so a signal is handled while the browser runs; the browser ends with the check.
const exec = promisify(execFile); let child; process.on('exit', () => { if (child) child.kill('SIGKILL'); });
for (const [n, [d, f]] of pages.entries()) for (const width of WIDTHS) {
  const file = join(tmp, `${n}.html`);
  writeFileSync(file, readFileSync(join(d, f), 'utf8').replace('</head>', () => `<script>${PROBE}</script></head>`));
  const run = exec(browser, ['--headless', '--disable-gpu', `--window-size=${width},900`, '--dump-dom', pathToFileURL(file).href], { encoding: 'utf8', maxBuffer: 1e8, timeout: 60000 });
  child = run.child; const { stdout: dom } = await run; child = null;
  const m = dom.match(/id="mc-probe" content="([^"]+)"/);
  const r = m ? JSON.parse(decodeURIComponent(m[1])) : null;
  const stacked = r && r.unstacked === (width <= 760 ? 0 : r.cells);
  const ok = r && r.width === width && stacked && r.scroll <= r.client && !r.wide.length && !r.broken.length && !r.moved && !r.badlines.length && !r.small.length && !r.errors.length && r.pad >= 90 && r.theme === 'Theme: System|system Theme: Light|light Theme: Dark|dark';
  if (r) armed += r.armed; if (r) lines[width] = (lines[width] || 0) + r.lines;
  if (r) seen[width] = (seen[width] || 0) + r.cells;
  if (!ok) bad++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${width}px ${d.split('/').pop()}/${f} ${r ? JSON.stringify(r) : 'no measurement'}`);
}
if (WIDTHS.some((w) => !seen[w])) { console.error('layout check not run: no table cells measured'); process.exit(1); }
if (!process.argv[2] && !armed) { console.error('layout check not run: no Done button was armed'); process.exit(1); }
if (!process.argv[2] && WIDTHS.some((w) => !lines[w])) { console.error('layout check not run: no closed line measured'); process.exit(1); }
console.log(`${pages.length * WIDTHS.length - bad} of ${pages.length * WIDTHS.length} page measurements pass (${pages.length} pages at ${WIDTHS.join(', ')}px)`);
process.exit(bad ? 1 : 0);
