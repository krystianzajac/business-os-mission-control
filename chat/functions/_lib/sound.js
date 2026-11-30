// What a recording is and how long it is, from its own packets and never from what is said about it: one audio track, AAC-LC in MP4
// (what Safari records) or Opus in WebM (what the others do). Anything else, anything torn, anything not understood: null.
const str = (u, i) => String.fromCharCode(u[i], u[i + 1], u[i + 2], u[i + 3]);
const u32 = (u, i) => ((u[i] << 24) | (u[i + 1] << 16) | (u[i + 2] << 8) | u[i + 3]) >>> 0;
const RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
const bad = () => { throw new Error('not a recording'); };
// Timing this doesn't measure, and that could make the words' service hear longer: any edit but one plain trim (one entry, normal
// speed, starting inside the recording and no longer than what is left of it), another clock, or composition offsets (ctts, or a
// fragment's), which could play a frame later than the timeline says. Refused, and said so. All other timing
// is measured: the length counted is the longer of the frames and the timeline.
const timing = () => { throw Object.assign(new Error('timing'), { timing: true }); };

function* boxes(u, from, to) {
  for (let i = from; i < to;) {
    if (to - i < 8) bad(); let size = u32(u, i); const type = str(u, i + 4); let head = 8;
    if (size === 1) { if (to - i < 16 || u32(u, i + 8) !== 0) bad(); size = u32(u, i + 12); head = 16; } else if (size === 0) size = to - i;
    if (size < head || i + size > to) bad(); yield { type, at: i + head, end: i + size }; i += size;
  }
}
const all = (u, b, type) => [...boxes(u, b.at, b.end)].filter((x) => x.type === type);
const one = (u, b, type) => { const l = all(u, b, type); if (l.length !== 1) bad(); return l[0]; };
/** The rate in an esds box: the decoder's own description, AAC-LC only. */
function aacRate(u, b) {
  let i = b.at + 4; const tag = (want) => { if (u[i++] !== want) bad(); let n = 0; for (let k = 0; k < 4; k++) { const x = u[i++]; n = (n << 7) | (x & 127); if (!(x & 128)) break; } if (i + n > b.end) bad(); return n; };
  tag(3); if (u[i + 2] !== 0) bad(); i += 3; tag(4); if (u[i] !== 0x40) bad(); i += 13; if (tag(5) < 2) bad();
  if (u[i] >> 3 !== 2) bad(); return RATES[((u[i] & 7) << 1) | (u[i + 1] >> 7)] ?? bad();
}
/** The one edit allowed: { length in the movie's clock (0: to the end), from in the track's }. */
function editOf(u, ed) {
  const l = [...boxes(u, ed.at, ed.end)]; if (l.length !== 1 || l[0].type !== 'elst') timing(); const e = l[0]; const v = u[e.at]; if (e.end - e.at < (v ? 28 : 20)) bad();
  if (u32(u, e.at + 4) !== 1) timing(); const [length, hi, from, speed] = v ? [u32(u, e.at + 8) ? timing() : u32(u, e.at + 12), u32(u, e.at + 16), u32(u, e.at + 20), u32(u, e.at + 24)] : [u32(u, e.at + 8), 0, u32(u, e.at + 12), u32(u, e.at + 16)];
  if (hi !== 0 || speed !== 0x10000) timing(); return { length, from };
}
function mp4(u) {
  // The length is the longer of what the frames play and what the timing says (Chromium gives each frame its capture-clock length, about 1024).
  let moov = null; let frames = 0; let rate = 0; let clock = 0; let scale = 0; let edit = null; let def = 0; let end = 0; let next = 0;
  const big = (at) => u32(u, at) * 2 ** 32 + u32(u, at + 4);
  for (const b of boxes(u, 0, u.length)) {
    if (b.type === 'moov') {
      if (moov) bad(); moov = b; const t = one(u, b, 'trak'); const m = one(u, t, 'mdia'); if (str(u, one(u, m, 'hdlr').at + 8) !== 'soun') bad();
      const mv = all(u, b, 'mvhd'); if (mv.length > 1) bad(); if (mv.length) { const v = u[mv[0].at]; if (mv[0].end - mv[0].at < (v ? 24 : 16)) bad(); scale = u32(u, mv[0].at + (v ? 20 : 12)); }
      const ed = all(u, t, 'edts'); if (ed.length > 1) timing(); if (ed.length) edit = editOf(u, ed[0]);
      const md = all(u, m, 'mdhd'); if (md.length > 1) bad(); if (md.length) { const v = u[md[0].at]; if (md[0].end - md[0].at < (v ? 24 : 16)) bad(); clock = u32(u, md[0].at + (v ? 20 : 12)); }
      for (const x of all(u, b, 'mvex')) for (const r of all(u, x, 'trex')) { if (r.end - r.at < 16) bad(); def = u32(u, r.at + 12); }
      const s = one(u, one(u, m, 'minf'), 'stbl'); const d = one(u, s, 'stsd'); if (u32(u, d.at + 4) !== 1) bad(); const e = [...boxes(u, d.at + 8, d.end)]; if (e.length !== 1 || e[0].type !== 'mp4a' || u[e[0].at + 8] | u[e[0].at + 9]) bad();
      rate = aacRate(u, one(u, { at: e[0].at + 28, end: e[0].end }, 'esds')); const z = one(u, s, 'stsz'); if (z.end - z.at < 12) bad(); frames += u32(u, z.at + 8);
      if (all(u, s, 'ctts').length) timing();
      for (const x of all(u, s, 'stts')) { const n = u32(u, x.at + 4); if (x.end - x.at < 8 + 8 * n) bad(); for (let k = 0; k < n; k++) next += u32(u, x.at + 8 + 8 * k) * u32(u, x.at + 12 + 8 * k); }
      if (clock && clock !== rate) timing(); end = next;
    } else if (b.type === 'moof') {
      if (!moov) bad(); const t = one(u, b, 'traf'); const h = one(u, t, 'tfhd'); if (h.end - h.at < 8) bad(); const hf = u32(u, h.at) & 0xffffff; let each = def || 1024;
      if (hf & 8) { const at = h.at + 8 + (hf & 1 ? 8 : 0) + (hf & 2 ? 4 : 0); if (at + 4 > h.end) bad(); each = u32(u, at); }
      const dt = all(u, t, 'tfdt'); if (dt.length > 1) bad(); if (dt.length) { const v = u[dt[0].at]; if (dt[0].end - dt[0].at < (v ? 12 : 8)) bad(); next = v ? big(dt[0].at + 4) : u32(u, dt[0].at + 4); }
      for (const r of all(u, t, 'trun')) {
        if (r.end - r.at < 8) bad(); const f = u32(u, r.at) & 0xffffff; const n = u32(u, r.at + 4); frames += n; if (f & 0x800) timing();
        if (f & 0x100) { const per = 4 * [0x100, 0x200, 0x400, 0x800].filter((x) => f & x).length; let at = r.at + 8 + (f & 1 ? 4 : 0) + (f & 4 ? 4 : 0); if (n > (r.end - at) / per) bad(); for (let k = 0; k < n; k++, at += per) next += u32(u, at); } else next += n * each;
      }
      end = Math.max(end, next);
    } else if (!['ftyp', 'mdat', 'free', 'skip', 'wide', 'styp', 'sidx', 'mfra'].includes(b.type)) bad();
  }
  if (!moov || !frames) bad(); const length = Math.max(frames * 1024, end);
  if (edit && (edit.from > length || (edit.length && edit.length * rate > (length - edit.from) * scale))) timing();
  return Math.ceil(length * 1000 / rate);
}

