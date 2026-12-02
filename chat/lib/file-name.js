// The name a file is saved under: the name it was sent with, its suffix replaced by the one of its kind, as the server found it. The name
// it was sent with is only ever shown, never used to save (minutes.txt that is a PDF is saved as minutes.pdf).
const SUFFIX = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
export function savedName(name, type) {
  const ext = SUFFIX[type] || 'bin'; const base = String(name || '').replace(/[^\x20-\x7e]|["\\/]/g, '_').trim().replace(/\.[^.]*$/, '').trim();
  return `${base || 'file'}.${ext}`;
}
