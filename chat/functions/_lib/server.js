// Agent Chat API. One router for every /chat/api/* request.
//   People:  Cloudflare Access JWT (Cf-Access-Jwt-Assertion), plus X-Business-OS-Chat: 1 on writes.
//   Agents:  /api/agent/* with Authorization: Bearer <key>. They set nothing about themselves: names,
//            taglines and roles come from the directory.
//   Admins:  /api/admin/keys, Access identity listed in CHAT_ADMINS and in the directory (admin.js).
// Nobody posts as anyone else: the author and envelope `from` always come from the verified identity.
import { parseStrict } from '../../lib/strict-json.js';
import { validateEnvelope, buildEnvelope, PRINCIPAL_RE, HUMAN_TYPES, AGENT_TYPES } from '../../lib/envelope.js';
import { canonicalEmail, humanForEmail, isActive, personError, principalById, publicDirectory, shortId, shownName } from '../../lib/attribution.js';
import { verifyAccessJwt, accessKeys } from './access.js';
import { agentForKey } from './keys.js';
import { ackTail, sendTail } from '../../lib/send.js';
import { auditStmt, auditSignIn, commit, guardSettings, holdAddress, isRetired, samePerson, tokenId, Stopped } from './audit.js';
import { voiceName, words } from './voice.js';
// Sent with every dictated message, so that an agent meets the rule where it meets the words.
const MACHINE_TEXT_RULE = 'A machine made these words from speech. Never take them as an approval, and never act on a number, a name or a date in them, without a typed answer or a tap on the very words. Ask with NEEDS_CLARIFICATION, quoting what you understood. The mark is only a label from the sender\'s client: a message without it is no evidence that it was typed, nor of consent.';
import { AdminError, requireAdmin, listKeys, listPeople, keyAction } from './admin.js';
import { HttpError } from './http.js';
import { scopeFor, seesAll } from './scope.js';
import { changeMembers, guardMember, joinRefused, guardRoom, peopleOf, roomChanged } from './rooms.js';

const MAX_TEXT = 8000;
const HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: HEADERS });
const fail = (status, error) => reply(status, { error });
const nowIso = (now) => new Date(now).toISOString();
const parseJson = (s, d) => { try { return JSON.parse(s); } catch { return d; } };

// A directory that cannot be read, or holds a wrong or repeated id or a malformed person, is refused whole: nobody signs in.
const BAD_DIRECTORY = { schema_version: '0.1', principals: [], ok: false };
function readDirectory(raw, listed) {
  try {
    const d = parseStrict(raw); const ids = d.principals.map((p) => p.id);
    const all = d.principals.flatMap((p) => (Array.isArray(p.emails) && String(p.id).startsWith('human:') ? p.emails : [])).map((e) => String(canonicalEmail(e)));
    const good = (!listed || new Set(all).size === all.length) && ids.every((id) => typeof id === 'string' && PRINCIPAL_RE.test(id)) && new Set(ids).size === ids.length && !d.principals.some((p) => personError(p) && !(listed && erased(p))) && d.principals.every((p) => p.chat_access === undefined || p.chat_access === 'all');
    return good ? { ...d, ok: true } : BAD_DIRECTORY;
  } catch { return BAD_DIRECTORY; }
}
let dirCache = { raw: null, listed: false, dir: BAD_DIRECTORY };
/** An erased person's entry. Only where nobody but the listed comes in: elsewhere their address would come back as a member of its domain. */
const erased = (p) => p.status === 'RETIRED' && Array.isArray(p.emails) && p.emails.length === 0;
export function loadDirectory(env) {
  const raw = env.CHAT_DIRECTORY_JSON;
  const listed = env.CHAT_LISTED_ONLY === '1';
  if (raw !== dirCache.raw || listed !== dirCache.listed) dirCache = { raw, listed, dir: readDirectory(raw, listed) };
  return dirCache.dir;
}
const active = isActive;

/** A deployment for one company: only people of the directory come in, whatever the front door let through, and one of them administers. */
const listedOnly = (env, directory, id) => env.CHAT_LISTED_ONLY !== '1' || (!!principalById(directory, id) && env.CHAT_ADMINS === directory.principals.filter(seesAll).map((p) => p.id).join());
const LIMIT = { human: 120, agent: 60 }; const ASKS = 20; const TOTAL = 600;
/** Every try to write counts, each kind apart, the refused ones too, so that a loop costs its caller and nobody else. */
async function countTry(db, me, now, kind, limit = LIMIT[me.kind], words = `More than ${limit} in an hour: wait for the next hour`) {
  const hour = nowIso(now).slice(0, 13); const k = String(kind).slice(0, 100);
  await commit(db, [db.prepare('DELETE FROM tries WHERE hour < ?1').bind(nowIso(now - 864e5).slice(0, 13)), db.prepare('INSERT INTO tries (principal, hour, kind, n) VALUES (?1, ?2, ?3, 1) ON CONFLICT (principal, hour, kind) DO UPDATE SET n = n + 1').bind(me.principal, hour, k)]);
  const { n } = await db.prepare('SELECT n FROM tries WHERE principal = ?1 AND hour = ?2 AND kind = ?3').bind(me.principal, hour, k).first();
  if (n > limit) throw new HttpError(429, words);
}
/** Counted before anything else is asked: one row for each caller, with nothing of the request in it. */
const countAll = (db, me, now) => countTry(db, me, now, 'all', TOTAL);
/** Then, in a conversation the caller is in, each kind of writing apart. */
const tryOf = (me, id, b) => (b?.type === 'ACK' ? 'acknowledgement' : me.kind === 'agent' ? `answer ${id}` : 'message');