/** How long one Opus packet plays, from its first byte (RFC 6716, 3.1). */
export function opusMs(u, i, end) {
  if (end <= i) bad(); const c = u[i] >> 3; const ms = c < 12 ? [10, 20, 40, 60][c & 3] : c < 16 ? [10, 20][c & 1] : [2.5, 5, 10, 20][c & 3];
  const code = u[i] & 3; const n = code === 0 ? 1 : code < 3 ? 2 : (i + 1 < end ? u[i + 1] & 63 : bad()); if (!n || n * ms > 120) bad(); return n * ms;
}
function webm(u) {
  let i = 0; let tracks = 0; let ms = 0; let last = 0; let time = 0; let segments = 0;
  const id = () => { const x = u[i]; const n = x >= 0x80 ? 1 : x >= 0x40 ? 2 : x >= 0x20 ? 3 : x >= 0x10 ? 4 : bad(); let v = 0; for (let k = 0; k < n; k++) v = v * 256 + (u[i++] ?? bad()); return v; };
  const size = () => { const x = u[i] ?? bad(); let n = 1; while (n < 9 && !(x & (0x80 >> (n - 1)))) n++; if (n > 8) bad(); let v = x & ((0x80 >> (n - 1)) - 1); let ones = v === (0x80 >> (n - 1)) - 1; i++; for (let k = 1; k < n; k++) { const y = u[i++] ?? bad(); ones &&= y === 255; v = v * 256 + y; } return ones ? -1 : v; };
  const num = (a, b) => { let v = 0; for (let k = a; k < b; k++) v = v * 256 + u[k]; return v; };
  const block = (a, b) => { if (b - a < 5 || u[a] !== 0x81 || u[a + 3] & 6) bad(); last = Math.max(last, time + ((num(a + 1, a + 3) << 16) >> 16)); ms += opusMs(u, a + 4, b); };
  while (i < u.length) {
    const t = id(); const n = size(); const a = i; const b = n < 0 ? -1 : a + n; if (b > u.length) bad();
    if (t === 0x18538067 || t === 0x1f43b675 || t === 0xa0) { if (t === 0x18538067 && ++segments > 1) bad(); if (t === 0xa0 && b < 0) bad(); continue; } // Segment, Cluster, BlockGroup: their children follow
    if (b < 0) bad();
    if (t === 0x1654ae6b) { // Tracks
      let k = i; i = a; let found = 0; while (i < b) { const e = id(); const m = size(); if (m < 0 || i + m > b) bad(); k = i + m; if (e === 0xae) { found += 1; let kind = 0; let codec = ''; let no = 0; while (i < k) { const f = id(); const l = size(); if (l < 0 || i + l > k) bad(); if (f === 0x83) kind = num(i, i + l); if (f === 0xd7) no = num(i, i + l); if (f === 0x86) codec = String.fromCharCode(...u.subarray(i, i + Math.min(l, 40))); if (f === 0x6d80) bad(); i += l; } if (kind !== 2 || no !== 1 || codec.replace(/\0+$/, '') !== 'A_OPUS') bad(); } i = k; }
      if (found !== 1 || ++tracks > 1) bad();
    } else if (t === 0x1549a966) { const k = b; while (i < k) { const e = id(); const m = size(); if (m < 0 || i + m > k) bad(); if (e === 0x2ad7b1 && num(i, i + m) !== 1000000) bad(); i += m; } } // Info: milliseconds
    else if (t === 0xe7) { time = num(a, b); last = Math.max(last, time); } else if (t === 0xa3) block(a, b); else if (t === 0xa1) block(a, b);
    else if (![0x1a45dfa3, 0x114d9b74, 0x1c53bb6b, 0x1254c367, 0xec, 0x9b, 0xab, 0xa7, 0xfb, 0x75a2].includes(t)) bad();
    i = b;
  }
  if (!segments || tracks !== 1 || !ms) bad(); return Math.ceil(Math.max(ms, last));
}
/** { type, ms } of a recording, or null. */
export function soundOf(u) {
  try { if (u.length >= 12 && str(u, 4) === 'ftyp') return { type: 'audio/mp4', ms: mp4(u) }; if (u.length >= 4 && u32(u, 0) === 0x1a45dfa3) return { type: 'audio/webm', ms: webm(u) }; } catch (e) { if (e?.timing) return { timing: true }; /* not a recording */ } return null;
}
