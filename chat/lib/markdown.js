// Safe Markdown subset for untrusted agent text. Everything is escaped first; only tags built
// here are emitted: p, br, strong, em, code, pre, ol, ul, li, a (http/https only, rel=noopener noreferrer).
import { stripStructured } from './envelope.js';

export const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function inline(raw) {
  const slots = [];
  const keep = (html) => `\u0000${slots.push(html) - 1}\u0000`;
  let s = escapeHtml(raw.replace(/\u0000/g, ''));
  s = s.replace(/`([^`\n]+)`/g, (_, c) => keep(`<code>${c}</code>`));
  const link = (text, url) => /^https?:\/\/[^\s]+$/i.test(url) ? keep(`<a href="${url}" target="_blank" rel="noopener noreferrer">${text}</a>`) : null;
  s = s.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (m, t, u) => link(t, u) ?? m);
  s = s.replace(/\bhttps?:\/\/[^\s<\u0000]+[^\s<\u0000.,;:!?)]/gi, (u) => link(u, u));
  s = s.replace(/\*\*(?=\S)([^*]+?)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^\w*])\*(?=\S)([^*\n]+?)\*(?!\w)/g, '$1<em>$2</em>');
  s = s.replace(/(^|[^\w])_(?=\S)([^_\n]+?)_(?!\w)/g, '$1<em>$2</em>');
  s = s.replace(/\n/g, '<br>');
  for (let i = 0; i < 3 && s.includes('\u0000'); i++) s = s.replace(/\u0000(\d+)\u0000/g, (_, n) => slots[+n]);
  return s;
}

// A list line: "1. text", "2) text", "- text", "* text" or "+ text" (up to three leading spaces).
const LIST_LINE = /^ {0,3}(?:(\d{1,4})[.)]|[-*+])[ \t]+(\S.*)$/;

/**
 * Display blocks in order: { type: 'pre', code }, { type: 'p', text } or
 * { type: 'list', ordered, items: [{ num, text }] }.
 */
export function blocks(markdown) {
  const { text } = stripStructured(markdown);
  const out = [];
  text.replace(/\r\n/g, '\n').split(/^```[^\n]*\n?/m).forEach((part, i) => {
    if (i % 2 === 1) { out.push({ type: 'pre', code: part.replace(/\n$/, '') }); return; }
    for (const para of part.split(/\n\s*\n/)) {
      if (!para.trim()) continue;
      let lines = []; let list = null;
      const flushP = () => { if (lines.length) out.push({ type: 'p', text: lines.join('\n').trim() }); lines = []; };
      const flushL = () => { if (list) out.push(list); list = null; };
      for (const line of para.replace(/^\s*\n|\s+$/g, '').split('\n')) {
        const m = line.match(LIST_LINE);
        if (!m) { flushL(); lines.push(line); continue; }
        flushP();
        const ordered = m[1] !== undefined;
        if (!list || list.ordered !== ordered) { flushL(); list = { type: 'list', ordered, items: [] }; }
        list.items.push({ num: ordered ? Number(m[1]) : null, text: m[2].trim() });
      }
      flushP(); flushL();
    }
  });
  return out;
}

/** Render display text (structured blocks already stripped or not) to safe HTML. */
export function renderMarkdown(markdown) {
  return blocks(markdown).map((b) => {
    if (b.type === 'pre') return `<pre><code>${escapeHtml(b.code)}</code></pre>`;
    if (b.type === 'p') return `<p>${inline(b.text)}</p>`;
    const tag = b.ordered ? 'ol' : 'ul';
    return `<${tag}>${b.items.map((it) => `<li${it.num !== null ? ` value="${it.num}"` : ''}>${inline(it.text)}</li>`).join('')}</${tag}>`;
  }).join('');
}

/** Plain one-line preview for lists and quotes. */
export function previewText(markdown, max = 90) {
  const t = stripStructured(markdown).text.replace(/```[\s\S]*?(```|$)/g, ' [code] ').replace(/[*_`]/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}
