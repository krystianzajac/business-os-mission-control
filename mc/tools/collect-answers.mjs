// Adds new For you answers to the local record. Reads the body of GET /api/answers on stdin; no network, no credentials.
//   node tools/collect-answers.mjs answers.jsonl < body.json
// Prints one NEW_ANSWER line per new answer and one NEW_NOTE line per new note; a note is kept under its own id, `<card>/note`. Exit 1: source or file unreadable, nothing written. Exit 2: some record could
// not be read; the others were added. After a whole read it writes when that read began (the API's `read_at`) to answers.read, beside
// answers.jsonl and nowhere else. Exit 3: the answers were added, but that time could not be written.
import { randomBytes } from 'node:crypto';
import { readFileSync, appendFileSync, existsSync, openSync, writeFileSync, fsyncSync, closeSync, renameSync, unlinkSync } from 'node:fs';

/** The mark beside answers.jsonl says how the last try went: when a whole read began, or "incomplete" and when. It replaces the one before. False: it could not be written, and no older success was left. */
function mark(line) {
  if (!file || !file.endsWith('.jsonl')) return true;
  const to = file.replace(/\.jsonl$/, '.read'); const tmp = `${to}.${process.pid}.${randomBytes(8).toString('hex')}`; let made = false;
  try { const f = openSync(tmp, 'wx', 0o600); made = true; try { writeFileSync(f, `${line}\n`); fsyncSync(f); } finally { closeSync(f); } renameSync(tmp, to); return true; } catch {
    if (made) try { unlinkSync(tmp); } catch { /* it stays, unread */ }
    try { unlinkSync(to); } catch { /* said by the exit code */ }
    console.error('collect-answers: the read time could not be written'); return false;
  }
}
const incompleteNow = () => `incomplete ${new Date().toISOString()}`;
const file = process.argv[2];
const fail = (why) => { console.error(`collect-answers: ${why}`); if (file) mark(incompleteNow()); process.exit(1); };
if (!file) fail('usage: collect-answers.mjs answers.jsonl < body.json');
let answers; let notes = []; let hidden = 0; let incomplete = false; let readAt = null; try { const b = JSON.parse(readFileSync(0, 'utf8')); answers = b.answers; if (b.notes !== undefined) notes = b.notes; hidden = Number.isInteger(b.unreadable) && b.unreadable > 0 ? b.unreadable : 0; incomplete = hidden > 0 || b.complete === false; if (b.unreadable === 0 && b.complete === true) readAt = b.read_at; } catch { fail('the source could not be read'); }
if (!Array.isArray(answers)) fail('the source has no list of answers');
if (!Array.isArray(notes)) fail('the source has no list of notes');
let text; let have; try { text = existsSync(file) ? readFileSync(file, 'utf8') : ''; have = text.split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l)); if (!have.every((a) => a !== null && typeof a === 'object' && !Array.isArray(a))) throw new Error('row'); } catch { fail('the local record could not be read'); }

const readable = (a) => a !== null && typeof a === 'object' && [a.id, a.answer, a.at].every((x) => typeof x === 'string' && x) && Number.isFinite(Date.parse(a.at));
/** What makes an answer the same one. A repeat that overwrote itself has a new time, so with a request id the time does not count. */
const key = (a) => JSON.stringify([a.id, a.answer, a.note || '', a.occurrence_id ?? null, a.request_id ?? null, a.request_id ? null : a.at]);
const seen = new Set(have.map(key));
/** Two answers are about the same ask when the id is the same and they do not name two different occurrences (the old shape names none). */
const sameAsk = (a, b) => a.id === b.id && (a.occurrence_id == null || b.occurrence_id == null || a.occurrence_id === b.occurrence_id);
const known = have.filter((a) => a && Number.isFinite(Date.parse(a.at)));
const note = (a) => known.push(a);
/** The newest answer so far about the same ask, by the server's time. */
/** Answers are ordered by the time of the tap; arrival only breaks ties. The old shape has no tap time: then arrival. */
const tap = (a) => (typeof a.tapped_at === 'string' && Number.isFinite(Date.parse(a.tapped_at)) ? Date.parse(a.tapped_at) : Date.parse(a.at));
const later = (x, y) => tap(x) - tap(y) || Date.parse(x.at) - Date.parse(y.at);
const newestOf = (a) => known.filter((x) => sameAsk(a, x)).reduce((n, x) => (!n || later(x, n) >= 0 ? x : n), null);
/** A note is known by its identity and nothing else. An answer is news when new, or a return to an earlier answer: known, but later than a different one that is the newest now. */
const isNews = (a) => { if (a.kind === 'note') return !seen.has(key(a)); const n = newestOf(a); return !seen.has(key(a)) || (!!n && key(n) !== key(a) && later(a, n) > 0); };
const oneLine = (s) => String(s).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').trim();
let bad = hidden;
const isNote = (a) => readable(a) && a.kind === 'note' && typeof a.note === 'string' && a.note !== '' && typeof a.about === 'string' && /^[A-Z]{2}-[A-Z]{3}-\d{3}$/.test(a.about) && a.id === `${a.about}/note`;
const fresh = [...answers.map((a) => [a, readable(a) && a.kind === undefined]), ...notes.map((a) => [a, isNote(a)])].filter(([, ok]) => ok || (bad++, false)).map(([a]) => a).sort(later).filter((a) => { if (!isNews(a)) return false; seen.add(key(a)); note(a); return true; });
try { if (fresh.length || !existsSync(file)) appendFileSync(file, (text && !text.endsWith('\n') ? '\n' : '') + fresh.map((a) => `${JSON.stringify(a)}\n`).join(''), { flush: true }); } catch { fail('the local record could not be written'); }
for (const a of fresh) console.log(a.kind === 'note' ? `NEW_NOTE ${oneLine(a.at)} ${oneLine(a.about)}: ${oneLine(a.note)}` : `NEW_ANSWER ${oneLine(a.at)} ${oneLine(a.id)}: ${oneLine(a.answer)}${a.note ? ` | note: ${oneLine(a.note)}` : ''}`);
const full = (t) => typeof t === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(t) && Number.isFinite(Date.parse(t)) && new Date(t).toISOString() === t && Date.parse(t) <= Date.now() + 60e3;
if (bad || incomplete) { console.error(`collect-answers: incomplete: ${bad} record${bad === 1 ? '' : 's'} could not be read`); process.exit(mark(incompleteNow()) ? 2 : 3); }
if (!mark(full(readAt) ? readAt : incompleteNow())) process.exit(3);
