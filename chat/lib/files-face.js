// Photos and files in a message, in the page: chosen, pasted or dropped; photos made smaller here (and so without what they say about where
// they were taken); shown before Send with a way to take each off; sent with the next message. Nothing of them is kept on the device.
export const MOST = { files: 4, bytes: 1500000, side: 2048, quality: 0.85 };
const PHOTO = /^image\//; const PDF = 'application/pdf';
const kb = (n) => (n < 1000 ? `${n} bytes` : `${Math.round(n / 1000)} KB`);
export const sizeWords = kb;
const asJpg = (name) => `${String(name || 'image').replace(/\.[^./\\]*$/, '') || 'image'}.jpg`;

/** A photo at most `side` pixels on its longer side, as JPEG on white; or null when this browser can't read it. */
async function smaller(file) {
  let bmp; try { bmp = await createImageBitmap(file); } catch { return null; }
  const k = Math.min(1, MOST.side / Math.max(bmp.width, bmp.height)); const w = Math.max(1, Math.round(bmp.width * k)); const h = Math.max(1, Math.round(bmp.height * k));
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(bmp, 0, 0, w, h); bmp.close?.();
  return new Promise((ok) => c.toBlob((b) => ok(b), 'image/jpeg', MOST.quality));
}
const dataUrl = (blob) => new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => ok(''); r.readAsDataURL(blob); });

/** What can go with a message, or the words that say why not: { name, blob, kind, size, preview } or { error }. */
export async function prepare(file) {
  const name = String(file.name || 'file');
  if (file.type === PDF || /\.pdf$/i.test(name)) return file.size > MOST.bytes ? { error: `${name}: at most 1.5 MB; larger files come later` } : { name, blob: new Blob([file], { type: PDF }), kind: 'pdf', size: file.size };
  if (PHOTO.test(file.type) || /\.(jpe?g|png|webp|heic|heif|gif)$/i.test(name)) {
    const b = await smaller(file); if (!b) return { error: `${name}: this photo can't be read here` };
    if (b.size > MOST.bytes) return { error: `${name}: at most 1.5 MB; larger files come later` };
    return { name: asJpg(name), blob: b, kind: 'photo', size: b.size, preview: await dataUrl(b) };
  }
  return { error: `${name}: this kind of file isn't taken yet` };
}

/** The row of what waits to be sent. Each conversation has its own: what is chosen in one goes into that one, also when another is open by the
 *  time it is ready, or its message was sent meanwhile; and four is four for it, counting what is still being made smaller. p: { $, h, changed() } */
export function filesFace({ $, h, changed }) {
  const lists = new Map(); const busy = new Map(); let shown = null; let note = '';
  const of = (id) => { if (!lists.has(id)) lists.set(id, []); return lists.get(id); };
  const draw = () => {
    const waiting = of(shown); const row = $('files-row');
    row.replaceChildren(...waiting.map((f, i) => h('li', { class: `file-wait ${f.kind}` }, f.kind === 'photo' ? h('img', { src: f.preview, alt: f.name, width: '56', height: '56' }) : h('span', { class: 'file-doc-name', text: `${f.name} · ${kb(f.size)}` }),
      h('button', { type: 'button', class: 'file-off', 'aria-label': `Take off ${f.name}`, title: `Take off ${f.name}`, onclick: () => { waiting.splice(i, 1); note = ''; draw(); changed(); (row.querySelector('.file-off') || $('attach'))?.focus(); }, text: '×' }))));
    row.hidden = !waiting.length; $('files-note').textContent = note; $('files-note').hidden = !note;
  };
  async function add(list) {
    const id = shown; const errors = [];
    for (const file of [...list]) {
      if (of(id).length + (busy.get(id) || 0) >= MOST.files) { errors.push(`At most ${MOST.files} files in a message`); break; }
      busy.set(id, (busy.get(id) || 0) + 1); let f; try { f = await prepare(file); } finally { busy.set(id, busy.get(id) - 1); }
      if (f.error) errors.push(f.error); else of(id).push(f); // the list of the conversation it was chosen in, as it is now
      if (id === shown) { draw(); changed(); }
    }
    if (id === shown) { note = [...new Set(errors)].join(' '); draw(); changed(); }
  }
  const api = {
    add, get waiting() { return of(shown); }, get count() { return of(shown).length; },
    /** Taken for a message being sent: what is still being made smaller goes into the next one. */
    take() { const w = of(shown); lists.set(shown, []); note = ''; draw(); return w; },
    /** Another conversation is open: its own list is shown. */
    show(id) { shown = id; note = ''; draw(); },
  };
  $('attach').addEventListener('click', () => $('file-pick').click());
  $('file-pick').addEventListener('change', (e) => { const l = [...(e.target.files || [])]; e.target.value = ''; if (l.length) add(l); });
  $('composer').addEventListener('paste', (e) => { const l = [...(e.clipboardData?.files || [])]; if (l.length) { e.preventDefault(); add(l); } });
  $('composer').addEventListener('dragover', (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) e.preventDefault(); });
  $('composer').addEventListener('drop', (e) => { const l = [...(e.dataTransfer?.files || [])]; if (l.length) { e.preventDefault(); add(l); } });
  return api;
}
