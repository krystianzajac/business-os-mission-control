// A long press on a message, without a page: what the finger does is decided here, so that the tests can play it.
// Held still for HOLD_MS it opens; moved more than SLOP_PX, scrolled, or lifted sooner it does nothing. The click that ends a
// press that opened something is the press's own, wherever it lands: every click is swallowed until the finger is up and GUARD_MS have
// passed, however many come. A mouse never long-presses (it has a button for that).
export const HOLD_MS = 400; export const SLOP_PX = 10; export const GUARD_MS = 350;

/** env: { root (document), now, setTimeout, clearTimeout }. attach(el, open, skip): open() after a still hold; skip(e) leaves the press to the browser. */
export function createPress({ root, now, setTimeout: later, clearTimeout: stop }) {
  let cur = null; // the press being held: { x, y, timer }
  let held = null; // the finger of a press that opened something, until it is lifted
  let kind = null; // its pointer type: only a pointer of the same type can stand for a lost lift
  let until = -Infinity; // clicks before this belong to that press
  const cancel = () => { if (cur) { stop(cur.timer); cur = null; } };
  // The guard is the press's: other fingers coming and going never end it. Only that finger's own lift does, or a touch that ends with no
  // finger left on the screen; a new primary finger of the same type means its lift was lost (a primary pointer starts only when no other
// of its type is down). A mouse, or a pen, while a finger holds the press is somebody else's pointer: it ends and replaces nothing.
  const lift = (e) => { if (held !== null && (e.type.startsWith('touch') ? !e.touches?.length : e.pointerId === held)) { held = null; until = now() + GUARD_MS; } };
  for (const t of ['pointerup', 'pointercancel', 'touchend', 'touchcancel']) root.addEventListener(t, lift, true);
  root.addEventListener('pointerdown', (e) => { if (held !== null && e.pointerId !== held && e.isPrimary !== false && e.pointerType === kind) held = null; }, true);
  root.addEventListener('click', (e) => { if (held !== null || now() < until) { e.preventDefault(); e.stopImmediatePropagation(); } }, true); // the deadline stands: a second click is no more the person's than the first
  root.addEventListener('scroll', cancel, { capture: true, passive: true });
  return {
    cancel,
    /** True while a press's own click may still come: controls opened by it do nothing then. */
    quiet: () => held !== null || now() < until,
    attach(el, open, skip = () => false) {
      el.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' || e.isPrimary === false || skip(e)) return;
        cancel(); const id = e.pointerId; const type = e.pointerType;
        cur = { x: e.clientX, y: e.clientY, timer: later(() => { cur = null; held = id; kind = type; open(); }, HOLD_MS) };
      });
      el.addEventListener('pointermove', (e) => { if (cur && Math.hypot(e.clientX - cur.x, e.clientY - cur.y) > SLOP_PX) cancel(); });
      el.addEventListener('pointerup', cancel); el.addEventListener('pointercancel', cancel);
      el.addEventListener('contextmenu', (e) => { if (!skip(e) && (cur || held !== null || e.pointerType === 'touch')) e.preventDefault(); }); // no phone menu on top of ours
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
