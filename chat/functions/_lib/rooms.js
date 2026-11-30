// Who is in a group: adding, removing, leaving. Rows are only ever added (members), each with its audit row, in one transaction that
// refuses when the room is another one than its writer saw.
import { auditStmt, commit, guardSettings, holdAddress, Stopped } from './audit.js';
import { HttpError } from './http.js';

/** Why somebody did not join: decided by people settings that are no longer so, or the id has another address. */
export const joinRefused = (e) => { const m = String(e && e.message); return e instanceof Stopped ? e : /room is another/.test(m) ? new HttpError(409, 'The people settings have just changed: try again') : /one (address|id) for good/.test(m) ? new HttpError(409, 'Their address in the directory is not the one this id has: they need a new id') : e; };
export const roomChanged = (c) => new HttpError(409, `The room has changed: read it again (room ${c.room})`);
export const guardRoom = (db, c) => db.prepare('INSERT INTO room_guard (refused) SELECT 1 WHERE (SELECT max(id) FROM members WHERE conversation_id = ?1) IS NOT ?2').bind(c.id, c.room);

/** The same for an acknowledgement, which does not depend on the room but on being in it. */
export const guardMember = (db, c, me) => db.prepare('INSERT INTO room_guard (refused) SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM room WHERE conversation_id = ?1 AND principal = ?2)').bind(c.id, me.principal);

/**
 * { add, history? } by who started it; { remove } of a person by who started it, of an agent by any person in it; { leave: true } of oneself.
 * A pair stays as it is. A leave is final for that conversation. Nobody is added twice, the last agent stays, an agent never gets what was written before it came.
 */
export async function changeMembers(db, directory, c, me, b, now, rid, { mayJoin, MAX_MEMBERS }) {
  const acts = ['add', 'remove', 'leave'].filter((k) => b[k] !== undefined);
  if (acts.length !== 1 || (b.leave !== undefined && b.leave !== true) || ['add', 'remove'].some((k) => b[k] !== undefined && typeof b[k] !== 'string') || (b.history !== undefined && (b.add === undefined || typeof b.history !== 'boolean'))) throw new HttpError(400, 'One of add, remove or leave');
  if (c.kind !== 'group') throw new HttpError(400, 'A conversation of two stays that way: start a group');
  const [act] = acts; const who = act === 'leave' ? me.principal : b[act]; const agent = who.startsWith('agent:'); const starter = c.created_by === me.principal;
  if (b.room !== c.room) throw roomChanged(c);
  const { results } = await db.prepare('SELECT principal, act FROM members m WHERE conversation_id = ?1 AND id = (SELECT max(x.id) FROM members x WHERE x.conversation_id = ?1 AND x.principal = m.principal)').bind(c.id).all();
  // Who is suspended is out of the room and still of it: they can be taken out, and count as there.
  const of = new Map(results.map((r) => [r.principal, r.act])); const stays = (x) => ['start', 'add', 'back', 'away'].includes(of.get(x));
  if (act === 'add') {
    if (!starter) throw new HttpError(403, 'Only who started it adds somebody');
    if (c.participants.includes(who)) throw new HttpError(409, 'Already in it');
    if (!mayJoin(directory, me, c.domain, who)) throw new HttpError(400, 'Not an active person or agent of the directory, of the same company');
    if (of.get(who) === 'leave') throw new HttpError(409, 'They left, and that is final here: start a new one');
    if (of.get(who) === 'away') throw new HttpError(409, 'Already in it');
    if ([...of.keys()].filter(stays).length >= MAX_MEMBERS) throw new HttpError(400, `At most ${MAX_MEMBERS} members`);
    if (b.history && agent) throw new HttpError(400, 'An agent never gets what was written before it came');
  } else if (act === 'remove') {
    if (who === me.principal) throw new HttpError(400, 'Leave instead');
    if (!stays(who)) throw new HttpError(404, 'Not in it');
    if (!agent && !starter) throw new HttpError(403, 'Only who started it takes a person out');
    if (agent && [...of.keys()].filter((x) => x.startsWith('agent:') && stays(x)).length === 1) throw new HttpError(400, 'The last agent stays');
  }
  const at = new Date(now).toISOString(); const history = act === 'add' && b.history === true;
  // From which message: worked out where it is written, by number and never by time. Nobody gives more than they see.
  const since = history ? '(SELECT since FROM room WHERE conversation_id = ?1 AND principal = ?4)' : '(SELECT COALESCE(max(n), 0) FROM messages)';
  try {
    await commit(db, [guardRoom(db, c), ...(act === 'add' ? [...guardSettings(db, me), ...await holdAddress(db, who, directory.principals.find((p) => p.id === who)?.emails?.[0], at)] : []),
      db.prepare(`INSERT INTO members (conversation_id, principal, act, by, since, history, at) VALUES (?1, ?2, ?3, ?4, ${since}, ?5, ?6)`).bind(c.id, who, act, me.principal, history ? 1 : 0, at),
      auditStmt(db, { at, actor: me.principal, kind: 'human', event: `member_${act}`, detail: { conversation: c.id, principal: who, ...(history ? { history: true } : {}) }, requestId: rid })]);
  } catch (e) {
    if (!(e instanceof Stopped) && /room is another/.test(String(e && e.message)) && (await db.prepare('SELECT max(id) AS n FROM members WHERE conversation_id = ?1').bind(c.id).first()).n !== c.room) throw new HttpError(409, 'The room has changed: read it again');
    throw joinRefused(e);
  }
  return { act, principal: who, room: (await db.prepare('SELECT max(id) AS n FROM members WHERE conversation_id = ?1').bind(c.id).first()).n };
}

/** For a member: what happened to the room since they came in, and what rows can say of each who was ever asked there. */
export async function peopleOf(db, c, me, signedIn = true) {
  const { results: events } = await db.prepare(`SELECT id, principal, act, by, history, at FROM members m WHERE conversation_id = ?1 AND act <> 'start'
    AND EXISTS (SELECT 1 FROM members i WHERE i.conversation_id = ?1 AND i.principal = ?2 AND i.act IN ('start', 'add', 'back') AND i.id <= m.id AND i.id >= (SELECT max(e.id) FROM members e WHERE e.conversation_id = ?1 AND e.principal = ?2 AND e.act IN ('start', 'add'))
      AND NOT EXISTS (SELECT 1 FROM members o WHERE o.id = (SELECT min(y.id) FROM members y WHERE y.conversation_id = ?1 AND y.principal = ?2 AND y.id > i.id) AND o.id < m.id))
    AND EXISTS (SELECT 1 FROM room WHERE conversation_id = ?1 AND principal = ?2) ORDER BY id`).bind(c.id, me.principal).all();
  const { results: people } = await db.prepare(`SELECT m.principal, m.act, CASE WHEN m.principal LIKE 'human:%' THEN (SELECT min(at) FROM audit_log WHERE actor = m.principal AND event = 'sign_in') END AS signed_in FROM members m
    WHERE m.conversation_id = ?1 AND m.id = (SELECT max(x.id) FROM members x WHERE x.conversation_id = ?1 AND x.principal = m.principal)`).bind(c.id).all();
  const seen = new Set([...c.participants, ...events.map((e) => e.principal)]);
  return { events: events.map((e) => ({ ...e, history: !!e.history })), people: people.filter((p) => seen.has(p.principal)).map(({ signed_in, ...p }) => (signedIn ? { ...p, signed_in } : p)) };
}