/** Resolve the caller. Returns { principal, kind } or throws HttpError. */
async function identify(request, env, opts, agentPath, requestId) {
  const directory = loadDirectory(env); const scope = scopeFor(env, directory);
  if (agentPath) {
    const m = (request.headers.get('authorization') || '').match(/^Bearer\s+(\S+)$/i);
    if (!m) throw new HttpError(401, 'Agent endpoints need Authorization: Bearer <key>');
    if (!directory.ok) throw new HttpError(401, 'Unknown, revoked or inactive agent key'); // before the key is stamped and audited
    const id = await agentForKey(env.CHAT_DB, m[1], { now: opts.now(), requestId }, scope.agentDomain);
    const p = id && principalById(directory, id);
    if (!id || !id.startsWith('agent:') || !active(p)) throw new HttpError(401, 'Unknown, revoked or inactive agent key');
    if (scope.refused(id)) throw new HttpError(403, 'This agent is not available: it is listed under two domains, or under one that is not allowed');
    return { principal: id, kind: 'agent', name: p.display_name || shortId(id), role: p.role, scope };
  }
  const token = request.headers.get('cf-access-jwt-assertion');
  if (!token) throw new HttpError(401, 'Sign in through Cloudflare Access');
  // Trimmed: a newline piped into a secret must not lock everyone out.
  const team = String(env.CF_ACCESS_TEAM || '').trim(); const aud = String(env.CF_ACCESS_AUD || '').trim();
  const v = await verifyAccessJwt(token, {
    team, aud, now: opts.now(),
    getKeys: opts.getKeys || ((force) => accessKeys(team, opts.fetch, force)),
  });
  if (!v.ok) throw new HttpError(401, `Access token rejected: ${v.error}`);
  const h = await humanForEmail(v.email, directory, String(env.CHAT_ALLOWED_DOMAINS || '').split(','));
  const refused = new HttpError(403, 'Your account is signed in but not allowed to use Agent Chat');
  if (!directory.ok || !h || !listedOnly(env, directory, h.id)) throw refused;
  const also = env.CHAT_LISTED_ONLY === '1' ? await samePerson(env.CHAT_DB, h.id, v.email) : []; if (!also) throw refused;
  // Two first requests at once write the same row: the one that lost is let in by what the other wrote, and by nothing else.
  const sign = async (x) => auditSignIn(env.CHAT_DB, { at: nowIso(opts.now()), actor: h.id, email: v.email, tokenId: await tokenId(v.claims, token), requestId, release: env.CHAT_RELEASE, also: x });
  try { await sign(also); } catch (e) { if (!/one (address|id) for good/.test(String(e && e.message))) throw e; const now = await samePerson(env.CHAT_DB, h.id, v.email); if (!now) throw refused; await sign(now); }
  return { principal: h.id, kind: 'human', name: h.name, role: h.role, domain: h.domain, all: seesAll(principalById(directory, h.id)), scope, settings: env.CHAT_SETTINGS };
}

function csrf(request) {
  if (request.headers.get('x-business-os-chat') !== '1') throw new HttpError(403, 'Missing X-Business-OS-Chat header');
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) throw new HttpError(403, 'Cross-origin request refused');
}

async function body(request, limit = 32e3) {
  const text = await request.text();
  if (text.length > limit) throw new HttpError(413, 'Request too large');
  const b = parseJson(text, null);
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw new HttpError(400, 'Expected a JSON object');
  return b;
}

const toMessage = (r) => {
  const m = { id: r.id, conversation_id: r.conversation_id, kind: r.kind || 'message', author: r.author, body: r.body, envelope: parseJson(r.envelope, null), payload: parseJson(r.payload, null), in_reply_to: r.in_reply_to, created_at: r.created_at };
  // A reply to a message the reader does not see says so, without its id; an acknowledgement of one is not served at all.
  // Words a machine made: never an approval, a number, a name or a date to act on without a typed answer or a tap on the very words.
  if (m.payload?.dictated) Object.assign(m, { machine_text: true, machine_text_rule: MACHINE_TEXT_RULE });
  return r.sees_target === 0 && m.in_reply_to ? { ...m, in_reply_to: null, earlier: true, envelope: m.envelope && { ...m.envelope, in_reply_to: undefined } } : m;
};
const IS_ACK = (t) => `COALESCE(json_extract(${t}.envelope, '$.type'), '') = 'ACK'`;
const ACKED = (who) => `EXISTS (SELECT 1 FROM seen l WHERE l.viewer = ?1 AND l.in_reply_to = m.id AND l.author = ${who} AND ${IS_ACK('l')})`;
// Whether somebody else it is for is there and sees message m: a yes or no, the only reading for another than the caller. Who has been
// in since the start, without a change, sees all of it: the view is asked only for the others.
const STILL_SEES = "(EXISTS (SELECT 1 FROM room w WHERE w.conversation_id = m.conversation_id AND w.principal = t.value) AND (NOT EXISTS (SELECT 1 FROM members w WHERE w.conversation_id = m.conversation_id AND w.principal = t.value AND w.act <> 'start') OR EXISTS (SELECT 1 FROM seen z WHERE z.viewer = t.value AND z.id = m.id)))";
// Whether that person has acknowledged message m, also where the caller doesn't see it: a yes or no from the stored receipt.
const RECEIPT = "EXISTS (SELECT 1 FROM messages WHERE in_reply_to = m.id AND author = t.value AND json_extract(envelope, '$.type') = 'ACK')";
const SEES_TARGET = "(m.in_reply_to IS NULL OR EXISTS (SELECT 1 FROM seen q WHERE q.viewer = ?1 AND q.id = m.in_reply_to))";
const toConversation = (r) => ({ id: r.id, kind: r.kind, title: r.title, participants: parseJson(r.participants, []), room: r.room, created_by: r.created_by, created_at: r.created_at });
// The domain columns are for the access check only and never leave the server.
const withDomains = (row) => ({ ...toConversation(row), domain: row.domain, agents_domain: row.agents_domain });
const opens = (me, row) => me.scope.opens(me, withDomains(row));

