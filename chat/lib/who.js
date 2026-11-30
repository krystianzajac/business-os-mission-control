// The kind of principal and its domain, both from the server. Shown on the profile always, and beside a name whenever it matters.
import { shortId } from './attribution.js';
const KIND = { human: 'Person', agent: 'Agent', service: 'Service' };
const entry = (id, directory) => (directory?.principals || []).find((x) => x.id === id);
export function whoTag(id, directory, me = null) {
  const kind = KIND[String(id || '').split(':')[0]] || 'Unknown';
  if (me && me.principal === id) return `${kind} · ${me.domain || 'no domain'}`;
  const p = entry(id, directory);
  return `${kind} · ${p ? p.domain || 'no domain' : 'not in the directory'}`;
}
const LIKE = { ł: 'l', ø: 'o', đ: 'd', ð: 'd', ß: 'ss', æ: 'ae', œ: 'oe', þ: 'p', ı: 'i', ȷ: 'j', ĸ: 'k', ɑ: 'a', ɡ: 'g' };
/** A name as the eye takes it: case, accents, spaces and the letters that pass for one another are one. */
const seen = (name) => String(name || '').normalize('NFKD').toLowerCase().replace(/[łøđðßæœþıȷĸɑɡ]/g, (c) => LIKE[c]).replace(/\p{M}|[^\p{L}\p{N}]/gu, '').replace(/rn/g, 'm').replace(/vv/g, 'w').replace(/cl/g, 'd').replace(/[1|i]/g, 'l').replace(/0/g, 'o').replace(/5/g, 's').replace(/8/g, 'b').replace(/3/g, 'e').replace(/9/g, 'g');
/** Latin letters, also with the accents of a language (Łukasz, Żaneta, Muñoz). Other scripts, letters that only look Latin, stray accents and invisible characters are not. */
const plain = (name) => [...String(name || '').normalize('NFC')].every((c) => /^[A-Za-z0-9 .,'’()&/_-]$/.test(c) || /^[łŁøØđĐßæÆœŒ]$/.test(c) || (/^\p{Script=Latin}$/u.test(c) && /^[A-Za-z]\p{M}+$/u.test(c.normalize('NFD'))));
/**
 * What must stand beside a name, or '' when nothing needs to: someone who is not in the directory, whose domain is not the
 * reader's own or not known, whose name is not in plain Latin letters, or whose name looks like another one (then the id too).
 */
export function tagNeeded(id, directory, me = null) {
  const tag = whoTag(id, directory, me);
  if (me && me.principal === id) return '';
  const p = entry(id, directory); const name = p?.display_name || shortId(id);
  const twin = [...(directory?.principals || []), ...(me ? [{ id: me.principal, display_name: me.name }] : [])].some((x) => x.id !== id && seen(x.display_name || shortId(x.id)) === seen(name));
  if (twin) return `${tag} · ${id}`;
  return !p || !p.domain || !me?.domain || p.domain !== me.domain || !plain(name) ? tag : '';
}
