import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderMarkdown, previewText, escapeHtml } from '../lib/markdown.js';

const TAGS = /<\/?([a-z0-9]+)/gi;
const allowedOnly = (html) => [...html.matchAll(TAGS)].every((m) => ['p', 'br', 'strong', 'em', 'code', 'pre', 'ol', 'ul', 'li', 'a'].includes(m[1].toLowerCase()));

test('safe subset renders', () => {
  assert.equal(renderMarkdown('Hello **bold** and *it* and _it_ and `x<y`'), '<p>Hello <strong>bold</strong> and <em>it</em> and <em>it</em> and <code>x&lt;y</code></p>');
  assert.equal(renderMarkdown('a\nb\n\nc'), '<p>a<br>b</p><p>c</p>');
  assert.equal(renderMarkdown('```\n<b>x</b>\n```'), '<pre><code>&lt;b&gt;x&lt;/b&gt;</code></pre>');
  assert.equal(renderMarkdown('[site](https://example.com/a?b=1&c=2)'), '<p><a href="https://example.com/a?b=1&amp;c=2" target="_blank" rel="noopener noreferrer">site</a></p>');
  assert.equal(renderMarkdown('see https://example.com/x.'), '<p>see <a href="https://example.com/x" target="_blank" rel="noopener noreferrer">https://example.com/x</a>.</p>');
});

test('XSS attempts are inert', () => {
  const attacks = [
    '<img src=x onerror=alert(1)>', '<script>alert(1)</script>', '[x](javascript:alert(1))', '[x](JaVaScRiPt:alert(1))',
    '[x](data:text/html;base64,PHNjcmlwdD4=)', '[x](https://ok.example" onmouseover="alert(1))', '[x](vbscript:msgbox)',
    '<a href="javascript:alert(1)">x</a>', '`<svg onload=alert(1)>`', '**<iframe src=//evil>**', '[<img src=x onerror=1>](https://a.example)',
    '&lt;script&gt;', '\u0000 0\u0000 <b>', '<style>*{}</style>', 'https://a.example/"><script>alert(1)</script>',
  ];
  for (const a of attacks) {
    const html = renderMarkdown(a);
    assert.ok(allowedOnly(html), `${a} -> ${html}`);
    assert.doesNotMatch(html, /href="(?!https?:\/\/)/i, a);
    assert.doesNotMatch(html, /<a [^>]*href="[^"]*"[^>]*\son\w+=/i, a);
    assert.doesNotMatch(html, /<(script|img|iframe|svg|style)/i, a);
  }
});

test('envelope blocks are hidden from display and previews', () => {
  const body = 'Short answer.\n\n<!-- connect-envelope v0.1 -->\n```json\n{"x":"<b>"}\n```';
  assert.equal(renderMarkdown(body), '<p>Short answer.</p>');
  assert.equal(previewText(body), 'Short answer.');
  assert.equal(previewText('**a** [b](https://x.example) ' + 'z'.repeat(200), 20).length, 20);
  assert.equal(escapeHtml(`<>"'&`), '&lt;&gt;&quot;&#39;&amp;');
});
