// A long press on a message: the gesture played with a clock the test turns, the menu's place on the screen, its keys, and how the page uses them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPress, place, nextIndex, HOLD_MS, SLOP_PX, GUARD_MS } from '../lib/press.js';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'); const app = read('app.js'); const css = read('styles.css'); const html = read('index.html');
function stage() {
  let t = 1000; const timers = []; const root = new EventTarget(); const el = new EventTarget(); const under = new EventTarget(); const o = { opened: 0, skip: false, taps: 0 };
  const P = createPress({ root, now: () => t, setTimeout: (f, ms) => { const x = { f, at: t + ms }; timers.push(x); return x; }, clearTimeout: (x) => { if (x) x.f = null; } });
  P.attach(el, () => { o.opened += 1; }, () => o.skip); under.addEventListener('click', () => { o.taps += 1; });
  const pass = (ms) => { t += ms; for (const x of timers) if (x.f && x.at <= t) { const f = x.f; x.f = null; f(); } };
  // As the page has it: the document sees an event first (capture), then its target, unless the document stopped it.
  const fire = (type, more = {}, on = el) => { const e = (x) => Object.assign(new Event(type, { cancelable: true }), { pointerType: 'touch', pointerId: 1, isPrimary: true, clientX: 100, clientY: 100, ...more, ...x });
    const a = e(); let stopped = false; a.stopImmediatePropagation = function stop() { stopped = true; Event.prototype.stopImmediatePropagation.call(this); }; root.dispatchEvent(a);
    if (stopped) return { reached: false, prevented: a.defaultPrevented }; const b = e(); on.dispatchEvent(b); return { reached: true, prevented: a.defaultPrevented || b.defaultPrevented }; };
  return { P, o, pass, fire, el, under };
}