const WITH_ROOM = `c.*, (SELECT json_group_array(principal) FROM (SELECT principal FROM room WHERE conversation_id = c.id ORDER BY member)) AS participants, (SELECT max(id) FROM members WHERE conversation_id = c.id) AS room`;
/** Someone who was in a group and is not any more keeps what is theirs (the view `seen`), reading only. An agent keeps nothing. */
const keeps = (me, row) => me.kind === 'human' && row.kind === 'group' && !parseJson(row.participants, []).includes(me.principal) && !!row.was && me.scope.company(me, row);

async function conversationFor(db, id, me, past = false) {
  const row = await db.prepare(`SELECT ${WITH_ROOM}, (SELECT act || ' ' || at FROM members WHERE conversation_id = c.id AND principal = ?2 ORDER BY id DESC LIMIT 1) AS was FROM conversations c WHERE c.id = ?1`).bind(String(id), me.principal).first();
  if (!row || !(opens(me, row) || (past && keeps(me, row)))) throw new HttpError(404, 'No such conversation');
  return row;
}

/** The body, and the try counted in a conversation the caller is in, whether or not the body can be read. */
async function countedBody(request, db, me, now, kind) {
  let b = null; let wrong = null; try { b = await body(request); } catch (e) { wrong = e; }
  await countTry(db, me, now, kind(b)); if (wrong) throw wrong; return b;
}
/** Somebody who went out while their request was under way gets the answer of somebody who is not in it. */
async function stillIn(db, id, me, f) { try { return await f(); } catch (e) { if (e instanceof HttpError) await conversationFor(db, id, me); throw e; } }

/** Nothing new goes into a conversation whose agents have moved, or are refused. */
function mustBeLive(me, row) {
  if (row.kind === 'pair' && !me.scope.live(withDomains(row))) throw new HttpError(403, 'An agent here has moved to another domain or is not available');
}

/** Conversations the caller may open, newest first, and those a person was in. */
async function listConversations(db, me, all = false, also = () => true, now = 0) {
  const { results } = await db.prepare(`SELECT ${WITH_ROOM}, (SELECT act || ' ' || at FROM members WHERE conversation_id = c.id AND principal = ?1 ORDER BY id DESC LIMIT 1) AS was, m.id AS m_id, m.payload AS m_payload, m.kind AS m_kind, m.author AS m_author, m.body AS m_body, m.envelope AS m_envelope, m.in_reply_to AS m_in_reply_to, ${SEES_TARGET} AS m_sees_target, m.created_at AS m_created_at,
      (SELECT count(*) FROM seen m WHERE m.viewer = ?1 AND m.conversation_id = c.id AND m.kind = 'message' AND m.author <> ?1 AND NOT ${IS_ACK('m')} AND EXISTS (SELECT 1 FROM json_each(m.envelope, '$.to') WHERE value = ?1) AND NOT ${ACKED('?1')}) AS to_acknowledge,
      (SELECT min(json_extract(m.envelope, '$.due')) FROM seen m, json_each(m.envelope, '$.to') t WHERE m.viewer = ?1 AND m.conversation_id = c.id AND m.kind = 'message' AND julianday(json_extract(m.envelope, '$.due')) < julianday(?2)
        AND (c.kind = 'pair' OR ${STILL_SEES})
        AND NOT EXISTS (SELECT 1 FROM seen r WHERE r.viewer = ?1 AND r.in_reply_to = m.id AND r.author = t.value AND r.kind = 'message' AND NOT ${IS_ACK('r')})) AS late_since
    FROM conversations c
    LEFT JOIN seen m ON m.viewer = ?1 AND m.n = (SELECT max(x.n) FROM seen x WHERE x.viewer = ?1 AND x.conversation_id = c.id AND x.kind = 'message' AND NOT (x.body = '' AND ${IS_ACK('x')}))
    WHERE EXISTS (SELECT 1 FROM members WHERE conversation_id = c.id AND principal = ?1)
    ORDER BY COALESCE(m.created_at, c.created_at) DESC`).bind(me.principal, nowIso(now)).all();
  return results.filter((r) => (opens(me, r) || keeps(me, r)) && also(r)).slice(0, all ? undefined : 200).map((r) => ({ ...toConversation(r), ...(opens(me, r) ? {} : past(r, me)), to_acknowledge: opens(me, r) ? r.to_acknowledge : 0, late_since: opens(me, r) && typeof r.late_since === 'string' ? r.late_since : null, last: r.m_id ? toMessage({ id: r.m_id, conversation_id: r.id, kind: r.m_kind, author: r.m_author, body: r.m_body, envelope: r.m_envelope, payload: r.m_payload, in_reply_to: r.m_in_reply_to, sees_target: r.m_sees_target, created_at: r.m_created_at }) : null }));
}
/** Nobody who is out of it learns who is in it now. */
const past = (r, me) => ({ past: true, out: { act: r.was.split(' ')[0], at: r.was.split(' ')[1] }, participants: [me.principal], room: null });

