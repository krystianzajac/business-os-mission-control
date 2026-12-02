// Is this exactly one of Agent Chat's agent routes? Everything here answers "no" unless it is certain.
// Two independent rules, and both must hold: the address is already in its fully normalised form, and it
// matches a fixed list in which ids hold letters, digits and hyphens only.
const ID = '[A-Za-z0-9-]{1,64}';
const ROUTES = [
  ['GET', /^\/chat\/api\/agent\/inbox$/],
  ['GET', /^\/chat\/api\/agent\/conversations$/],
  ['GET', new RegExp(`^/chat/api/agent/conversations/${ID}/messages$`)],
  ['POST', new RegExp(`^/chat/api/agent/conversations/${ID}/messages$`)],
  ['GET', new RegExp(`^/chat/api/agent/files/${ID}/[1-4]$`)],
];

/** The path with every escape decoded (repeatedly), backslashes and repeated slashes folded, dots resolved. */
export function normalisePath(path) {
  let p = String(path);
  for (let i = 0; i < 10; i++) {
    let d; try { d = decodeURIComponent(p); } catch { return null; }
    if (d === p) break;
    p = d;
  }
  const out = [];
  for (const s of p.replace(/\\/g, '/').split('/')) {
    const t = s.replace(/;.*$/, '').replace(/[.\s]+$/, (m) => (/^\.{1,2}$/.test(s) ? m : ''));
    if (t === '' || t === '.') continue;
    if (t === '..') out.pop(); else out.push(t);
  }
  return `/${out.join('/')}`;
}

export function agentRoute(method, url) {
  // The path as it stands in the address, not as a URL parser would tidy it. No user, query or fragment.
  const m = /^https?:\/\/[A-Za-z0-9.:-]+(\/[^?#]*)$/.exec(String(url));
  if (!m || normalisePath(m[1]) !== m[1]) return false;
  return ROUTES.some(([verb, re]) => verb === method && re.test(m[1]));
}
