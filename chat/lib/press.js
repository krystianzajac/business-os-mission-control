// A long press on a message, without a page: what the finger does is decided here, so that the tests can play it.
// Held still for HOLD_MS it opens; moved more than SLOP_PX, scrolled, or lifted sooner it does nothing. Once a press has opened something,
// nothing is the person's choice until every pointer is off the screen, of any type and by any hand, and GUARD_MS have passed: every
// click is swallowed and what it opened stays quiet, however many come. A mouse never long-presses (it has a button for that).
export const HOLD_MS = 400; export const SLOP_PX = 10; export const GUARD_MS = 350;

/** env: { root (document), now, setTimeout, clearTimeout }. attach(el, open, skip): open() after a still hold; skip(e) leaves the press to the browser. */
export function createPress({ root, now, setTimeout: later, clearTimeout: stop }) {
  let cur = null; // the press being held: { x, y, timer }
  const down = new Map(); // every pointer on the screen now: pointerId -> pointerType
  let opened = false; // a press opened something, and its guard has not ended
  let until = -Infinity; // with no pointer down, the guard ends here
  const cancel = () => { if (cur) { stop(cur.timer); cur = null; } };
  const settle = () => { if (opened && !down.size && now() >= until) opened = false; };
  const quiet = () => { settle(); return opened && (down.size > 0 || now() < until); };
  const off = (ids) => { const was = down.size; for (const id of ids) down.delete(id); if (was && !down.size && opened) until = now() + GUARD_MS; };
  root.addEventListener('pointerdown', (e) => {
    settle();
    // A primary pointer starts only when no other of its type is down: any other of that type still listed lost its lift.
    if (e.isPrimary !== false) for (const [id, type] of down) if (type === e.pointerType && id !== e.pointerId) down.delete(id);
    down.set(e.pointerId, e.pointerType);
  }, true);
  for (const t of ['pointerup', 'pointercancel']) root.addEventListener(t, (e) => off([e.pointerId]), true);
  for (const t of ['touchend', 'touchcancel']) root.addEventListener(t, (e) => { if (!e.touches?.length) off([...down].filter(([, type]) => type === 'touch').map(([id]) => id)); }, true); // no finger left: none is down, lift seen or not
  root.addEventListener('click', (e) => { if (quiet()) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
  root.addEventListener('scroll', cancel, { capture: true, passive: true });
  return {
    cancel,
    /** True while a press's own clicks may still come: controls opened by it do nothing then. */
    quiet,
    attach(el, open, skip = () => false) {
      el.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' || e.isPrimary === false || skip(e)) return;
        cancel();
        cur = { x: e.clientX, y: e.clientY, timer: later(() => { cur = null; opened = true; until = -Infinity; open(); }, HOLD_MS) };
      });
      el.addEventListener('pointermove', (e) => { if (cur && Math.hypot(e.clientX - cur.x, e.clientY - cur.y) > SLOP_PX) cancel(); });
      el.addEventListener('pointerup', cancel); el.addEventListener('pointercancel', cancel);
      el.addEventListener('contextmenu', (e) => { if (!skip(e) && (cur || quiet() || e.pointerType === 'touch')) e.preventDefault(); }); // no phone menu on top of ours
    },
  };
}

/** Where the overlay's parts go: the message where it is and as wide as it is, the reactions above it, the menu below; moved only as far as
 *  the screen needs, and cut (never shrunk) when it is taller than the room. Sizes in CSS pixels; bar or menu { w, h }, h 0 when absent. */
export function place({ rect, vw, vh, bar, menu, mine, gap = 8, pad = 8 }) {
  const clamp = (x, lo, hi) => Math.min(Math.max(x, lo), hi);
  const above = bar.h ? bar.h + gap : 0; const below = menu.h ? menu.h + gap : 0;
  const h = Math.max(0, Math.min(rect.height, vh - 2 * pad - above - below));
  const top = clamp(rect.top, pad + above, vh - pad - below - h);
  const side = (w) => clamp(mine ? rect.left + rect.width - w : rect.left, pad, Math.max(pad, vw - pad - w));
  return { lift: { top, left: rect.left, width: rect.width, height: h }, bar: { top: top - above, left: side(bar.w) }, menu: { top: top + h + gap, left: side(menu.w) } };
}

/** Arrow keys in a menu (up, down) or a toolbar (left, right), Home and End: the next index, or -1 for a key that is not ours. */
export function nextIndex(key, at, n, [back, on] = ['ArrowUp', 'ArrowDown']) {
  if (!n) return -1;
  if (key === 'Home') return 0; if (key === 'End') return n - 1;
  if (key === on) return (at + 1) % n; if (key === back) return (at - 1 + n) % n;
  return -1;
}