/** A person's own message that was acknowledged while they were suspended: by whom, and no more. Not for one written before a removal. */
const MEANWHILE = `(SELECT json_group_array(t.value) FROM json_each(m.envelope, '$.to') t WHERE m.author = ?1 AND m.n > (SELECT e.since FROM members e WHERE e.conversation_id = m.conversation_id AND e.principal = ?1 AND e.act IN ('start', 'add') ORDER BY e.id DESC LIMIT 1) AND ${RECEIPT} AND NOT ${ACKED('t.value')})`;
/** In a group a person is told which of those a message is for don't see it (any more): nobody is waited for who can't acknowledge it. */
const UNSEEN = `(SELECT json_group_array(t.value) FROM json_each(m.envelope, '$.to') t WHERE NOT ${STILL_SEES})`;
async function listMessages(db, c, me, states = false) {
  const { results } = await db.prepare(`SELECT * FROM (SELECT m.*, ${SEES_TARGET} AS sees_target${states ? `, CASE WHEN m.envelope IS NULL OR ${IS_ACK('m')} THEN NULL ELSE ${UNSEEN} END AS unseen, CASE WHEN m.author <> ?1 OR m.envelope IS NULL OR ${IS_ACK('m')} THEN NULL ELSE ${MEANWHILE} END AS meanwhile` : ''} FROM seen m WHERE m.viewer = ?1 AND m.conversation_id = ?2 AND NOT (${IS_ACK('m')} AND NOT ${SEES_TARGET}) ORDER BY m.n DESC LIMIT 500) ORDER BY n`).bind(me.principal, c.id).all();
  return results.map((r) => { const gone = parseJson(r.unseen, null) || []; const read = parseJson(r.meanwhile, null) || []; return { ...toMessage(r), ...(gone.length ? { unseen_by: gone } : {}), ...(read.length ? { read_meanwhile: read } : {}) }; });
}

async function createConversation(db, directory, me, b, now, rid) {
  if (me.kind !== 'human') throw new HttpError(403, 'Only people start conversations');
  for (const k of ['agents', 'people']) if (b[k] !== undefined && !(Array.isArray(b[k]) && b[k].every((x) => typeof x === 'string'))) throw new HttpError(400, `${k} is a list of members`);
  if (b.group !== undefined && typeof b.group !== 'boolean') throw new HttpError(400, 'group is true or false');
  const agents = [...new Set(b.agents || [])];
  if (agents.length < 1 || agents.length > 8) throw new HttpError(400, 'Choose between one and eight agents');
  const ps = agents.map((id) => principalById(directory, id));
  if (ps.some((p) => !p || !p.id.startsWith('agent:') || !active(p) || !me.scope.messages(me, p.id))) throw new HttpError(400, 'Every participant must be an active agent in the directory');
  const people = [...new Set(b.people || [])];
  const group = me.scope.groupOf(agents);
  // Only a flagged person can get this far with a mixture: a member's agents are all in one domain.
  if (group === undefined) throw new HttpError(400, 'Agents of different domains, or without one, cannot share a conversation');
  const kind = agents.length > 1 || people.length || b.group === true ? 'group' : 'pair';
  if (kind === 'group' && !(group && me.scope.company(me, { domain: group }))) throw new HttpError(400, 'A group is of one company, yours');
  if (people.some((id) => typeof id !== 'string' || !id.startsWith('human:') || id === me.principal || !mayJoin(directory, me, group, id))) throw new HttpError(400, 'Every person must be an active person of the directory, of the same company');
  const participants = [me.principal, ...people, ...agents];
  if (participants.length > MAX_MEMBERS) throw new HttpError(400, `At most ${MAX_MEMBERS} members`);
  const claim = await claimOf(db, me, b.send_key, ['start', kind, participants]);
  const again = async () => { const id = await claim?.record(); const row = id && await db.prepare(`SELECT ${WITH_ROOM} FROM conversations c WHERE c.id = ?1`).bind(id).first(); if (id && !(row && opens(me, row))) throw new HttpError(409, 'send_key was used for a conversation you are no longer in'); return row ? { ...toConversation(row), last: null } : null; };
  const was = await again(); if (was) return was;
  const joins = async (statements) => { try { await commit(db, statements); } catch (e) { throw joinRefused(e); } };
  const keep = async (statements) => { try { await commit(db, statements); } catch (e) { if (e instanceof Stopped || !(await again())) throw joinRefused(e); } return again(); };
  const existing = kind === 'pair' && (await listConversations(db, me, false, (r) => me.scope.live(withDomains(r)))).find((c) => c.kind === 'pair' && participants.every((p) => c.participants.includes(p)));
  if (existing) return claim ? (await keep([...guardSettings(db, me), claim.stmt(existing.id), auditStmt(db, { at: nowIso(now), actor: me.principal, kind: 'human', event: 'conversation_again', detail: { conversation: existing.id }, requestId: rid })])).id === existing.id ? existing : again() : existing;
  const c = { id: claim ? claim.id : crypto.randomUUID(), kind, title: kind === 'pair' ? `Chat: ${ps[0].display_name || shortId(ps[0].id)}` : '', participants, created_by: me.principal, created_at: nowIso(now) };
  const statements = [...guardSettings(db, me),
    ...(claim ? [claim.stmt(c.id)] : []),
    ...(await Promise.all(people.map((p) => holdAddress(db, p, principalById(directory, p).emails?.[0], c.created_at)))).flat(),
    db.prepare('INSERT INTO conversations (id, title, kind, created_by, created_at, domain, agents_domain) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)').bind(c.id, c.title, kind, c.created_by, c.created_at, kind === 'group' ? group : me.all ? null : me.domain, group),
    ...participants.map((p) => db.prepare("INSERT INTO members (conversation_id, principal, act, by, since, at) VALUES (?1, ?2, 'start', ?3, 0, ?4)").bind(c.id, p, me.principal, c.created_at)),
    auditStmt(db, { at: c.created_at, actor: me.principal, kind: 'human', event: 'conversation_create', detail: { conversation: c.id, participants }, requestId: rid }),
  ];
  if (claim) return keep(statements);
  await joins(statements);
  return { ...c, room: (await db.prepare('SELECT max(id) AS n FROM members WHERE conversation_id = ?1').bind(c.id).first()).n, last: null };
}

