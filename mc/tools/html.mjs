// Every value put into a page is escaped here, unless it was itself made by html``. There is no other way to make markup.
class Markup { constructor(s) { this.s = s; } toString() { return this.s; } }
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** Text as a reader sees it: no control, bidirectional or invisible characters, which could reorder or hide words. Ranges of code points. */
const UNSEEN = [[0, 8], [11, 31], [127, 159], [0xad, 0xad], [0x34f, 0x34f], [0x61c, 0x61c], [0x115f, 0x1160], [0x17b4, 0x17b5], [0x180b, 0x180f], [0x200b, 0x200f], [0x2028, 0x202e],
  [0x2060, 0x206f], [0x3164, 0x3164], [0xfe00, 0xfe0f], [0xfeff, 0xfeff], [0xffa0, 0xffa0], [0xfff9, 0xfffb], [0x1d173, 0x1d17a], [0xe0000, 0xe0fff]];
export const plainText = (v) => [...String(v ?? '')].filter((c) => !UNSEEN.some(([a, b]) => c.codePointAt(0) >= a && c.codePointAt(0) <= b)).join('');
const put = (v) => (v instanceof Markup ? v.s : Array.isArray(v) ? v.map(put).join('') : v === null || v === undefined || v === false ? '' : plainText(v).replace(/[&<>"']/g, (c) => ESC[c]));
/** An attribute value sign for sign, only escaped. For what is sent back and compared: nothing is taken out of it. */
export const exact = (v) => new Markup(String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]));
/** Every sign can be seen, and the value comes through a page and the server as it is: no control, direction or invisible sign, no space at an end. A selector after the sign it belongs to is an ordinary emoji's. */
export const whole = (v) => { if (typeof v !== 'string' || v === '' || v !== v.trim() || /[\s]/.test(v.replace(/ /g, ''))) return false; const rest = v.replace(/([\p{Extended_Pictographic}0-9#*])\ufe0f/gu, '$1'); return !/[\p{Default_Ignorable_Code_Point}\p{Cf}\p{Co}\p{Cn}\p{Cc}\p{Cs}\u2800\u115f\u1160\u3164\uffa0]/u.test(rest) && plainText(rest) === rest; };
export const html = (parts, ...values) => new Markup(parts.reduce((out, p, i) => out + p + (i < values.length ? put(values[i]) : ''), ''));
/** For this project's own constant text (styles, scripts) only, never for anything read from a record. */
export const constant = (s) => new Markup(s);