test('held still for 400 ms it opens, not a moment before; a quick tap opens nothing and is an ordinary tap', () => {
  assert.equal(HOLD_MS, 400); const s = stage(); s.fire('pointerdown'); s.pass(HOLD_MS - 1); assert.equal(s.o.opened, 0); s.pass(1); assert.equal(s.o.opened, 1); s.pass(5000); assert.equal(s.o.opened, 1, 'once');
  const q = stage(); q.fire('pointerdown'); q.pass(200); q.fire('pointerup'); q.pass(1000); assert.equal(q.o.opened, 0); assert.deepEqual(q.fire('click', {}, q.under), { reached: true, prevented: false }); assert.equal(q.o.taps, 1); assert.equal(q.P.quiet(), false);
});
test('moved more than 10 px it is no press (a scroll or a swipe), 10 px is still a press', () => {
  assert.equal(SLOP_PX, 10);
  for (const [x, y, opens] of [[110, 100], [100, 90], [106, 108], [111, 100, false], [100, 89, false], [108, 108, false]].map(([x, y, w = true]) => [x, y, w])) { const s = stage(); s.fire('pointerdown'); s.pass(100); s.fire('pointermove', { clientX: x, clientY: y }); s.pass(HOLD_MS); assert.equal(s.o.opened, opens ? 1 : 0, `${x},${y}`); }
  const back = stage(); back.fire('pointerdown'); back.fire('pointermove', { clientX: 130 }); back.fire('pointermove', { clientX: 100 }); back.pass(HOLD_MS); assert.equal(back.o.opened, 0, 'coming back does not start it again');
});
test('a scroll anywhere, the browser taking the touch, or lifting the finger cancels it', () => { for (const end of [(s) => s.fire('scroll', {}, new EventTarget()), (s) => s.fire('pointercancel'), (s) => s.fire('pointerup')]) { const s = stage(); s.fire('pointerdown'); s.pass(300); end(s); s.pass(HOLD_MS); assert.equal(s.o.opened, 0); assert.equal(s.P.quiet(), false); } });
test('the end of a long press is never also a tap: its click is swallowed wherever it lands, and what it opened stays quiet until the finger is up', () => {
  const s = stage(); s.fire('pointerdown'); s.pass(HOLD_MS); assert.equal(s.o.opened, 1); assert.equal(s.P.quiet(), true, 'held');
  s.pass(2000); assert.equal(s.P.quiet(), true, 'still held, however long'); s.fire('pointermove', { clientX: 300 }); assert.equal(s.o.opened, 1);
  s.fire('pointerup'); assert.equal(s.P.quiet(), true, 'up, and the guard');
  s.pass(120); assert.deepEqual(s.fire('click', {}, s.under), { reached: false, prevented: true }); assert.equal(s.o.taps, 0, 'the menu item, or the backdrop, under the finger');
  s.pass(GUARD_MS - 121); assert.deepEqual(s.fire('click', {}, s.under), { reached: false, prevented: true }, 'a second click at 349 ms is swallowed too'); assert.equal(s.o.taps, 0);
  s.pass(1); assert.deepEqual(s.fire('click', {}, s.under), { reached: true, prevented: false }, 'at 350 ms a tap is a tap'); assert.equal(s.o.taps, 1);
  const two = stage(); two.fire('pointerdown'); two.pass(HOLD_MS); two.fire('pointerup'); two.pass(2); assert.equal(two.fire('click', {}, two.under).reached, false); assert.equal(two.fire('click', {}, two.under).reached, false, 'two clicks 2 ms after the lift: neither reaches Reply'); assert.equal(two.o.taps, 0);
  const late = stage(); late.fire('pointerdown'); late.pass(HOLD_MS); late.fire('pointerup'); late.pass(GUARD_MS - 1); assert.equal(late.P.quiet(), true); late.pass(1); assert.equal(late.P.quiet(), false); assert.equal(late.fire('click', {}, late.under).reached, true, 'a real tap after the guard counts');
  const touch = stage(); touch.fire('pointerdown'); touch.pass(HOLD_MS); touch.fire('touchend', { pointerId: undefined }); touch.pass(10); assert.equal(touch.fire('click', {}, touch.under).reached, false, 'the touch ended, without a pointerup');
});
test('a click while the finger is still down is swallowed too, and the phone’s own menu never comes up during a press', () => {
  const s = stage(); s.fire('pointerdown'); s.pass(HOLD_MS); assert.equal(s.fire('click', {}, s.under).reached, false); assert.equal(s.fire('contextmenu').prevented, true);
  const early = stage(); early.fire('pointerdown'); early.pass(100); assert.equal(early.fire('contextmenu').prevented, true);
});
test('other fingers never end the guard: it stands until 350 ms after the pressing finger is up, through overlapping touches', () => {
  const s = stage(); s.fire('pointerdown'); s.pass(HOLD_MS); assert.equal(s.o.opened, 1); const other = new EventTarget();
  s.fire('pointerdown', { pointerId: 2, isPrimary: false }, other); assert.equal(s.P.quiet(), true, 'a second finger comes'); s.fire('pointerup', { pointerId: 2, isPrimary: false }, other); s.fire('touchend', { pointerId: undefined, touches: [{}] }, other); assert.equal(s.P.quiet(), true, 'and goes, the first still down');
  s.fire('pointerdown', { pointerId: 3, isPrimary: false }, other); s.pass(500); s.fire('pointerup'); s.fire('touchend', { pointerId: undefined, touches: [{}] }, other);
  s.pass(2); assert.equal(s.fire('click', {}, s.under).reached, false, 'Reply, 2 ms after the lift'); s.fire('pointerup', { pointerId: 3, isPrimary: false }, other); s.fire('touchend', { pointerId: undefined, touches: [] }, other);
  s.pass(GUARD_MS - 3); assert.equal(s.fire('click', {}, s.under).reached, false, 'at 349 ms, the other finger up meanwhile'); s.pass(1); assert.equal(s.fire('click', {}, s.under).reached, true, 'at 350 ms'); assert.equal(s.o.taps, 1);
});
test('a pointer of another type never ends or replaces the press: a mouse click while the finger is down, or just after, does nothing', () => {
  const s = stage(); s.fire('pointerdown'); s.pass(HOLD_MS); const mouse = { pointerType: 'mouse', pointerId: 9, isPrimary: true };
  s.fire('pointerdown', mouse, s.under); s.fire('pointerup', mouse, s.under); assert.equal(s.P.quiet(), true, 'the finger is still down'); assert.equal(s.fire('click', mouse, s.under).reached, false, 'Reply by mouse, the finger down');
  s.fire('pointerdown', { pointerType: 'pen', pointerId: 4, isPrimary: true }, s.under); assert.equal(s.P.quiet(), true, 'a pen neither');
  s.pass(1000); s.fire('pointerup'); s.pass(2); s.fire('pointerdown', mouse, s.under); s.fire('pointerup', mouse, s.under); assert.equal(s.fire('click', mouse, s.under).reached, false, 'by mouse 2 ms after the lift');
  s.pass(GUARD_MS - 3); assert.equal(s.fire('click', mouse, s.under).reached, false, 'at 349 ms'); s.pass(1); assert.equal(s.fire('click', mouse, s.under).reached, true, 'at 350 ms'); assert.equal(s.o.taps, 1);
});
test('a lost lift does not leave the menu dead: a new primary finger means the old one is up', () => { const s = stage(); s.fire('pointerdown'); s.pass(HOLD_MS); s.fire('pointerdown', { pointerId: 7 }, new EventTarget()); assert.equal(s.P.quiet(), false); assert.equal(s.fire('click', {}, s.under).reached, true); });
test('a mouse never long-presses, nor a second finger; a message in “Select text” is left to the browser and its own menu', () => {
  for (const more of [{ pointerType: 'mouse' }, { isPrimary: false }]) { const s = stage(); s.fire('pointerdown', more); s.pass(HOLD_MS); assert.equal(s.o.opened, 0, JSON.stringify(more)); assert.equal(s.fire('contextmenu', { pointerType: 'mouse' }).prevented, false); }
  const s = stage(); s.o.skip = true; s.fire('pointerdown'); s.pass(HOLD_MS); assert.equal(s.o.opened, 0); assert.equal(s.fire('contextmenu').prevented, false, 'the phone selects as it does'); assert.equal(s.fire('click', {}, s.under).reached, true);
});