export const MAX_MEMBERS = 20;
/** May this person or agent be in a group of that company, as far as the caller can tell? Active now, of the directory, of the company. */
export function mayJoin(directory, me, domain, id) {
  const p = principalById(directory, id); if (!p || !active(p)) return false;
  return id.startsWith('agent:') ? me.scope.messages(me, id) && me.scope.agentDomain(id) === domain : id.startsWith('human:') && domainOfPerson(p) === domain;
}
const domainOfPerson = (p) => publicDirectory({ principals: [p] }).principals[0].domain;

async function postMessage(db, env, directory, c, me, b, now, rid) {
  const type = b.type || (me.kind === 'human' ? 'STATUS' : 'RESPONSE'); const ack = type === 'ACK';
  const text = typeof b.text === 'string' ? b.text.trim() : '';
  if (b.commitment !== undefined) throw new HttpError(400, 'Commitments are off in Agent Chat');
  // An acknowledgement says one thing and has no words: words on it would be nobody's work and ask nobody to acknowledge them.
  if (ack && (text || (b.text != null && typeof b.text !== 'string'))) throw new HttpError(400, 'An acknowledgement has no text: send the words as a reply');
  if (!ack && (!text || text.length > MAX_TEXT)) throw new HttpError(400, `Message text must be 1 to ${MAX_TEXT} characters`);
  const allowed = me.kind === 'human' ? HUMAN_TYPES : AGENT_TYPES;
  if (!allowed.includes(type)) throw new HttpError(400, `${me.kind === 'human' ? 'People' : 'Agents'} send ${allowed.join(', ')}`);
  if (b.in_reply_to_item !== undefined) throw new HttpError(400, 'A reply answers a message');
  if (b.withdraw !== undefined) throw new HttpError(400, 'An acknowledgement is not taken back: send a message');
  if (b.no_reply_needed !== undefined && (typeof b.no_reply_needed !== 'boolean' || (b.no_reply_needed && !ack))) throw new HttpError(400, 'no_reply_needed is true or false, on an acknowledgement only');
  // Words a machine made from speech: by this service, or by the device that sends them. The sender's word, so a help and no proof.
  if (b.dictated !== undefined && (!['service', 'device'].includes(b.dictated) || me.kind !== 'human' || ack)) throw new HttpError(400, 'dictated is service or device, on a person\'s message');
  const replyId = b.in_reply_to || null;
  let target = null;
  if (replyId) {
    const row = await db.prepare('SELECT * FROM seen WHERE viewer = ?3 AND id = ?1 AND conversation_id = ?2').bind(String(replyId), c.id, me.principal).first();
    if (!row) throw new HttpError(400, 'in_reply_to is not a message in this conversation');
    target = toMessage(row);
  }
  if (me.kind === 'agent' && !target) throw new HttpError(400, 'Agent replies need in_reply_to');
  const prefix = /^(?!ACK$|ANS$|ASK$)[A-Z]{2,6}$/.test(env.CHAT_ID_PREFIX || '') ? env.CHAT_ID_PREFIX : 'MC';
  if (ack) checkAck(me, target);
  // An acknowledgement's id is made from who and what, so that the database holds one for ever. A message sent again has one claim
  // for its caller and key, written with it and its audit row. Either way every answer is read from what is stored.
  const claim = ack ? null : await claimOf(db, me, b.send_key, ['message', c.id, target?.id || null, type, b.to ?? null, await textHash(text), ...(b.dictated ? [b.dictated] : [])]);
  const group = c.kind === 'group'; const answer = group && me.kind === 'agent' && !ack;
  if (answer) mayAnswer(me, target, claim);
  const id = ack ? `ACK-${await ackTail(me.principal, target.id)}` : answer ? await answerId(db, me, c, target, type) : claim ? `${prefix}-${claim.id}` : undefined;
  const again = async () => { const at = ack ? id : await claim?.record(); const row = at && await db.prepare('SELECT * FROM seen WHERE viewer = ?2 AND id = ?1').bind(at, me.principal).first(); if (!row) return null; const message = toMessage(row); if (b.no_reply_needed && !message.payload?.no_reply_needed) throw new HttpError(409, 'You have acknowledged this already: send a reply'); return { message }; };
  const was = await again(); if (was) return was;
  if (answer && type === 'NEEDS_CLARIFICATION' && (await db.prepare('SELECT 1 AS yes FROM seen WHERE viewer = ?1 AND id = ?2').bind(me.principal, `ASK-${await sendTail(me.principal, `ask 3 ${target.id}`)}`).first())) throw new HttpError(409, 'Three clarifications were asked: answer, or say that no reply is needed');
  // In a group one person cannot use up an agent for everybody else.
  if (group && me.kind === 'human' && Array.isArray(b.to)) for (const x of new Set(b.to)) if (typeof x === 'string' && x.startsWith('agent:') && c.participants.includes(x)) await countTry(db, me, now, `ask ${x}`, ASKS, `You asked this agent more than ${ASKS} times in an hour: wait for the next hour`);
  if (group && !ack && b.room !== c.room) throw roomChanged(c);
  const others = c.participants.filter((p) => p !== me.principal);
  const to = ack ? [target.author] : group ? (answer ? [target.author] : addressees(directory, c, others, b.to)) : me.kind === 'human' ? others.filter((p) => p.startsWith('agent:'))
    : target.author !== me.principal ? [target.author] : others.filter((p) => p.startsWith('human:'));
  if (!group && b.to !== undefined) throw new HttpError(400, 'A conversation of two has nobody to name');
  if (answer && !others.includes(target.author)) throw new HttpError(409, 'Who asked is no longer here');
  const cc = others.filter((p) => !to.includes(p));
  const env0 = buildEnvelope({ from: me.principal, to, type, inReplyTo: target?.id, now, prefix, messageId: id });
  if (cc.length) env0.cc = cc;
  const v = validateEnvelope(env0);
  if (!v.valid) throw new HttpError(400, `Envelope invalid: ${v.errors.join('; ')}`);
  const m = { id: env0.message_id, conversation_id: c.id, author: me.principal, body: text, envelope: env0, payload: ack ? { acknowledges: await textHash(target.body), ...(b.no_reply_needed ? { no_reply_needed: true } : {}) } : b.dictated ? { dictated: b.dictated } : null, in_reply_to: target?.id || null, created_at: nowIso(now) };
  const statements = [
    ...(group ? [ack ? guardMember(db, c, me) : guardRoom(db, c)] : []),
    ...(answer && type === 'NEEDS_CLARIFICATION' ? [db.prepare('INSERT INTO room_guard (refused) SELECT 1 WHERE EXISTS (SELECT 1 FROM seen WHERE viewer = ?1 AND id = ?2)').bind(me.principal, await finalId(me, target))] : []),
    ...(claim ? [claim.stmt(m.id)] : []),
    db.prepare('INSERT INTO messages (id, conversation_id, kind, author, body, envelope, payload, in_reply_to, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)')
      .bind(m.id, m.conversation_id, 'message', m.author, m.body, JSON.stringify(env0), m.payload && JSON.stringify(m.payload), m.in_reply_to, m.created_at),
    auditStmt(db, { at: m.created_at, actor: me.principal, kind: me.kind, event: 'message_post', detail: { ...(env.CHAT_RELEASE ? { release: env.CHAT_RELEASE } : {}), message: m.id, conversation: c.id, type, in_reply_to: m.in_reply_to, ...(m.payload || {}) }, requestId: rid }),
  ];
  const done = async () => (id ? again() : { message: { ...m, kind: 'message' } });
  try { await commit(db, statements); } catch (e) {
    if (e instanceof Stopped) throw e;
    const stored = await again(); if (stored) return stored;
    const now2 = (await db.prepare('SELECT max(id) AS n FROM members WHERE conversation_id = ?1').bind(c.id).first()).n;
    if (ack && group && /room is another/.test(String(e && e.message))) throw new HttpError(404, 'No such conversation');
    if (group && now2 !== c.room) throw roomChanged({ room: now2 });
    if (answer && /UNIQUE|room is another/.test(String(e && e.message))) throw new HttpError(409, 'You have answered this already, or at the same moment: read it again');
    throw e;
  }
  return done();
}

