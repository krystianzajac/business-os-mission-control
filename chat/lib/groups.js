// What a group shows, decided from rows and nothing else: the room's name, its lines, whose name and face a message has, who could not
// see one, and whom the box asks. `name` is a function that gives a name with its mark.
import { dayLabel } from './format.js';

export const isGroup = (c) => c?.kind === 'group';
export const isPerson = (id) => String(id || '').startsWith('human:');
const list = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

/** A group has no stored name: it is the members one sees. Somebody who is out sees nobody. */
export function roomName(c, me, name) {
  if (c.past) return c.out?.act === 'leave' ? 'A conversation you left' : 'A conversation you are no longer in';
  return c.participants.filter((x) => x !== me).map(name).join(', ') || 'Only you';
}

/** A line for what happened to the room. An agent's coming says what it can read. */
export function eventText(e, me, name, time) {
  const who = e.principal === me ? 'you' : name(e.principal); const Who = e.principal === me ? 'You' : name(e.principal); const By = e.by === me ? 'You' : name(e.by);
  if (e.act === 'add') return `${By} added ${who}, ${time}.${isPerson(e.principal) ? (e.history ? ` ${Who} can read what was written before.` : '') : ` ${Who} will be able to read everything from now on.`}`;
  if (e.act === 'remove') return `${By} took ${who} out, ${time}.`;
  if (e.act === 'leave') return `${Who} left, ${time}.`;
  if (e.act === 'away') return `${Who} can no longer use Agent Chat, ${time}.`;
  if (e.act === 'back') return `${Who} can use Agent Chat again, ${time}.`;
  return '';
}

/** Messages, day lines and room lines in order. `head` says that a message begins a run: its name and face are shown. A name that needs a mark is always shown. */
export function timeline(messages, events, { now, marked = () => false, unknown = () => '' } = {}) {
  const all = [...messages.map((m) => ({ m, at: m.created_at })), ...events.map((e) => ({ e, at: e.at }))].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  const out = []; let day = null; let author = null;
  for (const x of all) {
    const d = dayLabel(day, x.at, now); if (d) { out.push({ day: d, at: x.at }); author = null; } day = x.at;
    if (x.e) { out.push({ event: x.e }); author = null; continue; }
    const key = `${x.m.author} ${unknown(x.m)}`; out.push({ message: x.m, head: key !== author || marked(x.m.author) || !!unknown(x.m) }); author = key;
  }
  return out;
}

/** Who has not acknowledged, told apart by what rows prove; nothing records that somebody saw a message. */
export function waiting(x, people) {
  const p = people.find((y) => y.principal === x.who);
  if (p?.act === 'away') return 'Suspended';
  if (!p || x.unseen || ['leave', 'remove'].includes(p.act)) return 'Left or removed before they acknowledged';
  if (isPerson(x.who) && !p.signed_in) return 'Hadn’t signed in by then';
  return '';
}

/** Over those it was addressed to: who has, who has not, and who cannot be held to it. Only the first two are counted. */
export function outcome(all, people) {
  const yes = all.filter((x) => x.state === 'acknowledged'); const rest = all.filter((x) => x.state !== 'acknowledged');
  const out = rest.filter((x) => !x.replied && waiting(x, people)); const no = rest.filter((x) => !out.includes(x));
  return { yes, no, out, words: yes.length + no.length ? `Read and understood: ${yes.length} of ${yes.length + no.length}` : 'Nobody to count' };
}

/** The words on the button above the box. */
export const askWords = (to, name, c) => { if (!to.length) return 'Ask someone'; const first = `${name(to[0])}${c && !c.participants.includes(to[0]) ? ' (no longer here)' : ''}`; return to.length === 1 ? `Asking ${first}` : `Asking ${first} and ${to.length - 1} other${to.length > 2 ? 's' : ''}`; };

