// Who sent a message. The server stores the author principal from a verified identity
// (Cloudflare Access for people, an API key for agents), so the directory supplies names and roles.
// An author the directory does not know is shown as "sender not verified".

export const principalById = (directory, id) => (directory?.principals || []).find((p) => p.id === id) || null;
/** Only these statuses may act. Anything else, including a spelling this code does not know, may not. */
export const isActive = (p) => !!p && (p.status === 'ACTIVE' || p.status === 'DEGRADED');
export const shortId = (id) => String(id || 'unknown').replace(/^\w+:/, '');

/** Returns { principal, name, role, verified, note }. */
export function attribute(author, envelope, directory) {
  const p = principalById(directory, author);
  if (!p) return { principal: author || null, name: shortId(author), role: '', verified: false, note: 'Not in the agent directory, sender not verified' };
  const out = { principal: p.id, name: p.display_name || shortId(p.id), role: p.role || '', verified: true, note: '' };
  if (envelope && typeof envelope.from === 'string' && envelope.from !== p.id) return { ...out, verified: false, note: `Envelope claims ${envelope.from}, sender not verified` };
  return out;
}

// ASCII only: String.toLowerCase() would fold letters such as the Kelvin sign into somebody else's address.
export const asciiLower = (s) => String(s).replace(/[A-Z]/g, (c) => c.toLowerCase());
const DOMAIN = '[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+';
const EMAIL_RE = new RegExp(`^[a-z0-9.!#$%&'*+/=?^_\`{|}~-]+@${DOMAIN}$`);
const DOMAIN_RE = new RegExp(`^${DOMAIN}$`);

/** The one form of an address used for identity: plain ASCII, lower case, at most 254 characters; else null. */
export function canonicalEmail(email) {
  const e = asciiLower(email ?? '');
  return e.length <= 254 && EMAIL_RE.test(e) ? e : null;
}
export const isDomain = (d) => typeof d === 'string' && DOMAIN_RE.test(d);
// Dots and a +suffix often reach the same mailbox. Used only to refuse: a suspended person's variants.
const mailbox = (e) => `${e.slice(0, e.lastIndexOf('@')).replace(/\+.*$/, '').replace(/\./g, '')}@${e.slice(e.lastIndexOf('@') + 1)}`;
const domainOf = (email) => email.slice(email.lastIndexOf('@') + 1);
const emailsOf = (p) => (Array.isArray(p.emails) ? p.emails : []).map(canonicalEmail).filter(Boolean);
const isHuman = (p) => typeof p?.id === 'string' && p.id.startsWith('human:');

/**
 * Principal id for a person who is not in the directory: the whole SHA-256 of the whole address, in
 * base32 (54 characters with the prefix, within the schema's 63). Nothing is dropped or truncated.
 */
export async function memberId(canonical) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`business-os-chat member v1:${canonical}`)));
  let out = ''; let acc = 0; let bits = 0;
  for (const b of bytes) {
    acc = (acc << 8) | b; bits += 8;
    while (bits >= 5) { bits -= 5; out += 'abcdefghijklmnopqrstuvwxyz234567'[(acc >> bits) & 31]; }
  }
  if (bits) out += 'abcdefghijklmnopqrstuvwxyz234567'[(acc << (5 - bits)) & 31];
  return `human:m-${out}`;
}

const nameKey = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]/gu, '');
const STATUSES = ['ACTIVE', 'DEGRADED', 'UNKNOWN', 'SUSPENDED', 'RETIRED'];
/**
 * Is this directory person malformed? `emails` must be there and hold only readable addresses, and the status
 * must be one the schema knows. Otherwise a suspended person whose address is misspelt would miss their own
 * entry and come back as an ordinary member, so the caller refuses the whole directory. For the same reason
 * someone who is not active must have at least one address.
 */
export const personError = (p) => isHuman(p) && !(Array.isArray(p.emails) && p.emails.every((e) => typeof e === 'string' && canonicalEmail(e)) && STATUSES.includes(p.status) && (isActive(p) || p.emails.length > 0));

/** Directory name, with the email's domain when another person in the directory has the same-looking name. */
export function shownName(p, directory, email = emailsOf(p)[0]) {
  const name = p.display_name || shortId(p.id);
  const twin = email && (directory?.principals || []).some((x) => x !== p && isHuman(x) && nameKey(x.display_name || shortId(x.id)) === nameKey(name));
  return twin ? `${name} (${domainOf(email)})` : name;
}

/**
 * Map a verified email to a person. Identity is the full address. Only an explicit directory `emails`
 * entry yields a directory principal; any other address on an allowed domain (exact match) becomes a
 * member whose id comes from the whole address and whose name shows it. Both need an allowed domain.
 */
export async function humanForEmail(email, directory, allowed = []) {
  const domains = allowedDomains(allowed.join(','));
  const e = canonicalEmail(email);
  if (!e || !domains.includes(domainOf(e))) return null; // listed or not, the domain must be allowed
  const listed = (directory?.principals || []).filter((x) => isHuman(x) && emailsOf(x).includes(e));
  if (listed.length > 1) return null; // ambiguous: one address, two people
  if (listed[0] && directory.principals.filter((x) => x?.id === listed[0].id).length > 1) return null; // repeated id
  const p = listed[0];
  if (p) return !isActive(p) ? null : { id: p.id, name: shownName(p, directory, e), role: p.role, domain: domainOf(e) };
  if ((directory?.principals || []).some((x) => isHuman(x) && !isActive(x) && emailsOf(x).map(mailbox).includes(mailbox(e)))) return null;
  const id = await memberId(e);
  if (principalById(directory, id)) return null; // never let a stranger land on a directory identity
  return { id, name: e, role: 'member', domain: domainOf(e) };
}

/** Every entry of the CHAT_ALLOWED_DOMAINS setting that is a plain exact domain. */
export const allowedDomains = (raw) => String(raw || '').split(',').map((d) => asciiLower(d).trim()).filter(isDomain);

/**
 * Directory without private fields (emails, transports) for the browser, with each principal's domain.
 * knownDomain(p) gives an agent's or the caller's; another person's comes from their first address.
 */
export function publicDirectory(directory, knownDomain = () => null) {
  const domain = (p) => knownDomain(p) ?? (isHuman(p) && emailsOf(p).length ? domainOf(emailsOf(p)[0]) : null);
  // Named fields only, plain text only, nested objects field by field: nothing in the directory travels by default.
  const only = (o, ...keys) => Object.fromEntries(keys.filter((k) => typeof o?.[k] === 'string').map((k) => [k, o[k]]));
  return { schema_version: typeof directory?.schema_version === 'string' ? directory.schema_version : '0.1', principals: (directory?.principals || []).map((p) => ({
    ...only({ ...p, display_name: isHuman(p) ? shownName(p, directory) : p.display_name }, 'id', 'display_name', 'role', 'tagline', 'vendor', 'model', 'status'),
    domain: domain(p), wake: only(p.wake && typeof p.wake === 'object' && !Array.isArray(p.wake) ? p.wake : {}, 'mode', 'cadence') })) };
}
