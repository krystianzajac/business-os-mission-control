// What the server keeps of a photo, read by another decoder: libvips through sharp. Real photos made here with metadata (where, a comment,
// colour profiles, XMP), then fileOf(), then: it still decodes at the same size, and no metadata is left that the reader can see.
//   SHARP=/path/to/node_modules/sharp node chat/tools/files-decode-check.mjs
import { createRequire } from 'node:module';
import { fileOf } from '../functions/_lib/files.js';
const sharp = createRequire(import.meta.url)(process.env.SHARP || 'sharp');
let bad = 0; let n = 0; const ok = (c, why) => { n += 1; if (!c) { bad += 1; console.log(`FAIL ${why}`); } };
const SECRET = 'GPS 51.5072 N 0.1276 W, taken at home';
const base = (w, h, alpha = false) => sharp({ create: { width: w, height: h, channels: alpha ? 4 : 3, background: alpha ? { r: 200, g: 40, b: 90, alpha: 0.5 } : { r: 200, g: 40, b: 90 } } });
const meta = { exif: { IFD0: { ImageDescription: SECRET, Copyright: SECRET, Make: 'iPhone 17' } } };
const XMP = `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:description>${SECRET}</dc:description></rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`;
const withAll = (s) => { let x = s.withMetadata(meta).withIccProfile('p3'); if (typeof x.withXmp === 'function') x = x.withXmp(XMP); return x; };
const cases = [
  ['JPEG, baseline, with EXIF, XMP and a colour profile', () => withAll(base(640, 480)).jpeg({ quality: 80 }).toBuffer(), 'image/jpeg', 640, 480],
  ['JPEG, progressive', () => withAll(base(800, 600)).jpeg({ progressive: true }).toBuffer(), 'image/jpeg', 800, 600],
  ['JPEG, grey', () => withAll(base(300, 200)).greyscale().jpeg().toBuffer(), 'image/jpeg', 300, 200],
  ['JPEG, with restart markers', () => withAll(base(512, 512)).jpeg({ quality: 70, optimiseScans: false }).toBuffer(), 'image/jpeg', 512, 512],
  ['PNG, with EXIF, XMP and a colour profile', () => withAll(base(320, 240)).png().toBuffer(), 'image/png', 320, 240],
  ['PNG, with alpha', () => withAll(base(200, 100, true)).png().toBuffer(), 'image/png', 200, 100],
  ['PNG, with a palette', () => withAll(base(150, 150)).png({ palette: true }).toBuffer(), 'image/png', 150, 150],
  ['WebP, lossy, with EXIF, XMP and a colour profile', () => withAll(base(640, 360)).webp({ quality: 70 }).toBuffer(), 'image/webp', 640, 360],
  ['WebP, lossy with alpha', () => withAll(base(320, 320, true)).webp({ quality: 70 }).toBuffer(), 'image/webp', 320, 320],
  ['WebP, lossless', () => withAll(base(256, 128)).webp({ lossless: true }).toBuffer(), 'image/webp', 256, 128],
];
for (const [name, make, type, w, h] of cases) {
  const input = await make(); const im = await sharp(input).metadata(); ok(!!(im.exif || im.icc || im.xmp), `${name}: the photo made here has no metadata to remove, so this proves nothing`);
  const f = fileOf(input); ok(f && f.type === type, `${name}: not taken (${f?.type})`); if (!f) continue;
  let m = null; try { m = await sharp(Buffer.from(f.bytes)).metadata(); await sharp(Buffer.from(f.bytes)).raw().toBuffer(); } catch (e) { ok(false, `${name}: what is kept doesn't decode: ${e.message}`); continue; }
  ok(m.width === w && m.height === h, `${name}: ${m.width}x${m.height}, not ${w}x${h}`); ok(f.width === w && f.height === h, `${name}: said to be ${f.width}x${f.height}`);
  ok(!m.exif && !m.icc && !m.xmp && !m.iptc && !m.comments?.length, `${name}: the reader still finds ${Object.entries({ exif: m.exif, icc: m.icc, xmp: m.xmp, iptc: m.iptc, comments: m.comments?.length }).filter(([, v]) => v).map(([k]) => k).join(', ')}`);
  ok(!Buffer.from(f.bytes).toString('latin1').includes('GPS 51.5072') && !Buffer.from(f.bytes).toString('latin1').includes('iPhone'), `${name}: the words are still in its bytes`);
}
const cmyk = await base(100, 100).toColourspace('cmyk').jpeg().toBuffer().catch(() => null); if (cmyk) ok(fileOf(cmyk) === null, 'a CMYK JPEG, which needs what is left out to show its colours, is taken');
console.log(`${n - bad} of ${n} checks pass (libvips ${sharp.versions?.vips})`); process.exit(bad ? 1 : 0);
