// Mission Control builder. Writes the list (index.html), Records, and their one stylesheet and script.
//   node tools/build.mjs --snapshot SNAPSHOT.json --directory DIRECTORY.json --out DIR [--now ISO] [--health DIR]
// Read-only except the cards, whose answer buttons post to /api/answers (same origin, behind the site gate).
// No external requests. Message bodies never appear. The look is chat's: chat/lib/look.css and theme.js, served beside this.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { buildModel } from './model.mjs';
import { applyBndp } from './records.mjs';
import { indexPage, recordsPage } from './page.mjs';
import { answerClient } from './answers-client.mjs';
import { calmClient } from './calm-client.mjs';
import { pageClient } from './page-client.mjs';
import { readHealth } from './health.mjs';
export { applyBndp, idleByOwner, IDLE_GRACE_MS } from './records.mjs';

const ANSWER_JS = `(${answerClient})({document:document,fetch:function(u,o){return fetch(u,o)},setTimeout:function(f,n){return setTimeout(f,n)},clearTimeout:function(t){clearTimeout(t)},now:function(){return Date.now()},crypto:crypto,storage:{getItem:function(k){return sessionStorage.getItem(k)},setItem:function(k,v){sessionStorage.setItem(k,v)},removeItem:function(k){sessionStorage.removeItem(k)}},onShow:function(f){addEventListener('pageshow',f)},AbortController:AbortController,navigator:navigator});`;
const CALM_JS = `['waiting','problems','roadmap','records'].forEach(function(k){(${calmClient})({builtAt:document.body.dataset[k],limitMinutes:Number(document.body.dataset.limit)||0,now:function(){return Date.now()},all:function(s){return document.querySelectorAll('[data-src="'+k+'"] '+s)},on:function(t,f){(t==='visibilitychange'?document:window).addEventListener(t,f)},setInterval:function(f,n){setInterval(f,n)}})});`;
const PAGE_JS = `(${pageClient})({document:document,look:window.look,now:function(){return Date.now()},setInterval:function(f,n){setInterval(f,n)},hash:function(){return location.hash},onHash:function(f){addEventListener('hashchange',f)},watch:function(els,f){var m=new MutationObserver(f);els.forEach(function(e){m.observe(e,{attributes:true,attributeFilter:['data-sent']})})},onSize:function(els,f){addEventListener('resize',f);addEventListener('hashchange',f);if(window.ResizeObserver){var o=new ResizeObserver(f);els.forEach(function(e){o.observe(e);Array.prototype.forEach.call(e.children,function(c){o.observe(c)})})}}});`;

export function build(model, out) {
  applyBndp(model);
  mkdirSync(out, { recursive: true });
  const pages = { 'index.html': indexPage(model), 'records.html': recordsPage(model), 'mc.css': readFileSync(new URL('./mc.css', import.meta.url), 'utf8') };
  pages['mc.js'] = `'use strict';\n${CALM_JS}\n${PAGE_JS}\nif (document.getElementById('sendstate')) ${ANSWER_JS}\n`;
  for (const [f, text] of Object.entries(pages)) writeFileSync(join(out, f), text);
  // Every file these pages need, with its hash, for the read-back after a deploy: an old or missing script must not pass for the new one.
  const sha = (b) => createHash('sha256').update(b).digest('hex'); const lib = new URL('../../chat/lib/', import.meta.url); const look = ['look.css', 'theme.js', ...readdirSync(new URL('fonts/', lib)).map((f) => `fonts/${f}`)];
  writeFileSync(join(out, 'build-files.json'), `${JSON.stringify({ ...Object.fromEntries(Object.entries(pages).map(([f, text]) => [f, sha(text)])), ...Object.fromEntries(look.map((f) => [`chat/lib/${f}`, sha(readFileSync(new URL(f, lib)))])) }, null, 1)}\n`);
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
  if (arg('responsibilities')) { try { const r = JSON.parse(readFileSync(arg('responsibilities'), 'utf8')); const list = Array.isArray(r) ? r : r.responsibilities; model.schedule = new Map(list.map((x) => [x.id, x.rule])); model.plainTitles = new Map(list.filter((x) => typeof x.plain_title === 'string' && x.plain_title.trim()).map((x) => [x.id, x.plain_title])); model.titles = new Map(list.filter((x) => typeof (x.plain_title || x.title) === 'string').map((x) => [x.id, x.plain_title || x.title])); } catch { model.schedule = null; } }
  // The machine's health folder (an ALERT line and readings.log); without it Problems says nothing about the machine.
  if (arg('health')) model.health = readHealth(arg('health'));
  if (arg('asks')) { try { model.asks = JSON.parse(readFileSync(arg('asks'), 'utf8')); } catch { model.asks = null; } }
  build(model, arg('out'));
  console.log(JSON.stringify({ fresh: model.fresh, kpis: model.totals, attention: model.attention ? model.attention.length : null, agents: model.agents.length }));
}
