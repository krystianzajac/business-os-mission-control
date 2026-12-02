// The fields a record's owner writes for the founder. Read strictly: a value that is missing, empty,
// of another type or not on the list is null, "not known". Nothing is worked out from another field, and there is no default.
import { plainText } from './html.mjs';

const own = (r, k) => (r !== null && typeof r === 'object' && !Array.isArray(r) && Object.hasOwn(r, k) ? r[k] : undefined);
/** One sentence of at most 120 characters on one line, as written. Text that a reader would not see is not a sentence. */
function sentence(v) {
  if (typeof v !== 'string' || v !== v.trim() || !v || [...v].length > 120 || /[\n\r\t]/.test(v) || plainText(v) !== v) return null;
  return /[.!?]\s+\S/.test(v) || /^([-*]|\d+[.)])\s/.test(v) ? null : v;
}
const known = (names, id) => typeof id === 'string' && !!names && typeof names.has === 'function' && names.has(id) && /^(agent|human):[a-z0-9-]+$/.test(id);
const FULL = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?(Z|[+-]([01]\d|2[0-3]):[0-5]\d)$/;
/** A full time with its zone that is a real day, or exactly "none". */
function time(v) {
  if (v === 'none') return 'none';
  if (typeof v !== 'string' || !FULL.test(v) || !Number.isFinite(Date.parse(v))) return null;
  const [y, m, d] = v.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDate() === d ? v : null;
}
/** One value, or one per option: an object with exactly the options as its keys. A missing or extra key: not known, for that answer or for all. */
function perAnswer(v, options, read) {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return { all: read(v), by: null };
  const opts = Array.isArray(options) ? options.filter((o) => typeof o === 'string') : [];
  if (!opts.length || Object.keys(v).some((k) => !opts.includes(k))) return { all: null, by: null };
  return { all: null, by: new Map(opts.map((o) => [o, Object.hasOwn(v, o) ? read(v[o]) : null])) };
}
export const turn = (r, names) => { const v = own(r, 'turn'); return v === 'founder' || known(names, v) ? v : null; };
export const youDo = (r) => sentence(own(r, 'you_do'));
export const minutes = (r) => { const v = own(r, 'minutes'); return Number.isInteger(v) && v >= 1 && v <= 480 ? v : null; };
/** next_step and next_by for one answer, or before any answer when `answer` is undefined. */
export function next(r, answer) {
  const pick = (x) => (x.by ? (answer === undefined ? null : x.by.get(answer) ?? null) : x.all);
  return { step: pick(perAnswer(own(r, 'next_step'), own(r, 'options'), sentence)), by: pick(perAnswer(own(r, 'next_by'), own(r, 'options'), time)) };
}
/** "none" only when someone wrote it; the id only when exactly one open card has it. */
export const founderAction = (r, openIds) => { const v = own(r, 'founder_action'); return v === 'none' ? 'none' : typeof v === 'string' && v && (openIds || []).filter((x) => x === v).length === 1 ? v : null; };
export const about = (r) => sentence(own(r, 'about'));
