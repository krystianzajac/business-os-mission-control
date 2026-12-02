// What a file in a message is, from its own bytes and never from its name or header: a photo (JPEG, PNG or WebP) or a PDF. A photo's
// keeps only the parts a decoder needs to draw it: recognised metadata fields (location tags among them), comments and colour profiles are left out; location can still be in the picture or the name, and being taken doesn't prove it decodes. The picture data is
// kept as it came, so unused bytes in its tables or palette can still carry hidden data (the README says so). Anything else,
// anything torn, anything with more after its end: null.
// A side of at most 2048 pixels, as the page makes them: a small file can unpack to a huge picture on a phone or in a model.
export const FILE_LIMITS = { bytes: 1500000, perMessage: 4, personBytes: 50e6, pixels: 2048, side: 2048, name: 200 };
const bad = () => { throw new Error('not a file'); };
const be16 = (u, i) => (u[i] << 8) | u[i + 1];
const be32 = (u, i) => ((u[i] << 24) | (u[i + 1] << 16) | (u[i + 2] << 8) | u[i + 3]) >>> 0;
const le32 = (u, i) => (u[i] | (u[i + 1] << 8) | (u[i + 2] << 16) | (u[i + 3] << 24)) >>> 0;
const str = (u, i, n) => String.fromCharCode(...u.subarray(i, i + n));
const size = (w, h) => { if (!(w > 0 && h > 0 && w <= FILE_LIMITS.side && h <= FILE_LIMITS.side)) bad(); return { width: w, height: h }; };
const join = (parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let i = 0; for (const p of parts) { out.set(p, i); i += p.length; } return out; };