const R = (top, left, width, height) => ({ top, left, width, height }); const BAR = { w: 290, h: 54 }; const MENU = { w: 220, h: 220 }; const at = (o) => place({ vw: 390, vh: 844, bar: BAR, menu: MENU, ...o });
test('the message stays exactly where it is and as wide and tall as it is; the reactions above it, the menu below, on its side', () => {
  const t = at({ rect: R(300, 12, 260, 80), mine: false }); assert.deepEqual(t.lift, { top: 300, left: 12, width: 260, height: 80 }); assert.deepEqual(t.bar, { top: 238, left: 12 }); assert.deepEqual(t.menu, { top: 388, left: 12 });
  const m = at({ rect: R(300, 118, 260, 80), mine: true }); assert.equal(m.lift.left, 118); assert.equal(m.bar.left + BAR.w, 378); assert.equal(m.menu.left + MENU.w, 378);
});
test('moved only as far as the screen needs; a long message is cut, never shrunk; nothing leaves the screen', () => {
  const top = at({ rect: R(20, 12, 260, 80), mine: false }); assert.equal(top.bar.top, 8); assert.equal(top.lift.top, 70);
  const bottom = at({ rect: R(760, 12, 260, 80), mine: false }); assert.equal(bottom.menu.top + MENU.h, 836); assert.equal(bottom.lift.height, 80);
  const tall = at({ rect: R(-400, 12, 360, 2000), mine: false }); assert.equal(tall.lift.width, 360); assert.equal(tall.lift.height, 844 - 16 - 62 - 228); assert.equal(tall.bar.top, 8); assert.equal(tall.menu.top + MENU.h, 836);
  const wide = place({ rect: R(300, 4, 382, 60), vw: 390, vh: 844, bar: BAR, menu: MENU, mine: true }); assert.ok(wide.bar.left >= 8 && wide.bar.left + BAR.w <= 382); assert.ok(wide.menu.left >= 8);
  const none = place({ rect: R(300, 12, 200, 60), vw: 390, vh: 844, bar: { w: 0, h: 0 }, menu: MENU, mine: false }); assert.equal(none.lift.top, 300, 'no reactions (a conversation one has left): nothing above');
});
test('keys: arrows go round, Home and End to the ends, any other key is not the menu’s', () => {
  assert.deepEqual(['ArrowDown', 'ArrowDown', 'ArrowUp', 'End', 'Home'].reduce((l, k) => [...l, nextIndex(k, l.at(-1), 4)], [0]), [0, 1, 2, 1, 3, 0]);
  assert.equal(nextIndex('ArrowUp', 0, 4), 3); assert.equal(nextIndex('ArrowDown', 3, 4), 0); assert.equal(nextIndex('ArrowDown', -1, 4), 0, 'from outside: the first');
  const T = ['ArrowLeft', 'ArrowRight']; assert.equal(nextIndex('ArrowRight', 5, 6, T), 0); assert.equal(nextIndex('ArrowLeft', 0, 6, T), 5); assert.equal(nextIndex('ArrowDown', 0, 6, T), -1);
  for (const k of ['Enter', ' ', 'Tab', 'a', 'Escape']) assert.equal(nextIndex(k, 1, 4), -1, k); assert.equal(nextIndex('ArrowDown', 0, 0), -1);
});

