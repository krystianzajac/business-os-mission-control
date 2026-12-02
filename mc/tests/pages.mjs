// What the page tests share: build the pages, and read one view, one row or the words out of them.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync } from '../tools/temp.mjs';
import { build } from '../tools/build.mjs';

/** Every file the build writes, by name. */
export function files(m) { const out = mkdtempSync(join(tmpdir(), 'mcp-')); build(m, out); return Object.fromEntries(readdirSync(out, { recursive: true }).filter((f) => /\.\w+$/.test(String(f))).map((f) => [String(f), readFileSync(join(out, String(f)), 'utf8')])); }
/** Both pages in one string, Records last. */
export const both = (m) => { const f = files(m); return f['index.html'] + f['records.html']; };
/** One opened item, or one part of Records. */
export function section(h, id) { const i = h.search(new RegExp(`<section[^>]* id="${id}"`)); if (i < 0) throw new Error(`no section ${id}`); return h.slice(i, h.indexOf('</section>', i)); }
/** The cards, each with its address, what it says and its answers. */
export const cards = (h) => [...h.matchAll(/<section class="view" id="(card-[^"]*)"[\s\S]*?<\/section>/g)].map((m) => ({ id: m[1], html: m[0] }));
/** One row of the list: the variant that claims, and the one shown until the browser has proved its age. */
export function row(h, id) { const all = [...h.matchAll(new RegExp(`<a class="row([^"]*)" href="#${id}"([^>]*)>([\\s\\S]*?)</a>`, 'g'))].slice(0, 2).map((m) => ({ cls: m[1], hidden: / hidden/.test(m[2]), mark: (m[3].match(/class="mark (\w+)"/) || [])[1], count: (m[3].match(/class="mark \w+"[^>]*><b>([^<]*)/) || [])[1], words: text(m[3]) })); return all.find((x) => /calm(?!wait)/.test(x.cls)) ? { claim: all.find((x) => /calm(?!wait)/.test(x.cls)), wait: all.find((x) => /calmwait/.test(x.cls)) } : { claim: all[0], wait: null }; }
export const text = (h) => String(h).replace(/<script[\s\S]*?<\/script>|<head>[\s\S]*?<\/head>/g, '').replace(/<[^>]*>/g, '\n').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
export const line = (h) => text(h).replace(/\s+/g, ' ').trim();
/** What is visible before anything is opened. */
export const open = (s) => s.replace(/<details[\s\S]*?<\/details>/g, '');
/** The problems listed, each as its markup. */
export const problems = (h) => [...section(h, 'problems').matchAll(/<li class="it"[\s\S]*?<\/li>/g)].map((m) => m[0]);