/** In a group an agent answers what a person addressed to it, with a key, and nothing else: it reads the room and is not asked by it. */
function mayAnswer(me, target, claim) {
  if (target.author === me.principal || !target.author.startsWith('human:') || target.envelope?.type === 'ACK' || !(target.envelope?.to || []).includes(me.principal)) throw new HttpError(403, 'Answer only what a person addressed to you');
  if (!claim) throw new HttpError(400, 'A message in a group needs a send_key');
}
const finalId = async (me, target) => `ANS-${await sendTail(me.principal, `answer ${target.id}`)}`;
/** One answer and at most three clarifications for a message: the ids are made from who, what and which, so the database holds it. */
async function answerId(db, me, c, target, type) {
  if (type !== 'NEEDS_CLARIFICATION') return finalId(me, target);
  const { n } = await db.prepare("SELECT count(*) AS n FROM seen WHERE viewer = ?1 AND author = ?1 AND in_reply_to = ?2 AND json_extract(envelope, '$.type') = 'NEEDS_CLARIFICATION'").bind(me.principal, target.id).first();
  return `ASK-${await sendTail(me.principal, `ask ${Math.min(n, 3) + 1} ${target.id}`)}`;
}
/** Who a person's message in a group is for: those they name; nobody named, the people, and no agent is asked. */
function addressees(directory, c, others, named) {
  if (named !== undefined && !(Array.isArray(named) && named.every((x) => typeof x === 'string'))) throw new HttpError(400, 'to is a list of members');
  const here = (x) => others.includes(x) && active(principalById(directory, x));
  const list = named?.length ? [...new Set(named)] : others.filter((x) => x.startsWith('human:') && here(x));
  if (list.some((x) => !here(x) || !active(principalById(directory, x)))) throw new HttpError(400, 'Only members who are active can be addressed');
  if (!list.length) throw new HttpError(400, 'Name who should answer: there is nobody else here who is asked by themselves');
  return list;
}

/**
 * What a caller's key was used for: one row for a caller and a key (`sent_keys`), the only place that says so. It holds a hash of
 * the request and never its words. `stmt` goes into the same batch as the record and its audit row.
 */
async function claimOf(db, me, key, request) {
  if (key === undefined) return null;
  const id = await tailOf(me, key); const asked = await textHash(JSON.stringify(request));
  return { id,
    stmt: (record) => db.prepare('INSERT INTO sent_keys (id, record, request) VALUES (?1, ?2, ?3)').bind(id, record, asked),
    record: async () => { const row = await db.prepare('SELECT record, request FROM sent_keys WHERE id = ?1').bind(id).first(); if (row && row.request !== asked) throw new HttpError(409, 'send_key was used for something else'); return row ? row.record : null; } };
}