test('the page: a long press and the Options button open one menu; its parts are named for a screen reader; focus goes back to the message', () => {
  assert.match(html, /<dialog id="press" class="press" aria-label="Message">/); assert.match(html, /id="press-react" class="press-react" role="toolbar" aria-label="React"/); assert.match(html, /id="press-menu" class="press-menu" role="menu" aria-label="Message"/); assert.match(html, /id="press-lift" class="press-lift" inert aria-hidden="true"/);
  assert.match(app, /PRESS\.attach\(bubble, \(\) => openPress\(m\), free\)/); assert.match(app, /'aria-haspopup': 'menu', title: 'Options', onclick: \(e\) => openPress\(m, e\.currentTarget\)/);
  assert.match(app, /role: 'menuitem'/); assert.match(app, /h\('li', \{ role: 'none' \}/); assert.match(app, /'aria-label': `React with \$\{emojiName\(e\)\}`/); assert.match(app, /'aria-pressed': String\(mineIn\(m, e\)\)/);
  assert.match(app, /\$\('press'\)\.addEventListener\('close', \(\) => \{ if \(!\$\('press'\)\.open\) closePress\(false\); \}\)/, 'a late close event never closes the next opening'); assert.match(app, /if \(!keep\) backTo\(p\)\?\.focus\(\{ preventScroll: true \}\)/); assert.match(app, /'data-id': m\.id, tabindex: '-1'/);
  assert.match(app, /const pick = \(fn, keep\) => \(\) => \{ if \(PRESS\.quiet\(\)\) return;/, 'nothing in it acts while the press is still the finger’s');
  for (const w of ['Reply', 'Copy', 'Select text', 'Details']) assert.ok(app.includes(`'${w}', () =>`), w);
  for (const gone of ['openPill', 'closePill', 'showTools', 'tools-open', 'react-pill', 'react-open']) assert.ok(!app.includes(gone) && !css.includes(gone), gone);
  assert.match(app, /QUICK = \['👍', '❤️', '👎', '😂', '🎉'\]/, 'the same reactions'); assert.match(app, /reactTo\(m, e, !mineIn\(m, e\)\)/, 'through the same call');
});
test('on a phone nothing in a message is selected or called up by a press; “Select text” lets that one message be selected, until a tap elsewhere or Escape', () => {
  assert.match(css, /@media \(hover: none\) \{ \.msg:not\(\.editing\), \.msg:not\(\.editing\) \.bubble \{ -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; \} \}/);
  assert.match(css, /\.msg \.bubble\.selectable \{ -webkit-user-select: text; user-select: text; -webkit-touch-callout: default; \}/); assert.ok(css.indexOf('.msg .bubble.selectable') > css.indexOf('.msg:not(.editing) .bubble'), 'it comes after, so it wins');
  assert.match(css, /\.bubble \{[^}]*-webkit-touch-callout: none; touch-action: manipulation; \}/); assert.ok(!/\.bubble \{[^}]*user-select: text/.test(css));
  assert.match(app, /S\.selecting = m\.id; b\.classList\.add\('selectable'\)/); assert.match(app, /class: `bubble\$\{S\.selecting === m\.id \? ' selectable' : ''\}`/, 'kept when the page is drawn again');
  assert.match(app, /if \(S\.selecting && !e\.target\.closest\?\.\('\.bubble\.selectable'\)\) endSelect\(\)/); assert.match(app, /e\.key === 'Escape' && S\.selecting/); assert.match(app, /if \(id && busy\(\)\) S\.later = true; else if \(id\) \{ const d = await S\.src\.messages\(id\); if \(busy\(\)\) S\.later = true; else if/, 'the poll draws over neither, also when it began before them'); assert.match(app, /function later\(\) \{ if \(!S\.later\) return; setTimeout\(\(\) => \{ if \(S\.later && !busy\(\)\) \{ S\.later = false; refresh\(\); \} \}, 0\); \}/, 'and it looks again when they end'); assert.ok(/S\.selecting = null;[^\n]*later\(\); \}/.test(app) && /replaceChildren\(\); later\(\);/.test(app));
});
test('nothing moves in the page: no row beside the message, no shift before a swipe; motion is left out for who asks for less', () => {
  assert.match(app, /li\.style\.transform = dy < 30 && dx > SLOP_PX \?/); assert.match(css, /dialog\.press \{ position: fixed; inset: 0;/); assert.match(css, /\.press-lift \{ overflow: hidden;[^}]*pointer-events: none; \}/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{ \.press-react, \.press-menu \{ animation: none; \} \}/); assert.match(css, /@media \(hover: none\) \{ \.tools:not\(:focus-within\) \{ position: absolute;/, 'on a phone the button takes no room');
});