function jpeg(u) {
  const keep = [u.subarray(0, 2)]; let frame = null; let scans = 0; let i = 2;
  for (;;) {
    if (u[i] !== 0xff) bad(); while (u[i] === 0xff) i += 1; if (i >= u.length) bad(); const m = u[i]; const at = i - 1;
    if (m === 0xd9) { if (!frame || !scans || i + 1 !== u.length) bad(); keep.push(u.subarray(at, i + 1)); break; }
    if (i + 3 > u.length) bad(); const len = be16(u, i + 1); const end = i + 1 + len; if (len < 2 || end > u.length) bad();
    // Baseline, extended or progressive Huffman frames of one (grey) or three (colour) components; tables; restarts. Every APPn and comment,
    // JFIF and Adobe's included, is left out: a CMYK picture needs Adobe's to show its colours, so it is refused instead.
    if ([0xc0, 0xc1, 0xc2].includes(m)) { if (frame || len < 8 || ![1, 3].includes(u[i + 8]) || len !== 8 + 3 * u[i + 8]) bad(); frame = size(be16(u, i + 6), be16(u, i + 4)); keep.push(u.subarray(at, end)); }
    else if ([0xdb, 0xc4, 0xdd].includes(m)) keep.push(u.subarray(at, end));
    else if ((m >= 0xe0 && m <= 0xef) || m === 0xfe) { /* left out */ }
    else if (m === 0xda) {
      if (!frame) bad(); scans += 1; let j = end; // the scan's data runs to the next marker that is not a stuffed byte or a restart
      while (j + 1 < u.length && !(u[j] === 0xff && u[j + 1] !== 0 && !(u[j + 1] >= 0xd0 && u[j + 1] <= 0xd7))) j += 1;
      if (j + 1 >= u.length) bad(); keep.push(u.subarray(at, j)); i = j; continue;
    } else bad();
    i = end;
  }
  return { type: 'image/jpeg', ...frame, bytes: keep.reduce((n, p) => n + p.length, 0) === u.length ? u : join(keep) };
}

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc = (u, from, to) => { let c = 0xffffffff; for (let i = from; i < to; i++) c = CRC[(c ^ u[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
// Only what draws the picture is kept; what describes it (colour profile and gamma included) is left out; anything else is refused.
const PNG_KEEP = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS']);
const PNG_DROP = new Set(['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME', 'iCCP', 'gAMA', 'cHRM', 'sRGB', 'sBIT', 'pHYs', 'bKGD']);
function png(u) {
  const keep = [u.subarray(0, 8)]; let pic = null; let data = 0; let i = 8;
  for (;;) {
    if (i + 12 > u.length) bad(); const len = be32(u, i); const t = str(u, i + 4, 4); const end = i + 12 + len; if (end > u.length) bad();
    if (crc(u, i + 4, i + 8 + len) !== be32(u, i + 8 + len)) bad();
    if (!pic && t !== 'IHDR') bad();
    if (t === 'IHDR') { if (pic || len !== 13) bad(); pic = size(be32(u, i + 8), be32(u, i + 12)); }
    if (t === 'IDAT') data += 1;
    if (PNG_KEEP.has(t)) keep.push(u.subarray(i, end)); else if (!PNG_DROP.has(t)) bad();
    if (t === 'IEND') { if (end !== u.length || !data) bad(); break; }
    i = end;
  }
  return { type: 'image/png', ...pic, bytes: keep.reduce((n, p) => n + p.length, 0) === u.length ? u : join(keep) };
}

function webp(u) {
  // The picture alone, rebuilt: its image (lossy or lossless), its alpha when lossy, and a new header only when there is alpha.
  if (u.length < 20 || str(u, 8, 4) !== 'WEBP' || le32(u, 4) !== u.length - 8) bad();
  let image = null; let alpha = null; let canvas = null; let pic = null; let lossy = false; let i = 12;
  while (i < u.length) {
    if (i + 8 > u.length) bad(); const t = str(u, i, 4); const len = le32(u, i + 4); const end = i + 8 + len + (len & 1); if (end > u.length) bad(); const d = i + 8;
    if (t === 'VP8X') { if (canvas || len < 10 || i !== 12) bad(); if (u[d] & 0x02) bad(); canvas = size(1 + (u[d + 4] | (u[d + 5] << 8) | (u[d + 6] << 16)), 1 + (u[d + 7] | (u[d + 8] << 8) | (u[d + 9] << 16))); }
    else if (t === 'VP8L') { if (image || len < 5 || u[d] !== 0x2f) bad(); const b = le32(u, d + 1); pic = size((b & 0x3fff) + 1, ((b >>> 14) & 0x3fff) + 1); image = u.subarray(i, end); }
    else if (t === 'VP8 ') { if (image || len < 10 || u[d + 3] !== 0x9d || u[d + 4] !== 0x01 || u[d + 5] !== 0x2a) bad(); pic = size((u[d + 6] | (u[d + 7] << 8)) & 0x3fff, (u[d + 8] | (u[d + 9] << 8)) & 0x3fff); image = u.subarray(i, end); lossy = true; }
    else if (t === 'ALPH') { if (alpha || image) bad(); alpha = u.subarray(i, end); }
    else if (!['ICCP', 'EXIF', 'XMP '].includes(t)) bad();
    i = end;
  }
  if (!image || (alpha && (!lossy || !canvas)) || (canvas && (canvas.width !== pic.width || canvas.height !== pic.height))) bad();
  const head = alpha ? new Uint8Array([0x56, 0x50, 0x38, 0x58, 10, 0, 0, 0, 0x10, 0, 0, 0, (pic.width - 1) & 255, ((pic.width - 1) >> 8) & 255, (pic.width - 1) >> 16, (pic.height - 1) & 255, ((pic.height - 1) >> 8) & 255, (pic.height - 1) >> 16]) : new Uint8Array();
  const all = join([new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]), head, ...(alpha ? [alpha] : []), image]); const n = all.length - 8; all.set([n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255], 4);
  return { type: 'image/webp', ...pic, bytes: all.length === u.length && !canvas && !alpha && image.byteOffset - u.byteOffset === 12 ? u : all }; // as it came only when it was the image alone
}

// Names in a PDF that run something, start a program, carry a file or a form that runs, after #xx escapes are undone. A PDF can hide
// them in compressed object streams: this is a first fence, not a scan; a PDF is only ever sent as a download.
export const PDF_REFUSED = Object.freeze(['JavaScript', 'JS', 'Launch', 'EmbeddedFile', 'XFA', 'RichMedia']); const PDF_NO = new Set(PDF_REFUSED);
function pdf(u) {
  if (str(u, 0, 5) !== '%PDF-' || !/^[12]\.\d$/.test(str(u, 5, 3))) bad();
  let e = u.length; while (e > 0 && [0x0a, 0x0d, 0x20, 0x09, 0x00].includes(u[e - 1])) e -= 1; if (e < 5 || str(u, e - 5, 5) !== '%%EOF') bad();
  const text = new TextDecoder('latin1').decode(u);
  for (const m of text.matchAll(/\/([^\0\t\n\f\r /[\]<>(){}%]+)/g)) if (PDF_NO.has(m[1].replace(/#([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))))) bad();
  return { type: 'application/pdf', width: null, height: null, bytes: u };
}

/** { type, width, height, bytes: what is kept } of a file, or null. */
export function fileOf(input) {
  const u = input instanceof Uint8Array ? input : new Uint8Array(input);
  // Here a server re-encode would go (decode to pixels within 2048 a side, write anew, keep only that): it waits for the choice of a
  // paid Workers plan, since Workers Free allows 10 ms of CPU a request.
  try {
    if (u.length > 3 && u[0] === 0xff && u[1] === 0xd8 && u[2] === 0xff) return jpeg(u);
    if (u.length > 8 && be32(u, 0) === 0x89504e47 && be32(u, 4) === 0x0d0a1a0a) return png(u);
    if (u.length > 12 && str(u, 0, 4) === 'RIFF') return webp(u);
    if (u.length > 8 && str(u, 0, 5) === '%PDF-') return pdf(u);
  } catch { /* not a file this service takes */ }
  return null;
}