/** Those chosen who are not here any more. The page never takes one out of a choice by itself: it says so, and nothing is sent until one chooses again. */
export const goneFrom = (c, me, to) => to.filter((x) => x !== me && !c.participants.includes(x));
/** Whom a message written now is for, in words. `to`: those chosen. */
export function hint(c, me, to, name) {
  const others = c.participants.filter((x) => x !== me); const people = others.filter(isPerson); const agents = others.filter((x) => !isPerson(x));
  const named = to.filter((x) => others.includes(x)); const gone = goneFrom(c, me, to); const ALL = 'Everyone here can read it.';
  const left = gone.length ? ` ${list(gone.map(name))} ${gone.length > 1 ? 'are' : 'is'} no longer here. Choose again, or clear the selection.` : '';
  if (!named.length) return gone.length ? ALL + left : people.length ? (agents.length ? `${ALL.slice(0, -1)}, agents too. No agent is asked to answer.` : ALL) : 'Nobody is asked yet: choose an agent.';
  // The shorter list, always whole. "Everyone here" is the room one sees: a message for another one is refused, and this is made anew.
  const rest = others.filter((x) => !named.includes(x));
  if (others.length > 1 && !rest.length) return `${ALL} Everyone here is asked.${left}`;
  if (named.length > 4 && rest.length < named.length) return `${ALL} Everyone here is asked, except ${list(rest.map(name))}.${left}`;
  return `${ALL} Only ${list(named.map(name))} ${named.length > 1 ? 'are' : 'is'} asked.${left}`;
}
/** May it be sent like this? A message must be for somebody, and whoever was chosen must be here. */
export const hasReader = (c, me, to) => !goneFrom(c, me, to).length && (to.some((x) => x !== me && c.participants.includes(x)) || (!to.length && c.participants.some((x) => x !== me && isPerson(x))));

/** The page sends only what it has shown: whom, in which room of which conversation, and only if somebody reads it. */
export const maySend = (shown, c, me) => !!shown && shown.id === c.id && shown.room === c.room && hasReader(c, me, shown.to);

/** The service refused because the room is another one than the writer saw. */
export const roomIsAnother = (e) => e?.status === 409 && /^The room has changed/.test(e.message || '');
export const ROOM_CHANGED = 'Not sent. Who is in it changed.';
/** The same, for a sheet that is open meanwhile. */
export const cameOrWent = (events, since, me, name) => { const t = changedWords(events, since, me, name); return t === ROOM_CHANGED ? 'Who is in it changed.' : t.replace(/^Not sent: /, '').replace(/^you /, 'You '); };
/** What changed since the room a message was written for, from the room's own lines. `name` as above. */
export function changedWords(events, since, me, name) {
  const did = { add: ['was added', 'were added'], remove: ['was taken out', 'were taken out'], leave: ['left', 'left'], away: ['can no longer use Agent Chat', 'can no longer use Agent Chat'], back: ['can use Agent Chat again', 'can use Agent Chat again'] };
  const l = events.filter((e) => e.id > since && did[e.act]).map((e) => (e.principal === me ? `you ${did[e.act][1]}` : `${name(e.principal)} ${did[e.act][0]}`));
  return l.length ? `Not sent: ${l.join(', ')}.` : ROOM_CHANGED;
}
/** Whom it goes to: those it asks, or else the people, as the composer sends it. The sentence beside it is the composer's too (hint). */
export function sendWords(c, me, name, to = []) { if (to.length) return `Send to ${list(to.map(name))}`; const p = c.participants.filter((x) => x !== me && isPerson(x)); return p.length > 3 ? `Send to all ${p.length} people here` : `Send to ${list(p.map(name))}`; }
/** A kept message, for the room as it is now: whom it names and who is not here any more. It goes only where the composer would let it; nobody named is left: it may not go as a message to all. */
export function forRoomNow(msg, c, me) {
  const gone = (msg.to || []).filter((x) => !c.participants.includes(x)); const to = (msg.to || []).filter((x) => c.participants.includes(x));
  return { gone, msg: { ...msg, room: c.room, to }, sendable: !(msg.to?.length && !to.length) && hasReader(c, me, to) };
}

/** What the viewer may do to the room: the server decides, this only avoids offering what it refuses. */
export function mayChange(c, me, who) {
  if (!isGroup(c) || c.past || !c.participants.includes(me)) return { add: false, remove: false, leave: false };
  const starter = c.created_by === me; const agents = c.participants.filter((x) => !isPerson(x));
  return { add: starter && c.participants.length < 20, leave: true, remove: !!who && who !== me && c.participants.includes(who) && (isPerson(who) ? starter : agents.length > 1) };
}

/** What Send does when the selection is cleared. */
export function clearWords(c, me) { const others = c.participants.filter((x) => x !== me); return !others.some(isPerson) ? 'Send is off then' : others.some((x) => !isPerson(x)) ? 'it goes to everyone here; no agent is asked' : 'it goes to everyone here'; }
