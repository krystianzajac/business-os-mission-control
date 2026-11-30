// Who may see and message whom. Deny by default.
// CHAT_DOMAIN_AGENTS is JSON, exact lower-case domain to agent ids: {"example.com":["agent:gtm"]}.
// Missing, or wrong anywhere (a key written twice included), means no agents for anyone. An agent under
// two domains, or under one that is not in CHAT_ALLOWED_DOMAINS, is refused for everyone. A conversation
// never holds agents of two domains, whoever starts it. A directory person sees everything only with
// "chat_access": "all" in the directory; their domain and CHAT_ADMINS give them nothing here.
import { PRINCIPAL_RE } from '../../lib/envelope.js';
import { allowedDomains, isActive, isDomain, principalById } from '../../lib/attribution.js';
import { parseStrict } from '../../lib/strict-json.js';

const isAgent = (id) => typeof id === 'string' && id.startsWith('agent:');
export const seesAll = (p) => isActive(p) && typeof p.id === 'string' && p.id.startsWith('human:') && p.chat_access === 'all';

/** Returns { domainOf: Map(agent id -> its domain), refused: Set(agent id) }. */
export function domainAgents(raw, allowed) {
  const none = { domainOf: new Map(), refused: new Set() };
  let o;
  try { o = parseStrict(raw); } catch { return none; }
  if (!o || typeof o !== 'object') return none;
  const domainOf = new Map(); const refused = new Set();
  for (const [domain, agents] of Object.entries(o)) {
    if (!isDomain(domain) || !Array.isArray(agents) || !agents.every((a) => isAgent(a) && PRINCIPAL_RE.test(a))) return none;
    for (const a of new Set(agents)) {
      if (domainOf.has(a) || !allowed.includes(domain)) refused.add(a);
      domainOf.set(a, domain);
    }
  }
  return { domainOf, refused };
}

/** The access rules for one request. */
export function scopeFor(env, directory) {
  const { domainOf, refused } = domainAgents(env.CHAT_DOMAIN_AGENTS, allowedDomains(env.CHAT_ALLOWED_DOMAINS));
  const serves = (domain, agent) => domainOf.get(agent) === domain && !refused.has(agent);
  const byFlagged = (c) => c.domain === null && seesAll(principalById(directory, c.created_by));
  const scope = {
    refused: (id) => refused.has(id),
    agentDomain: (id) => domainOf.get(id) ?? null,
    /** The one domain these agents belong to, null for a single unlisted agent, undefined for a mixture or none. */
    groupOf(ids) {
      const d = new Set(ids.map(scope.agentDomain));
      return d.size === 1 && (ids.length === 1 || !d.has(null)) ? [...d][0] : undefined;
    },
    /** May the caller see this agent (directory, summary)? */
    seesAgent: (me, id) => isAgent(id) && (me.all || serves(me.domain, id)),
    /** May the caller message this agent? */
    messages: (me, id) => scope.seesAgent(me, id) && !refused.has(id),
    /** May the caller open this conversation? Participation first, then the domain rules. */
    opens(me, c) {
      if (!c.participants.includes(me.principal)) return false;
      if (c.kind === 'group') return scope.company(me, c);
      const agents = c.participants.filter(isAgent);
      if (scope.groupOf(agents) === undefined) return false; // no agent, or agents of two domains: nobody
      if (me.kind === 'agent') return scope.live(c) && (byFlagged(c) || (!!c.domain && c.domain === c.agents_domain));
      return me.all || ((c.domain === me.domain || byFlagged(c)) && agents.every((a) => serves(me.domain, a)));
    },
    /** Is the caller of the company a group belongs to? Nobody else's place in the list or status matters. */
    company: (me, c) => !!c.domain && (me.kind === 'agent' ? scope.agentDomain(me.principal) === c.domain && !refused.has(me.principal) : me.all || me.domain === c.domain),
    /** Do the agents still belong where they did when it started, and is each of them allowed? */
    live(c) {
      const agents = c.participants.filter(isAgent);
      return scope.groupOf(agents) === c.agents_domain && !agents.some((a) => refused.has(a));
    },
  };
  return scope;
}