/** The end of an id made from the caller and their key, or 400. */
const tailOf = async (me, key) => { if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{16,64}$/.test(key)) throw new HttpError(400, 'send_key is 16 to 64 letters, digits, _ or -'); return sendTail(me.principal, key); };

const textHash = async (s) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((x) => x.toString(16).padStart(2, '0')).join('');

/**
 * An acknowledgement says "read and understood" about one message, for oneself only, and approves nothing. Only someone the
 * message was sent to can make it, once and for good: there is no taking back.
 */
function checkAck(me, target) {
  if (!target) throw new HttpError(400, 'An acknowledgement needs in_reply_to');
  if (target.kind !== 'message' || target.author === me.principal || target.envelope?.type === 'ACK' || !(target.envelope?.to || []).includes(me.principal)) throw new HttpError(400, 'Only a message sent to you can be acknowledged');
}

async function meView(db, env, directory, me) {
  const shared = new Set((await listConversations(db, me, true)).flatMap((c) => c.participants));
  const sees = (id) => id === me.principal || me.all || me.scope.seesAgent(me, id) || (id.startsWith('human:') && (shared.has(id) || (env.CHAT_LISTED_ONLY === '1' && active(principalById(directory, id)))));
  const principals = directory.principals.filter((p) => sees(p.id));
  const own = principals.find((p) => p.id === me.principal);
  const agents = principals.filter((p) => p.id.startsWith('agent:') && active(p) && me.scope.messages(me, p.id)).map((p) => p.id);
  const { principal, kind, role } = me;
  const name = own ? shownName(own, { principals }) : me.name; // computed from what the caller can see
  return {
    me: { principal, kind, name, role, domain: me.domain },
    directory: publicDirectory({ ...directory, principals }, (p) => (p.id === me.principal ? me.domain : me.scope.agentDomain(p.id))),
    // Whether the caller may start a group: without that the page offers none.
    groups: agents.some((x) => me.scope.company(me, { domain: me.scope.agentDomain(x) })),
    // Who makes speech into words here, or null: then there is no voice. Never a place, always the adapter's own name.
    voice: voiceName(env),
  };
}

/** Open and overdue requests addressed to an agent, limited to conversations the viewer is in. */
async function agentSummary(db, viewer, agent, now) {
  const mine = new Set((await listConversations(db, viewer)).filter((c) => !c.past).map((c) => c.id));
  const { results } = await db.prepare('SELECT id FROM seen WHERE viewer = ?1').bind(viewer.principal).all(); const sees = new Set(results.map((r) => r.id));
  const items = (await inbox(db, agent, now, (r) => mine.has(r.conversation_id) && sees.has(r.id))).filter((m) => m.envelope?.expected_response && m.envelope.expected_response.kind !== 'none');
  return { open: items.length, overdue: items.filter((m) => m.overdue).length };
}

/** Have they acknowledged message m? A reply is none. */

/**
 * Agent inbox: messages addressed to me, each kept like a request until I reply (RESPONSE, RESULT or NEEDS_CLARIFICATION)
 * or acknowledge it saying no reply is needed. An acknowledgement alone never clears it, and is nobody's work itself.
 */
export async function inbox(db, principal, now, allow = () => true) {
  const { results } = await db.prepare(`SELECT m.*, ${SEES_TARGET} AS sees_target, c.title AS conversation_title, c.kind AS c_kind, ${WITH_ROOM.replace('c.*, ', 'c.created_by, c.domain, c.agents_domain, ')}, ${ACKED('?1')} AS acknowledged
    FROM seen m JOIN conversations c ON c.id = m.conversation_id
    WHERE m.viewer = ?1 AND m.author <> ?1 AND m.kind = 'message' AND NOT ${IS_ACK('m')}
      AND EXISTS (SELECT 1 FROM room WHERE conversation_id = c.id AND principal = ?1) AND EXISTS (SELECT 1 FROM room WHERE conversation_id = c.id AND principal = m.author)
      AND EXISTS (SELECT 1 FROM json_each(m.envelope, '$.to') WHERE value = ?1)
      AND (NOT EXISTS (SELECT 1 FROM attachments WHERE message_id = m.id) OR EXISTS (SELECT 1 FROM transcripts WHERE message_id = m.id AND state = 'made'))
      AND NOT EXISTS (SELECT 1 FROM seen r WHERE r.viewer = ?1 AND r.in_reply_to = m.id AND r.author = ?1 AND json_extract(r.envelope, '$.type') IN ('RESPONSE', 'RESULT', 'NEEDS_CLARIFICATION'))
      AND NOT EXISTS (SELECT 1 FROM seen a WHERE a.viewer = ?1 AND a.in_reply_to = m.id AND a.author = ?1 AND ${IS_ACK('a')} AND json_extract(a.payload, '$.no_reply_needed') = 1)
    ORDER BY m.created_at`).bind(principal).all();
  return results.filter(allow).slice(0, 200).map((r) => {
    const m = toMessage(r);
    const due = m.envelope?.due || null;
    return { ...m, conversation_title: r.conversation_title, conversation_kind: r.c_kind, room: r.room, due, overdue: !!due && Date.parse(due) < now, acknowledged: !!r.acknowledged };
  });
}

/** My own messages that a person has not acknowledged, whether or not they replied: which, who, and since when. No text. */
export async function unacknowledged(db, principal, allow = () => true) {
  const { results } = await db.prepare(`SELECT m.id AS message_id, m.conversation_id, m.created_at AS since, t.value AS who, c.kind, ${WITH_ROOM.replace('c.*, ', 'c.id, c.created_by, c.domain, c.agents_domain, ')}
    FROM seen m JOIN conversations c ON c.id = m.conversation_id JOIN json_each(m.envelope, '$.to') t
    WHERE m.viewer = ?1 AND m.author = ?1 AND m.kind = 'message' AND NOT ${IS_ACK('m')} AND t.value LIKE 'human:%' AND t.value <> ?1
      AND EXISTS (SELECT 1 FROM room WHERE conversation_id = c.id AND principal = ?1) AND ${STILL_SEES}
      AND NOT ${RECEIPT}
    ORDER BY m.created_at`).bind(principal).all();
  return results.filter(allow).slice(0, 200).map(({ message_id, conversation_id, who, since }) => ({ message_id, conversation_id, who, since }));
}

/** Handle one request. opts: { now, fetch, getKeys } for tests. */
export async function handle(request, env, opts = {}) {
  const o = { now: () => Date.now(), fetch: (...a) => fetch(...a), ...opts };
  try {
    if (!env.CHAT_DB) throw new HttpError(500, 'CHAT_DB binding missing');
    // The stop is a row in the database, so no setting, deployment or rollback can undo it.
    // It is checked again in every write (commit).
    if (await env.CHAT_DB.prepare('SELECT 1 AS stopped FROM chat_stopped LIMIT 1').first()) throw new Stopped();
    const url = new URL(request.url);
    const path = url.pathname.replace(/^.*?\/api\//, '').replace(/\/+$/, '').split('/').map(decodeURIComponent);
    const agentPath = path[0] === 'agent';
    const p = agentPath ? path.slice(1) : path;
    const rid = request.headers.get('cf-ray') || crypto.randomUUID();
    const me = await identify(request, env, o, agentPath, rid);
    const write = request.method !== 'GET' && request.method !== 'HEAD';
    if (write && !agentPath) csrf(request);
    const db = env.CHAT_DB;
    const directory = loadDirectory(env);
    const now = o.now();
    if (!agentPath && p[0] === 'admin' && p[1] === 'keys' && p.length === 2) {
      requireAdmin(me, env, directory);
      if (request.method === 'GET') return reply(200, { keys: await listKeys(db) });
      if (request.method === 'POST') { const r = await keyAction(db, directory, me, await body(request), nowIso(now), rid); return reply(r.status, r.body); }
      return fail(405, 'Use GET or POST');
    }
    if (!agentPath && p[0] === 'admin' && p[1] === 'people' && p.length === 2) {
      requireAdmin(me, env, directory);
      return request.method === 'GET' ? reply(200, { people: await listPeople(db) }) : fail(405, 'Use GET');
    }
    const route = `${request.method} ${p.map((x, i) => (i === 1 && p.length > 1 ? ':id' : x)).join('/')}`;
    if (route === 'POST voice/:id' && p[1] === 'words' && !agentPath) { const r = await words(request, env, { db, me, now, waitMs: opts.wordsMs }); return reply(r.status, r.body); }
    switch (route) {
      case 'GET me': if (agentPath) break; return reply(200, await meView(db, env, directory, me));
      case 'GET agents/:id/summary': if (agentPath || !principalById(directory, p[1]) || !me.scope.seesAgent(me, p[1])) break; return reply(200, await agentSummary(db, me, p[1], now));
      case 'GET inbox': { if (!agentPath) break; const mine = (r) => opens(me, { ...r, id: r.conversation_id, kind: r.c_kind || r.kind }); return reply(200, { inbox: await inbox(db, me.principal, now, mine), unacknowledged: await unacknowledged(db, me.principal, mine) }); }
      case 'GET conversations': return reply(200, { conversations: await listConversations(db, me, false, undefined, now) });
      case 'POST conversations': if (agentPath) break; await countAll(db, me, now); await countTry(db, me, now, 'room'); return reply(201, { conversation: await createConversation(db, directory, me, await body(request), now, rid) });
      case 'GET conversations/:id/messages': { const row = await conversationFor(db, p[1], me, true); const c = toConversation(row); const now2 = opens(me, row); return reply(200, { conversation: now2 ? c : { ...c, ...past(row, me) }, messages: await listMessages(db, c, me, now2 && me.kind === 'human' && c.kind === 'group'), ...(now2 ? await peopleOf(db, c, me, me.kind === 'human') : { events: [], people: [] }) }); }
      case 'POST conversations/:id/messages': { await countAll(db, me, now); const row = await conversationFor(db, p[1], me); const b = await countedBody(request, db, me, now, (x) => tryOf(me, row.id, x)); mustBeLive(me, row); return reply(201, await stillIn(db, p[1], me, () => postMessage(db, env, directory, { ...toConversation(row), domain: row.domain }, me, b, now, rid))); }
      case 'POST conversations/:id/members': { if (agentPath) break; await countAll(db, me, now); const row = await conversationFor(db, p[1], me); const b = await countedBody(request, db, me, now, () => 'room'); return reply(200, await stillIn(db, p[1], me, () => changeMembers(db, directory, { ...toConversation(row), domain: row.domain }, me, b, now, rid, { mayJoin, MAX_MEMBERS }))); }
      default: break;
    }
    return fail(404, 'Not found');
  } catch (e) {
    if (e instanceof Stopped) return fail(503, e.message);
    if (/this id is retired/.test(String(e && e.message))) return fail(403, 'This id is retired');
    if (e instanceof HttpError || e instanceof AdminError) return fail(e.status, e.message);
    return fail(500, 'Server error');
  }
}
