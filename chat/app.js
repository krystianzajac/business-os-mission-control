// Agent Chat front end. No build step. Live mode talks to ./api (Cloudflare Access protected);
// demo mode (?demo=1) uses synthetic fixtures with no network beyond this folder.
import { buildEnvelope } from './lib/envelope.js';
import { attribute, isActive, principalById, publicDirectory, shortId } from './lib/attribution.js';
import { acknowledgements, overdue } from './lib/delivery.js';
import { EMOJI, GROUPS, findEmoji, emojiOf } from './lib/emoji.js';
import { createPress, place, nextIndex, SLOP_PX } from './lib/press.js';
import { renderMarkdown, previewText } from './lib/markdown.js';
import { avatarColour, avatarColours, initials, relativeTime, clockTime, dayLabel, dayTime, dayWord, fullDateTime } from './lib/format.js';
import { viewerState } from './lib/viewer.js';
import { whoTag, tagNeeded } from './lib/who.js';
import { voiceFace } from './lib/voice-face.js';
import { filesFace, sizeWords } from './lib/files-face.js';
import { savedName } from './lib/file-name.js';
import { demoPresent } from './lib/demo.js';
import { list, maySend, cameOrWent, changedWords, clearWords, eventText, forRoomNow, goneFrom, hasReader, hint, hintParts, isGroup, isPerson, mayChange, outcome, roomIsAnother, roomName, sendWords, timeline, waiting } from './lib/groups.js';
import { ackTail, sendTail, isStored, isRefusal, afterError, unsentWords, isConversation, areConversations, areMessages } from './lib/send.js';

const DEMO = new URLSearchParams(location.search).get('demo') === '1';
const $ = (id) => document.getElementById(id);
const POLL_MS = 30e3;
const wide = () => matchMedia('(min-width: 900px)').matches;
let storage = null;
try { storage = window.localStorage; } catch { /* blocked: in-memory only */ }

// ---------- DOM helper: text only, never HTML strings from data ----------
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
  return el;
}
// Static, trusted icon markup only.
const ICONS = {
  pin: '<path d="M9 4h6l-1 6 4 3v2h-5v5l-1 1-1-1v-5H6v-2l4-3z"/>',
  unpin: '<path d="M9 4h6l-1 6 4 3v2h-5v5l-1 1-1-1v-5H6v-2l4-3zM4 4l16 16"/>',
  next: '<path d="m9 5 7 7-7 7"/>',
  thumb: '<path d="M7 11v9H4v-9zM7 11l4-8a2.2 2.2 0 0 1 2.2 2.2V9H19a1.8 1.8 0 0 1 1.8 2.1l-1.2 7A2.2 2.2 0 0 1 17.4 20H7"/>',
  sent: '<path d="m5 12.5 4 4 10-10"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  down: '<path d="m6 9 6 6 6-6"/>', up: '<path d="m6 15 6-6 6 6"/>', right: '<path d="m9 6 6 6-6 6"/>', left: '<path d="m15 6-6 6 6 6"/>',
  smile: '<circle cx="12" cy="12" r="8.5"/><path d="M8.5 14a4 4 0 0 0 7 0M9.5 9.5h.01M14.5 9.5h.01"/>',
  reply: '<path d="M10 8 5 12l5 4M5 12h9a5 5 0 0 1 5 5v1"/>',
  more: '<circle cx="5.5" cy="12" r=".8"/><circle cx="12" cy="12" r=".8"/><circle cx="18.5" cy="12" r=".8"/>',
  mute: '<path d="M6 16V11a6 6 0 0 1 9.5-4.9M18 11v5l1.5 2H7M10 20h4M4 4l16 16"/>',
  bell: '<path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20h4"/>',
  archive: '<path d="M4 5h16v4H4zM5.5 9v10h13V9M10 13h4"/>',
  copy: '<rect x="8" y="8" width="11" height="11" rx="2"/><path d="M5 15V6a1 1 0 0 1 1-1h9"/>',
  select: '<path d="M9 4.5h6M9 19.5h6M12 4.5v15"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 8h.01"/>',
  user: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5 19.5a7 7 0 0 1 14 0"/>',
};
const icon = (name) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); s.innerHTML = ICONS[name]; return s; };

// ---------- data sources ----------
function liveSource() {
  const call = async (path, init = {}) => {
    const headers = { 'content-type': 'application/json', 'x-business-os-chat': '1', ...(init.headers || {}) }; if (init.body instanceof FormData) delete headers['content-type']; // the form says its own
    const res = await fetch(`api/${path}`, { credentials: 'same-origin', ...init, headers });
    const body = await res.json().catch(() => null);
    if (!res.ok) throw Object.assign(new Error(body?.error || `Request failed (${res.status})`), { status: res.status, refused: isRefusal(res.status, body) });
    return body ?? {};
  };
  const sound = (blob) => call('voice/words', { method: 'POST', body: blob, headers: { 'content-type': blob.type }, signal: AbortSignal.timeout(60e3) });
  const post = (path, body) => call(path, { method: 'POST', body: JSON.stringify(body) });
  const enc = encodeURIComponent;
  const or = (ok, x) => { if (!ok(x)) throw new Error('The answer could not be read'); return x; };
  return {
    // No server behind the page: the address is missing, or something other than the API answers it.
    init: async () => { let r; try { r = await call('me'); } catch (e) { throw e.status === 404 ? Object.assign(e, { off: true }) : e; } if (!r?.me?.principal) throw Object.assign(new Error('No API'), { off: true }); return r; },
    words: sound,
    conversations: async () => or(areConversations, (await call('conversations')).conversations),
    messages: async (id) => or((d) => isConversation(d.conversation) && areMessages(d.messages), await call(`conversations/${enc(id)}/messages`)),
    create: async (agents, send_key, people = [], group = false) => or(isConversation, (await post('conversations', { agents, send_key, ...(group ? { people, group: true } : {}) })).conversation),
    change: (id, b) => post(`conversations/${enc(id)}/members`, b),
    send: async (id, { files, ...msg }) => { if (!files?.length) return (await post(`conversations/${enc(id)}/messages`, msg)).message; const f = new FormData(); f.append('message', JSON.stringify(msg)); for (const x of files) f.append('file', x.blob, x.name); return (await call(`conversations/${enc(id)}/messages`, { method: 'POST', body: f })).message; },
    files: true,
    react: (id, mid, emoji, add) => (add ? post(`conversations/${enc(id)}/messages/${enc(mid)}/reactions`, { emoji }) : call(`conversations/${enc(id)}/messages/${enc(mid)}/reactions/${enc(emoji)}`, { method: 'DELETE' })),
  };
}

async function demoSource() {
  const [{ demoData, DEMO_ME, DEMO_PINS, domainOf, DEMO_ARCHIVED }, directory] = await Promise.all([
    import('./fixtures/demo.js'),
    fetch('fixtures/directory.json').then((r) => r.json()),
  ]);
  const convs = demoData();
  const V = viewerState(storage, 'business-os-chat:v1:demo');
  if (!V.get('seeded', false)) {
    V.set('read', Object.fromEntries(convs.map((c) => [c.id, new Date(c.readAt).toISOString()])));
    V.set('pins', DEMO_PINS);
    V.set('archived', DEMO_ARCHIVED);
    V.set('seeded', true);
  }
  const byId = (id) => convs.find((c) => c.id === id);
  const forMe = (c) => { const a = acknowledgements(c.messages); return c.messages.filter((m) => m.author !== DEMO_ME.principal && a.get(m.id)?.some((x) => x.who === DEMO_ME.principal && x.state !== 'acknowledged')).length; };
  const lateOf = (c) => [...overdue(c.messages, Date.now()).values()].sort((x, y) => Date.parse(x.due) - Date.parse(y.due))[0] || null;
  const summary = (c) => ({ ...c, messages: undefined, to_acknowledge: forMe(c), late_since: lateOf(c)?.due || null, late_action: lateOf(c)?.action || null, last: c.messages.filter((m) => m.kind === 'message' && (m.body || m.envelope.type !== 'ACK')).pop() || null });
  return {
    viewer: V,
    init: async () => ({ me: DEMO_ME, directory: publicDirectory(directory, domainOf), groups: true }),
    conversations: async () => convs.map(summary)
      .sort((a, b) => (b.last?.created_at || b.created_at).localeCompare(a.last?.created_at || a.created_at)),
    messages: async (id) => { const c = byId(id); if (!c) throw new Error('No such conversation'); return { conversation: summary(c), messages: c.messages.map((m) => ({ ...m })), events: c.events || [], people: c.people || [] }; },
    change: async (id, b) => { const c = byId(id); const act = ['add', 'remove', 'leave'].find((k) => b[k]); const who = act === 'leave' ? DEMO_ME.principal : b[act]; c.events = [...(c.events || []), { act, principal: who, by: DEMO_ME.principal, history: b.history === true, at: new Date().toISOString() }]; c.people = [...(c.people || []).filter((p) => p.principal !== who), { principal: who, act, signed_in: 'x' }]; c.room += 1; if (act === 'add') c.participants.push(who); else c.participants = c.participants.filter((p) => p !== who); if (act === 'leave') Object.assign(c, { past: true, out: { act, at: new Date().toISOString() }, participants: [DEMO_ME.principal], messages: c.messages.filter((m) => m.author === DEMO_ME.principal || c.messages.some((x) => x.author === DEMO_ME.principal && x.in_reply_to === m.id) || (m.envelope.type === 'ACK' && c.messages.some((x) => x.id === m.in_reply_to && x.author === DEMO_ME.principal))) }); return {}; },
    create: async (agents, key, people = [], group = false) => {
      const parts = [DEMO_ME.principal, ...people, ...agents];
      const found = !group && convs.find((c) => c.participants.length === parts.length && parts.every((p) => c.participants.includes(p)));
      if (found) return summary(found);
      const c = { id: `demo-${Date.now().toString(36)}`, title: `Chat: ${agents.map((a) => principalById(directory, a)?.display_name || shortId(a)).join(', ')}`, kind: group ? 'group' : 'pair', room: 1, participants: parts, created_by: DEMO_ME.principal, created_at: new Date().toISOString(), messages: [], people: parts.map((p) => ({ principal: p, act: 'start', signed_in: 'x' })) };
      convs.push(c);
      return summary(c);
    },
    send: async (id, { text = '', type = 'STATUS', in_reply_to, send_key, to }) => {
      const c = byId(id);
      const envelope = buildEnvelope({ from: DEMO_ME.principal, to: type === 'ACK' ? [c.messages.find((x) => x.id === in_reply_to).author] : to?.length ? to : c.participants.filter((p) => (c.kind === 'group' ? isPerson(p) && p !== DEMO_ME.principal : p.startsWith('agent:'))), type, inReplyTo: in_reply_to, messageId: type === 'ACK' ? `ACK-${await ackTail(DEMO_ME.principal, in_reply_to)}` : `DEMO-${await sendTail(DEMO_ME.principal, send_key)}` });
      const was = c.messages.find((x) => x.id === envelope.message_id); if (was) return was;
      const m = { id: envelope.message_id, conversation_id: id, kind: 'message', payload: null, author: DEMO_ME.principal, body: text, envelope, in_reply_to: in_reply_to || null, created_at: new Date().toISOString() };
      c.messages.push(m);
      return m;
    },
    react: async (id, mid, emoji, add) => { const m = byId(id).messages.find((x) => x.id === mid); const l = (m.reactions || []).map((r) => ({ ...r, who: r.who.filter((w) => w !== DEMO_ME.principal) })); if (add) { const r = l.find((x) => x.emoji === emoji); if (r) r.who.push(DEMO_ME.principal); else l.push({ emoji, who: [DEMO_ME.principal] }); } m.reactions = l.filter((r) => r.who.length); return { reactions: m.reactions }; },
  };
}

// ---------- state ----------
const S = { src: null, V: null, me: null, directory: null, conversations: [], current: null, messages: [], replyTo: null, events: [], people: [], to: new Map(), acks: new Map(), failed: [], acking: new Map(), drafts: new Map(), boxOf: null, groups: false, query: '', view: 'chats', actionFor: null, loadingConv: null, ctx: null, press: null, selecting: null };

const VENDOR = { anthropic: 'Anthropic', openai: 'OpenAI', google: 'Google', other: '', human: '' };
const WAKE = { EVENT: 'When a message arrives', SCHEDULED: 'On a schedule', SESSION: 'When someone starts it', HUMAN_ASSISTED: 'When someone starts it' };

const agentsOf = (c) => c.participants.filter((p) => p !== S.me.principal);
const dirEntry = (id) => principalById(S.directory, id);
const realName = (id) => (id === S.me.principal ? S.me.name : dirEntry(id)?.display_name || shortId(id));
const nameOf = realName;
// A name carries its kind and domain when tagNeeded says so: tagEl() beside an element, named() inside a sentence. The profile always shows them.
const tagOf = (id) => whoTag(id, S.directory, S.me);
const tags = (ids) => [...new Set([].concat(ids).map((id) => tagNeeded(id, S.directory, S.me)))].filter(Boolean).join(', ');
const tagEl = (ids, tag = 'span') => (tags(ids) ? h(tag, { class: 'who-tag', text: tags(ids) }) : null);
/** In a group the word stands beside an agent's name, unless its mark says it already. */
const kindEl = (id) => (id.startsWith('agent:') && !tags(id) ? [' ', h('small', { class: 'kind', text: 'agent' })] : null);
/** For a group, in the list: that some names look alike; the ids stand where somebody chooses or believes a name. Other marks stay. */
const groupTag = (ids) => { const alike = ids.filter((id) => tags(id).endsWith(` · ${id}`)); const t = [alike.length ? 'Some names look alike' : '', tags(ids.filter((id) => !alike.includes(id)))].filter(Boolean).join('. '); return t ? h('span', { class: 'who-tag', text: t }) : null; };
const named = (id) => (tags(id) ? `${nameOf(id)} (${tags(id)})` : nameOf(id));
const convName = (c) => (isGroup(c) ? roomName(c, S.me.principal, (id) => nameOf(id)) : agentsOf(c).map((id) => nameOf(id)).join(', ')); // always beside tagEl()
const isUnread = (c) => S.V.isUnread(c, S.me.principal);
const isThumb = (m) => m.envelope?.type === 'ACK' && !m.body;
const oneToOne = (agent) => S.conversations.find((c) => !isGroup(c) && c.participants.length === 2 && c.participants.includes(agent));
const singleOf = (c) => (!isGroup(c) && agentsOf(c).length === 1 ? agentsOf(c)[0] : null);
const wakeText = (p) => (p?.wake ? `${WAKE[p.wake.mode] || p.wake.mode}${p.wake.cadence ? ` (${p.wake.cadence})` : ''}` : '');

function avatar(idOrIds, size) {
  const ids = [].concat(idOrIds);
  const el = h('span', { class: 'avatar', 'aria-hidden': 'true', 'data-initials': ids.length === 1 ? initials(nameOf(ids[0])) : ids.slice(0, 2).map((i) => initials(nameOf(i))[0]).join('') }); // drawn by the style sheet: decoration, not words in a button
  S.colours ||= avatarColours(S.directory.principals.map((p) => p.id));
  if (ids.length === 1 && isPerson(ids[0])) el.classList.add('person'); // a ring: this is a person
  el.style.background = ids.length !== 1 ? '#5a5f68' : S.colours.get(ids[0]) || avatarColour(ids[0]); // a group is grey
  if (size) el.style.setProperty('--size', `${size}px`);
  return el;
}
/** Tapping an avatar opens the card, or for a group the list of who is in it. */
function avatarBtn(ids) {
  if (!ids.length) return h('span', { class: 'av-btn' }, avatar([]));
  return h('button', { type: 'button', class: 'av-btn', 'aria-label': `About ${ids.map((id) => named(id)).join(', ')}`, onclick: () => openProfile(ids) }, avatar(ids.length === 1 ? ids[0] : ids));
}

let toastTimer;
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2600); }

async function copy(text, failed = `Copy this ID: ${text}`) {
  try { await navigator.clipboard.writeText(text); toast('Copied'); return; } catch { /* fall back */ }
  const host = document.querySelector('dialog[open]') || document.body;
  const ta = h('textarea', { class: 'sr-only', readonly: true, 'aria-hidden': 'true' }); ta.value = text; host.append(ta); ta.select();
  let ok = false; try { ok = document.execCommand('copy'); } catch { ok = false; }
  ta.remove();
  toast(ok ? 'Copied' : failed);
}

// ---------- home ----------
function renderHome() {
  const archivedView = S.view === 'archived';
  const q = S.query.trim().toLowerCase();
  const matches = (c) => !q || `${convName(c)} ${c.last ? previewText(c.last.body, 400) : ''}`.toLowerCase().includes(q);
  const visible = S.conversations.filter((c) => S.V.isArchived(c.id) === archivedView && matches(c));
  $('archived-head').hidden = !archivedView;
  const box = $('list'); box.replaceChildren();
  const pinned = archivedView || q ? [] : S.V.pins().filter((id) => dirEntry(id));
  // A pinned chat stands above; it is not shown a second time.
  const rows = visible.filter((c) => !(singleOf(c) && pinned.includes(singleOf(c))));
  box.append(h('h3', { id: 'sec-list', class: 'sr-only', text: archivedView ? 'Archived chats' : 'Chats' }), h('ul', { class: 'list', 'aria-labelledby': 'sec-list' }, rows.map(rowEl)));
  const nArchived = S.conversations.filter((c) => S.V.isArchived(c.id)).length;
  if (!archivedView && nArchived && !q) box.append(h('button', { class: 'archived-row', type: 'button', onclick: () => { S.view = 'archived'; renderHome(); $('archived-back').focus(); } }, icon('archive'), h('span', { text: `Archived (${nArchived})` })));
  const empty = $('empty');
  empty.hidden = visible.length > 0 || pinned.length > 0;
  empty.textContent = q ? 'No chats match your search.' : archivedView ? 'Nothing archived.' : 'No chats yet. Start one with the plus button.';

  const pinEl = $('pins'); pinEl.replaceChildren();
  pinEl.hidden = archivedView || !!q;
  for (const id of pinned) {
    const c = oneToOne(id);
    const unread = c && isUnread(c) && !S.V.isMuted(c.id);
    const a = h('a', { class: 'pin', href: c ? `#/c/${encodeURIComponent(c.id)}` : `#/new/${encodeURIComponent(id)}` },
      avatar(id),
      h('span', { class: 'pin-label' }, h('span', { text: nameOf(id) }), h('span', { class: 'sr-only', text: unread ? ', pinned, unread' : ', pinned' }), unread ? h('span', { class: 'dot', 'aria-hidden': 'true' }) : null), tagEl(id), c?.late_since ? h('span', { class: 'late', text: lateText(c.late_since, c.late_action) }) : null, c ? toAck(c) : null);
    if (c) touchMenu(a, () => openCtx(c));
    pinEl.append(h('li', {}, a));
  }
}

/** How many messages here wait for my acknowledgement. */
const toAck = (c) => (c.to_acknowledge ? h('span', { class: 'to-ack', text: `${c.to_acknowledge} to acknowledge` }) : null);
const dayAt = (iso) => `${dayWord(iso).replace(/^(Today|Yesterday)$/, (w) => w.toLowerCase())} ${clockTime(iso)}`;
/** A time inside a sentence: the day is not capitalised, but for a name of a day. */
const inLine = (iso, now) => dayTime(iso, now).replace(/^Yesterday/, 'yesterday');
const lateText = (due, action = 'answer') => `${action === 'thumb' ? 'Not confirmed yet' : 'No answer yet'}, was due ${dayAt(due)}`;
/** Does a name with its mark stand in front of this text? Then it wraps: a mark, and above all the end of an id, is never cut. */
const marked = (m) => m.author !== S.me.principal && !!tags(m.author);
/** What the list says of the last message: who, unless it is the row's own agent; someone unverified is said first and never as that agent. */
/** A message of files only, in a word. */
const filesWord = (l = []) => (l.length === 1 ? (l[0].type === 'application/pdf' ? 'PDF' : l[0].type?.startsWith('image/') ? 'Photo' : 'File') : l.every((f) => f.type?.startsWith('image/')) ? `${l.length} photos` : `${l.length} files`);
function previewOf(c) {
  const m = c.last; if (!m) return 'No messages yet';
  const agents = agentsOf(c); const text = m.body || !m.payload?.files?.length ? previewText(m.body) : filesWord(m.payload.files); const sp = m.payload?.dictated ? ', spoken' : ''; // as the message says Spoken
  if (m.author === S.me.principal) return `You${sp}: ${text}`;
  if (!attribute(m.author, m.envelope, S.directory).verified) return `Unverified sender${sp}: ${text}`;
  return isGroup(c) || agents.length > 1 || m.author !== agents[0] ? `${named(m.author)}${sp}: ${text}` : sp ? `Spoken: ${text}` : text;
}

function rowEl(c) {
  const unread = isUnread(c); const muted = S.V.isMuted(c.id);
  const last = c.last; const agents = agentsOf(c);
  const single = singleOf(c);
  const pinned = single && S.V.pins().includes(single);
  const li = h('li', { class: 'row-wrap' });
  const swipe = h('div', { class: 'swipe-actions', 'aria-hidden': 'true' },
    single ? h('button', { type: 'button', tabindex: '-1', class: 'sw sw-pin', onclick: () => { S.V.togglePin(single); renderHome(); } }, icon(pinned ? 'unpin' : 'pin'), h('span', { text: pinned ? 'Unpin' : 'Pin' })) : null,
    h('button', { type: 'button', tabindex: '-1', class: 'sw sw-archive', onclick: () => archive(c) }, icon('archive'), h('span', { text: S.V.isArchived(c.id) ? 'Unarchive' : 'Archive' })));
  const a = h('a', { class: `row${unread ? ' unread' : ''}`, href: `#/c/${encodeURIComponent(c.id)}`, 'aria-current': S.current?.id === c.id ? 'page' : null, 'data-unread': unread && !muted ? '1' : null },
    h('span', { class: 'row-av' }),
    h('span', { class: 'row-main' },
      h('span', { class: 'row-top' }, h('span', { class: 'row-name', text: convName(c) }), h('span', { class: 'row-time', text: relativeTime(last?.created_at || c.created_at) })),
      isGroup(c) ? groupTag(agents) : tagEl(agents),
      h('span', { class: 'row-bottom' }, c.late_since ? h('span', { class: 'row-preview late', text: lateText(c.late_since, c.late_action) }) : h('span', { class: `row-preview${c.last && marked(c.last) && previewOf(c).includes(tags(c.last.author)) ? ' whole' : ''}`, text: previewOf(c) }),
        muted ? h('span', { class: 'muted-icon', title: 'Muted' }, icon('mute'), h('span', { class: 'sr-only', text: ', muted' })) : null,
        unread ? h('span', { class: `dot${muted ? ' dot-muted' : ''}`, role: 'img', 'aria-label': 'Unread' }) : null), toAck(c)));
  const more = h('button', { class: 'row-more', type: 'button', 'aria-label': `Options for ${convName(c)}`, title: 'Options', onclick: () => openCtx(c) }, icon('more'));
  const front = h('div', { class: 'row-front' }, a, avatarBtn(agents), more);
  li.append(swipe, front);
  touchMenu(front, () => openCtx(c), li);
  return li;
}

// Long-press (touch) or right-click opens the context sheet. In the list,
// swipe left reveals Pin and Archive. The sheet holds the same actions for keyboard and screen readers.
function touchMenu(el, open, li) {
  let start = null; let timer = null; let suppress = false;
  el.addEventListener('contextmenu', (e) => { e.preventDefault(); open(); });
  el.addEventListener('click', (e) => { if (suppress) { e.preventDefault(); suppress = false; } });
  el.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') return;
    start = { x: e.clientX, y: e.clientY, dx: 0 }; suppress = false;
    timer = setTimeout(() => { suppress = true; start = null; open(); }, 480);
  });
  el.addEventListener('pointermove', (e) => {
    if (!start) return;
    const dx = e.clientX - start.x; const dy = Math.abs(e.clientY - start.y);
    if (Math.abs(dx) > 8 || dy > 8) clearTimeout(timer);
    if (!li || dy > 24) return;
    start.dx = dx;
    if (Math.abs(dx) > 8) { suppress = true; el.style.transform = `translateX(${Math.max(-150, Math.min(dx, 0))}px)`; }
  });
  const end = () => {
    clearTimeout(timer);
    if (li && start) {
      el.style.transform = '';
      if (start.dx < -72) { closeRevealed(); li.classList.add('revealed'); }
    }
    start = null;
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', () => { clearTimeout(timer); el.style.transform = ''; start = null; });
}
function closeRevealed() { for (const r of document.querySelectorAll('.row-wrap.revealed')) r.classList.remove('revealed'); }

function archive(c) {
  const now = S.V.toggleArchive(c.id);
  toast(now ? 'Archived. Find it under Archived.' : 'Moved back to chats.');
  renderHome();
}

// ---------- context sheet ----------
function openCtx(c) { S.ctx = c; renderCtx(); if (!$('ctx').open) $('ctx').showModal(); }
function menuBtn(iconName, label, onclick) {
  return h('li', {}, h('button', { type: 'button', class: 'menu-btn', onclick }, icon(iconName), h('span', { text: label })));
}
function renderCtx() {
  const c = S.ctx; const agents = agentsOf(c); const single = singleOf(c);
  const body = $('ctx-body'); body.replaceChildren();
  const close = () => { $('ctx').close(); renderHome(); };
  const pinned = single && S.V.pins().includes(single); const muted = S.V.isMuted(c.id); const archived = S.V.isArchived(c.id);
  body.append(h('header', { class: 'ctx-head' }, avatar(single || agents, 40), h('div', {}, h('h2', { id: 'ctx-name', text: convName(c) }), tagEl(agents, 'p'))), h('ul', { class: 'menu' },
    single ? menuBtn(pinned ? 'unpin' : 'pin', pinned ? 'Unpin' : 'Pin', () => { S.V.togglePin(single); close(); }) : null,
    menuBtn(muted ? 'bell' : 'mute', muted ? 'Unmute' : 'Mute', () => { S.V.toggleMute(c.id); close(); }),
    menuBtn('archive', archived ? 'Move back to chats' : 'Archive', () => { $('ctx').close(); archive(c); }),
    c.past ? null : menuBtn('user', isGroup(c) ? 'Who is in it' : 'About', async () => { $('ctx').close(); if (!isGroup(c)) return openProfile(agents); location.hash = `#/c/${encodeURIComponent(c.id)}`; await openConversation(c.id); openRoom(); })));
  body.querySelector('.menu-btn')?.focus();
}

// ---------- the card: what is recorded about an agent, and nothing else ----------
function openProfile(ids) {
  S.question = false; $('profile-close').hidden = false;
  const body = $('profile-body'); body.replaceChildren();
  $('profile-copy').hidden = ids.length !== 1;
  if (ids.length !== 1) body.append(h('h2', { id: 'profile-name', text: 'In this chat' }), h('ul', { class: 'menu' }, ids.map((id) => h('li', {}, h('button', { type: 'button', class: 'menu-btn', onclick: () => openProfile([id]) }, avatar(id, 40), h('span', { text: named(id) }))))));
  else {
    const [id] = ids; const p = dirEntry(id);
    const fact = (k, v) => (v ? [h('dt', { text: k }), h('dd', { text: v })] : []);
    body.append(h('div', { class: 'profile-head' }, avatar(id, 88), h('h2', { id: 'profile-name' }, h('span', { text: nameOf(id) })), h('p', { class: 'who-tag', text: tags(id) || tagOf(id) }),
      p?.tagline ? h('p', { class: 'tagline', text: p.tagline }) : null),
    h('dl', { class: 'facts' }, fact('Does', p?.role), fact('Vendor', VENDOR[p?.vendor] ?? p?.vendor), fact('Model', p?.model), fact('Answers', wakeText(p)),
      fact('State', p?.status && p.status !== 'ACTIVE' ? (p.status === 'DEGRADED' ? 'Limited: it does not work fully now' : p.status.charAt(0) + p.status.slice(1).toLowerCase()) : ''),
      fact('Sender', p ? 'Verified, in the agent directory' : 'Not verified, not in the agent directory')));
    $('profile-copy').onclick = () => copy(id);
  }
  if (!$('profile').open) $('profile').showModal();
}

// ---------- who is in it ----------
const sheet = (title, ...kids) => { $('profile-copy').hidden = true; $('profile-close').hidden = !!S.question; $('profile-body').replaceChildren(h('h2', { id: 'profile-name', text: title }), ...kids.filter(Boolean)); if (!$('profile').open) $('profile').showModal(); };
const big = (label, onclick, cls = 'primary') => h('button', { type: 'button', class: `${cls} wide`, onclick, text: label });
function openRoom() {
  const c = S.current; if (c.past) return; S.question = false;
  const row = (id) => { const may = mayChange(c, S.me.principal, id); return h('li', { class: 'member' }, h('button', { type: 'button', class: 'menu-btn', onclick: () => openProfile([id]) }, avatar(id, 40), h('span', {}, h('span', { text: id === S.me.principal ? 'You' : nameOf(id) }), id === S.me.principal ? null : tagEl(id), id === c.created_by ? h('small', { text: 'Started it' }) : null)), may.remove ? h('button', { type: 'button', class: 'link', 'aria-label': `Take out ${named(id)}`, text: 'Take out', onclick: () => takeOut(id) }) : null); };
  const may = mayChange(c, S.me.principal);
  sheet('Who is in it', h('h3', { class: 'acks-title', text: 'People' }), h('ul', { class: 'menu' }, c.participants.filter(isPerson).map(row)), h('h3', { class: 'acks-title', text: 'Agents' }), h('ul', { class: 'menu' }, c.participants.filter((x) => !isPerson(x)).map(row)),
    h('p', { class: 'sheet-note', text: `Only the person who started it can add someone or take a person out${S.people.some((p) => p.principal === c.created_by && ['leave', 'remove', 'away'].includes(p.act)) ? '; they are no longer here' : ''}. Any person here can take an agent out, except the last one.` }),
    may.add ? big('Add someone', addSomeone) : null, may.leave ? h('button', { type: 'button', class: 'link', text: 'Leave', onclick: leave }) : null);
}
async function change(b, words) {
  const c = S.current; S.question = false; $('profile').close();
  try { await S.src.change(c.id, { ...b, room: c.room }); } catch (e) { toast(e.refused ? `${words}: ${e.message}` : 'Not sure it was done. Look again in a moment.'); }
  try { const d = await S.src.messages(c.id); S.conversations = await S.src.conversations(); if (S.current?.id === c.id) { takeIn(d); $('composer').hidden = !!S.current.past; $('gone').hidden = !S.current.past; renderConv(); } renderHome(); } catch { /* the next look shows it */ }
}
function addSomeone() {
  S.question = false;
  const c = S.current; const left = new Set(S.people.filter((p) => p.act === 'leave').map((p) => p.principal)); const can = S.directory.principals.filter((p) => !c.participants.includes(p.id) && !left.has(p.id) && isActive(p) && /^(human|agent):/.test(p.id));
  sheet('Add someone', h('ul', { class: 'menu' }, can.map((p) => h('li', {}, h('button', { type: 'button', class: 'menu-btn', onclick: () => addOne(p.id) }, avatar(p.id, 40), h('span', {}, h('span', { text: nameOf(p.id) }), tagEl(p.id)))))), can.length ? null : h('p', { class: 'sheet-note', text: 'Everybody is in it.' }));
}
function addOne(id) {
  const n = named(id);
  if (!isPerson(id)) return sheet(`Add ${n}?`, h('p', { class: 'sheet-note', text: `${n} will be able to read everything from now on, also what is not for it. It reads nothing from before.` }), big(`Add ${n}`, () => change({ add: id }, 'Not added')));
  const pick = (v, t, note, on) => h('label', { class: 'choice' }, h('input', { type: 'radio', name: 'history', value: v, checked: on }), h('span', {}, h('span', { text: t }), note ? h('small', { text: note }) : null));
  sheet(`Add ${n}`, h('fieldset', { class: 'agents' }, h('legend', { text: `What ${n} can read` }), pick('', 'From now on', '', true), pick('1', 'Everything you can read', 'Everyone here will see that you chose this.', false)), big(`Add ${n}`, () => change({ add: id, ...($('profile-body').querySelector('input[name="history"]:checked')?.value ? { history: true } : {}) }, 'Not added')));
}
function takeOut(id) {
  const n = named(id); S.question = true;
  sheet(`Take ${n} out?`, h('p', { class: 'sheet-note', text: `${isPerson(id) ? 'They will lose this conversation, earlier messages too, except what they wrote, acknowledged or replied to.' : 'It will lose all of this conversation.'} Everyone here will see that you did it.` }), big(`Keep ${n}`, openRoom), big(`Take ${n} out`, () => change({ remove: id }, 'Not taken out'), 'secondary'));
}
function leave() {
  S.question = true;
  sheet('Leave?', h('p', { class: 'sheet-note', text: `This is final: nobody can add you to this conversation again. You will lose this conversation, earlier messages too, except what you wrote, acknowledged or replied to.${S.current.created_by === S.me.principal ? ' You started it: after you, nobody can add or take out people.' : ''} Everyone here will see that you left.` }), big('Stay', openRoom), big('Leave', () => change({ leave: true }, 'Not left'), 'secondary'));
}

// ---------- conversation ----------
/** What was being written stays with its own chat. */
function swapBox(id) {
  VOICE.drop(); if (S.boxOf) S.drafts.set(S.boxOf, { text: $('text').value, replyTo: S.replyTo });
  const d = S.drafts.get(id) || { text: '', replyTo: null }; FILES.show(id);
  S.boxOf = id; $('text').value = d.text; renderTo(); S.replyTo = d.replyTo; renderReplyBar(); autoGrow(); VOICE.fresh();
}
/** What the service says of a chat: its messages and, in a group, what happened to the room and who is asked there. */
function takeIn(d) { S.current = d.conversation; S.messages = d.messages; S.events = Array.isArray(d.events) ? d.events : []; S.people = Array.isArray(d.people) ? d.people : []; }
async function openConversation(id) {
  if (stays()) return;
  S.loadingConv = id;
  let data;
  try { data = await S.src.messages(id); } catch (e) { toast(e.message); location.hash = '#/'; return; }
  if (S.loadingConv !== id) return;
  const changed = S.current?.id !== id;
  takeIn(data);
  $('app').dataset.view = 'conv';
  $('conv-empty').hidden = true;
  for (const el of ['conv-head', 'msgs-wrap', 'composer']) $(el).hidden = false;
  $('composer').hidden = !!S.current.past; $('gone').hidden = !S.current.past;
  if (S.boxOf !== id) swapBox(id); // shown first: a hidden box has no height to measure
  renderConv(changed ? 'open' : 'refresh');
  renderHome();
  if (changed && wide() && !$('compose-row').hidden) $('text').focus({ preventScroll: true });
}
function renderConv(mode = 'refresh') { renderConvHead(); renderMessages(mode); }

function renderConvHead() {
  const c = S.current; const agents = agentsOf(c);
  const single = singleOf(c); const group = isGroup(c);
  $('conv-avatar').replaceWith(Object.assign(avatar(single || agents), { id: 'conv-avatar' }));
  $('conv-name').replaceChildren(h('span', { text: convName(c) }));
  $('conv-count').textContent = !group ? '' : c.past ? `${c.out?.act === 'leave' ? 'You left' : 'You were taken out'}, ${inLine(c.out.at)}` : `${c.participants.length} with you`;
  // In a group the ids stand where a name is chosen or believed, not in the header; what is not a look-alike's mark stays in it.
  const alike = group ? agents.filter((id) => tags(id).endsWith(` · ${id}`)) : []; const rest = agents.filter((id) => !alike.includes(id));
  $('conv-alike').hidden = !alike.length; $('conv-alike').onclick = openRoom;
  $('conv-tag').textContent = tags(rest); $('conv-tag').hidden = !tags(rest);
  $('conv-who').disabled = !!c.past; $('conv-who').hidden = !!c.past; $('conv-who').setAttribute('aria-label', group ? (c.past ? convName(c) : `Who is in it: ${agents.map((id) => named(id)).join(', ')}`) : `About ${agents.map((id) => named(id)).join(', ')}`);
  renderTo();
}

function renderMessages(mode) {
  const wrap = $('msgs-wrap');
  const atBottom = wrap.scrollHeight - wrap.scrollTop - wrap.clientHeight < 80;
  const prevTop = wrap.scrollTop;
  const at = document.activeElement?.id?.startsWith('edit-') ? { id: document.activeElement.id, a: document.activeElement.selectionStart, b: document.activeElement.selectionEnd } : null;
  const list = $('msgs'); list.replaceChildren();
  const now = Date.now();
  const enriched = S.messages.map((m) => ({ ...m, attribution: m.kind === 'system' ? null : attribute(m.author, m.envelope, S.directory) }));
  S.acks = acknowledgements(enriched); S.late = overdue(enriched, Date.now());
  const byId = new Map(enriched.map((m) => [m.id, m]));
  const readAt = S.V.readAt(S.current.id);
  const group = isGroup(S.current) || agentsOf(S.current).length > 1;
  const shown = enriched.filter((m) => m.kind !== 'system' && !isThumb(m));
  let above = null; let unreadSep = null;
  const items = timeline(shown, group ? S.events : [], { now, marked: (id) => !!tags(id), unknown: (m) => (m.attribution?.verified === false ? m.attribution.note || 'unverified' : '') });
  for (const x of items) {
    if (x.day) { list.append(h('li', { class: 'sep' }, h('time', { datetime: x.at, title: fullDateTime(x.at), text: x.day }))); continue; }
    if (x.event) { list.append(h('li', { class: 'room-line', text: eventText(x.event, S.me.principal, (id) => named(id), clockTime(x.event.at)) })); above = null; continue; }
    const m = x.message; const mine = m.author === S.me.principal;
    if (!mine && m.created_at > readAt) {
      if (!unreadSep && mode === 'open' && readAt) { unreadSep = h('li', { class: 'sep unread-sep', id: 'unread-sep', text: 'Unread messages' }); list.append(unreadSep); }
    }
    const el = messageEl(m, { mine, group, byId, above, now, head: x.head }); above = m;
    list.append(el);
    if (el.querySelector('.thumb, .status b') && !S.V.get('told', false)) { if (!S.tell) S.tell = m.id; }
    if (S.tell === m.id) { list.append(h('li', { class: 'sep tell', text: 'A thumb says the message was read and understood. It never approves anything.' })); S.V.set('told', true); }
  }
  if (S.current.past) list.append(h('li', { class: 'room-line', text: `${S.current.out?.act === 'leave' ? 'You left' : 'You were taken out'}, ${inLine(S.current.out.at, now)}.` }));
  // One that was not sure and is there after all is simply there.
  // The same receipt as the send's own: this very message, its words, what it answers and its spoken mark.
  const there = (f) => f.draft === undefined && f.tail && enriched.some((m) => receipt(m, f));
  if (S.failed.some((f) => there(f))) { S.failed = S.failed.filter((f) => !there(f)); keepFailed(); }
  for (const f of S.failed.filter((x) => x.conv === S.current.id && !x.busy)) list.append(failedEl(f));
  const back = at && document.getElementById(at.id); if (back) { back.focus({ preventScroll: true }); back.setSelectionRange(at.a, at.b); }
  if (!enriched.length) list.append(h('li', { class: 'sep', text: 'No messages yet.' }));
  if (mode === 'open') wrap.scrollTop = unreadSep ? unreadSep.offsetTop - 12 : wrap.scrollHeight;
  else wrap.scrollTop = atBottom ? wrap.scrollHeight : prevTop;
  const last = [...enriched].reverse().find((m) => m.kind !== 'system');
  if (last) S.V.markRead(S.current.id, last.created_at);
}

/** The name in a quote; a message whose sender is not verified is never quoted under a plain name. */
const quoted = (t) => (t.author === S.me.principal && t.attribution?.verified !== false ? 'You' : t.attribution?.verified ? named(t.author) : `Unverified sender (${tagOf(t.author)})`);
/** A message's files: photos shown, PDFs offered as a download; a kind this page doesn't know is not offered at all. */
function filesEl(m) {
  const l = Array.isArray(m.payload?.files) && !DEMO ? m.payload.files : []; const at = (f) => `api/files/${encodeURIComponent(m.id)}/${Number(f.n)}`;
  return l.filter((f) => Number.isInteger(f.n) && f.n >= 1 && f.n <= 4).map((f) => (['image/jpeg', 'image/png', 'image/webp'].includes(f.type) ? h('a', { class: 'file-link', href: at(f), target: '_blank', rel: 'noopener' }, h('img', { class: 'file-photo', src: at(f), alt: String(f.name || 'Photo'), loading: 'lazy', ...(f.width > 0 && f.height > 0 ? { width: String(f.width), height: String(f.height) } : {}) }))
    : f.type === 'application/pdf' ? h('a', { class: 'file-doc', href: at(f), download: savedName(f.name, f.type), text: `${f.name} · ${sizeWords(Number(f.bytes) || 0)}` }) : null)).filter(Boolean);
}
function messageEl(m, { mine, group, byId, above, now, head }) {
  const a = m.attribution;
  const bubble = h('div', { class: `bubble${S.selecting === m.id ? ' selectable' : ''}` });
  const target = m.in_reply_to && byId.get(m.in_reply_to);
  if (target && target.kind !== 'system' && target !== above && target.body) bubble.append(h('button', { class: `quote${marked(target) ? ' whole' : ''}`, type: 'button', title: 'Show the original message', onclick: () => flash(target.id) },
    h('span', { class: 'sr-only', text: 'In reply to ' }), h('strong', { text: quoted(target) }), h('span', { text: previewText(target.body, 120) })));
  const content = h('div', { class: 'content' });
  content.innerHTML = renderMarkdown(m.body); // escaped first, safe subset only (lib/markdown.js)
  bubble.append(...filesEl(m), content);
  const meta = h('div', { class: 'meta' }, h('time', { datetime: m.created_at, title: fullDateTime(m.created_at), text: clockTime(m.created_at) }), m.payload?.dictated ? h('span', { class: 'spoken', text: 'Spoken' }) : null, statusEl(m, mine));
  bubble.append(meta);
  const owed = S.late?.get(m.id); const late = owed ? lateText(owed.due, owed.action) : '';

  if (m.earlier) bubble.prepend(h('p', { class: 'earlier', text: 'A reply to an earlier message' }));
  const li = h('li', { class: `msg ${mine ? 'mine' : 'theirs'}${isGroup(S.current) ? ' in-group' : ''}${head ? ' head' : ''}`, id: `m-${m.id}`, 'data-id': m.id, tabindex: '-1' });
  if (!mine && head && isGroup(S.current)) li.append(h('span', { class: 'face' }, avatar(m.author, 36)));
  if (!mine && (head || !group) && (group || !a.verified || m.author !== agentsOf(S.current)[0])) li.append(h('button', { type: 'button', class: 'sender', onclick: () => openProfile([m.author]) }, h('span', { text: a.verified ? nameOf(m.author) : a.name }), group ? kindEl(m.author) : null, a.verified ? tagEl(m.author) : null));
  if (!mine && a.note) li.append(h('span', { class: 'note', text: a.note }));
  // One button, shown on hover and on focus (on a phone, to a screen reader): it opens the same menu as a long press.
  const at = clockTime(m.created_at);
  const tools = h('div', { class: 'tools' }, h('button', { type: 'button', 'aria-label': `Options for the message at ${at}`, 'aria-haspopup': 'menu', title: 'Options', onclick: (e) => openPress(m, e.currentTarget) }, icon('more')));
  li.append(h('div', { class: 'line' }, bubble, tools));
  m.reactions = Array.isArray(m.reactions) ? m.reactions.filter((r) => typeof r?.emoji === 'string' && Array.isArray(r.who) && r.who.length && r.who.every((w) => typeof w === 'string')) : []; if (m.reactions.length) li.append(reactionsEl(m));
  if (late) li.append(h('span', { class: 'late', text: late }));
  if (mine && isGroup(S.current)) li.append(...groupStatus(m));
  bubbleGestures(li, bubble, m);
  return li;
}

const mineAck = (m) => S.acks.get(m.id)?.find((x) => x.who === S.me.principal);
/** One tick: stored. A thumb: read and understood, only by the explicit act, never by opening or replying. Tap for who and when. */
/** In a group the state stands in words under one's own message; somebody who is out sees what was there when they went. */
function groupStatus(m) {
  const all = S.acks.get(m.id) || []; const yes = all.filter((x) => x.state === 'acknowledged');
  if (S.current.past) return yes.length ? [h('div', { class: 'proof' }, h('strong', { text: `When you ${S.current.out?.act === 'leave' ? 'left' : 'were taken out'}, ${inLine(S.current.out.at)}:` }), ...yes.map((x) => h('span', { text: `${named(x.who)}: Read and understood, ${inLine(x.at)}.` })))] : [];
  return all.length ? [h('button', { type: 'button', class: 'link group-status', text: outcome(all, S.people).words, onclick: () => openActions(m) })] : [];
}
function statusEl(m, mine) {
  if (S.current.past) return null;
  const all = S.acks.get(m.id) || []; const yes = all.filter((x) => x.state === 'acknowledged').length;
  if (!mine) {
    const my = mineAck(m); if (!my) return null;
    const on = my.state === 'acknowledged';
    const thumb = h('button', { type: 'button', class: `thumb${on ? ' on' : ''}`, title: on ? 'You have read and understood this' : 'I’ve read and understood', 'aria-label': on ? 'You have read and understood this. Who and when' : 'I’ve read and understood this message', onclick: (e) => { e.stopPropagation(); if (on) openActions(m); else acknowledge(m); } }, icon('thumb'));
    // Only a message that asks has a thumb for the person, and it says so in words until it is given.
    return on ? thumb : h('span', { class: 'ack-ask' }, h('span', { class: 'ack-words', text: 'Please confirm you’ve read this' }), thumb);
  }
  if (!all.length || isGroup(S.current)) return h('span', { class: 'status', role: 'img', 'aria-label': 'Sent' }, icon('sent'));
  const label = `Sent. Read and understood by ${yes} of ${all.length}.`;
  return h('button', { type: 'button', class: 'status', title: label, 'aria-label': `${label} Who and when`, onclick: (e) => { e.stopPropagation(); openActions(m); } }, yes ? h('b', {}, icon('thumb'), all.length > 1 ? `${yes} of ${all.length}` : null) : icon('sent'));
}
async function acknowledge(m) {
  const conv = S.current.id;
  try {
    const got = await S.src.send(conv, { type: 'ACK', in_reply_to: m.id });
    if (!isStored(got, { tail: await ackTail(S.me.principal, m.id), principal: S.me.principal, conv, replyTo: m.id, type: 'ACK' })) throw new Error('the answer does not say so');
  } catch (e) { toast(e.refused ? `Not saved: ${e.message}` : 'Not sure it was saved. Look again in a moment.'); return; }
  try {
    const d = await S.src.messages(conv); S.conversations = await S.src.conversations();
    if (S.current?.id === conv) { takeIn(d); renderMessages('refresh'); }
    renderHome();
  } catch { /* saved; the next look shows it */ }
}

function flash(id) {
  const el = document.getElementById(`m-${id}`);
  if (!el) return;
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1400);
}

// A long press (touch or pen) opens the message's menu; a swipe to the right replies. A message in "Select text" is left to the browser.
function bubbleGestures(li, bubble, m) {
  const free = () => bubble.classList.contains('selectable');
  PRESS.attach(bubble, () => openPress(m), free);
  let start = null;
  bubble.addEventListener('pointerdown', (e) => { start = e.pointerType === 'mouse' || free() ? null : { x: e.clientX, y: e.clientY }; });
  bubble.addEventListener('pointermove', (e) => {
    if (!start || PRESS.quiet()) return;
    const dx = e.clientX - start.x; const dy = Math.abs(e.clientY - start.y);
    li.style.transform = dy < 30 && dx > SLOP_PX ? `translateX(${Math.min(dx, 80)}px)` : ''; // nothing moves before the press could be a swipe
    if (dx > 64 && dy < 30) { start = null; li.style.transform = ''; startReply(m); }
  });
  const end = () => { start = null; li.style.transform = ''; };
  bubble.addEventListener('pointerup', end);
  bubble.addEventListener('pointercancel', end);
}

// Reactions. Information only: never a confirmation or an answer; the asked thumb is the confirmation.
const QUICK = ['👍', '❤️', '👎', '😂', '🎉'];
// A message's own menu, over the page dimmed: the message stays where it is and as it is, the reactions above it, the menu below.
// Opened by a long press or by the Options button. Its controls do nothing until the pressing finger is up (lib/press.js).
const PRESS = createPress({ root: document, now: () => performance.now(), setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: (t) => clearTimeout(t) });
const emojiName = (e) => EMOJI.find((x) => x.e === e)?.name || e;
const px = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, `${Math.round(v)}px`]));
function openPress(m, from = null) {
  const li = document.getElementById(`m-${m.id}`); const bubble = li?.querySelector('.bubble');
  if (!bubble || $('press').open) return;
  endSelect();
  const rect = bubble.getBoundingClientRect(); const mine = li.classList.contains('mine'); const can = !(S.current.past || m.envelope?.type === 'ACK');
  const words = bubble.querySelector('.content')?.innerText.trim() || m.body || '';
  const shown = bubble.cloneNode(true); shown.classList.remove('selectable'); for (const x of shown.querySelectorAll('[id]')) x.removeAttribute('id');
  const lift = $('press-lift'); const bar = $('press-react'); const menu = $('press-menu');
  lift.className = `press-lift ${mine ? 'mine' : 'theirs'}`; lift.replaceChildren(shown);
  S.press = { m, from };
  const pick = (fn, keep) => () => { if (PRESS.quiet()) return; closePress(keep); fn(); };
  bar.hidden = !can;
  bar.replaceChildren(...(can ? [...QUICK.map((e) => h('button', { type: 'button', class: 'react-one', 'aria-pressed': String(mineIn(m, e)), 'aria-label': `React with ${emojiName(e)}`, title: emojiName(e), text: e, onclick: pick(() => reactTo(m, e, !mineIn(m, e)), false) })),
    h('button', { type: 'button', class: 'react-one react-more', 'aria-label': 'More emoji', title: 'More emoji', onclick: pick(() => openPicker(m, backTo({ m, from })), true) }, h('span', { 'aria-hidden': 'true', text: '+' }))] : []));
  const item = (act, name, label, fn, keep) => h('li', { role: 'none' }, h('button', { type: 'button', role: 'menuitem', class: 'menu-btn', 'data-act': act, onclick: pick(fn, keep) }, icon(name), h('span', { text: label })));
  menu.replaceChildren(...[can ? item('reply', 'reply', 'Reply', () => startReply(m), true) : null, item('copy', 'copy', 'Copy', () => copy(words, 'Not copied. Use Select text.'), false),
    item('select', 'select', 'Select text', () => beginSelect(m), true), item('details', 'info', 'Details', () => openActions(m), true)].filter(Boolean));
  for (const l of [bar, menu]) [...l.querySelectorAll('button')].forEach((b, i) => { b.tabIndex = i ? -1 : 0; });
  for (const el of [lift, bar, menu]) Object.assign(el.style, { top: '0px', left: '0px' });
  $('press').showModal();
  const size = (el) => (el.hidden ? { w: 0, h: 0 } : { w: el.offsetWidth, h: el.offsetHeight });
  const p = place({ rect, vw: innerWidth, vh: innerHeight, bar: size(bar), menu: size(menu), mine });
  Object.assign(lift.style, px(p.lift)); Object.assign(bar.style, px(p.bar)); Object.assign(menu.style, px(p.menu));
  menu.querySelector('button').focus({ preventScroll: true });
}
/** Where focus goes back to: the Options button it came from, or the message itself. */
function backTo({ m, from }) { const li = document.getElementById(`m-${m.id}`); return (from?.isConnected ? from : from ? li?.querySelector('.tools button') : li) || null; }
/** keep: the chosen action puts focus where it belongs (the box, a sheet, the words); otherwise it goes back to the message. */
function closePress(keep) {
  const p = S.press; if (!p) return;
  S.press = null; if ($('press').open) $('press').close(); $('press-lift').replaceChildren(); later();
  if (!keep) backTo(p)?.focus({ preventScroll: true });
}
/** "Select text": that message's words, and only its, can be selected as the phone selects; it ends with a tap elsewhere or Escape. */
function beginSelect(m) {
  const b = document.getElementById(`m-${m.id}`)?.querySelector('.bubble'); if (!b) return;
  S.selecting = m.id; b.classList.add('selectable');
  try { getSelection().selectAllChildren(b.querySelector('.content') || b); } catch { /* selected by hand */ }
}
function endSelect() { const id = S.selecting; if (!id) return; S.selecting = null; document.getElementById(`m-${id}`)?.querySelector('.bubble')?.classList.remove('selectable'); later(); }
/** A look that came while the menu or a selection was open, taken again now that neither is (after the action chosen, which may start one). */
function later() { if (!S.later) return; setTimeout(() => { if (S.later && !busy()) { S.later = false; refresh(); } }, 0); }
/** The full picker: our own list, grouped as a phone groups it, with search over our names and shortcodes. */
function openPicker(m, from) {
  const grid = (l) => h('div', { class: 'emoji-grid' }, ...l.map((x) => h('button', { type: 'button', class: 'emoji-one', 'aria-label': x.name, title: `${x.name} ${x.codes[0]}`, text: x.e, onclick: () => { $('profile').close(); reactTo(m, x.e, !mineIn(m, x.e)); from?.focus(); } })));
  const all = h('div', { class: 'emoji-groups' }, ...GROUPS.flatMap((g) => [h('h3', { class: 'emoji-group', text: g }), grid(EMOJI.filter((x) => x.group === g))]));
  const found = h('div', { class: 'emoji-found', role: 'status' }); const q = h('input', { type: 'search', id: 'emoji-search', placeholder: 'Search emoji or :code:', 'aria-label': 'Search emoji', autocomplete: 'off' });
  q.addEventListener('input', () => { const t = q.value.trim(); all.hidden = !!t; const l = findEmoji(t); found.replaceChildren(...(t ? [l.length ? grid(l) : h('p', { class: 'sheet-note', text: 'No emoji by that name.' })] : [])); });
  sheet('React', q, found, all); q.focus();
}
// :shortcode: in the box: a short list of matches above it; Enter or Tab puts the emoji in, Escape closes it. A whole :code: is put in by itself.
const SUGGEST = { open: false, at: 0, l: [], from: 0 };
function suggestEmoji() {
  const ta = $('text'); const box = $('emoji-suggest'); const upto = ta.value.slice(0, ta.selectionStart); const whole = /:([a-z0-9_+\-]{2,30}):$/i.exec(upto);
  if (whole && emojiOf(whole[1])) { const e = emojiOf(whole[1]); const i = upto.length - whole[0].length; ta.setRangeText(e, i, upto.length, 'end'); return closeSuggest(); }
  const part = /(^|\s):([a-z0-9_+\-]{2,30})$/i.exec(upto); const l = part ? findEmoji(part[2], 6) : [];
  if (!l.length) return closeSuggest();
  Object.assign(SUGGEST, { open: true, at: 0, l, from: upto.length - part[2].length - 1 });
  box.replaceChildren(...l.map((x, i) => h('li', { id: `emoji-s-${i}`, role: 'option', 'aria-selected': String(i === 0), onpointerdown: (ev) => { ev.preventDefault(); SUGGEST.at = i; putSuggest(); } }, h('span', { class: 'emoji', 'aria-hidden': 'true', text: x.e }), h('span', { text: ` ${x.codes.find((c) => c.startsWith(`:${part[2].toLowerCase()}`)) || x.codes[0]} ` }), h('small', { text: x.name }))));
  box.hidden = false; ta.setAttribute('aria-activedescendant', 'emoji-s-0');
}
function closeSuggest() { SUGGEST.open = false; $('emoji-suggest').hidden = true; $('text').removeAttribute('aria-activedescendant'); }
function putSuggest() { const ta = $('text'); const x = SUGGEST.l[SUGGEST.at]; if (!x) return; ta.setRangeText(`${x.e} `, SUGGEST.from, ta.selectionStart, 'end'); closeSuggest(); ta.dispatchEvent(new Event('input')); ta.focus(); }
function moveSuggest(d) { SUGGEST.at = (SUGGEST.at + d + SUGGEST.l.length) % SUGGEST.l.length; [...$('emoji-suggest').children].forEach((li, i) => li.setAttribute('aria-selected', String(i === SUGGEST.at))); $('text').setAttribute('aria-activedescendant', `emoji-s-${SUGGEST.at}`); }
const mineIn = (m, e) => !!m.reactions?.find((r) => r.emoji === e)?.who.includes(S.me.principal);
async function reactTo(m, emoji, add) {
  const conv = S.current.id;
  try { await S.src.react(conv, m.id, emoji, add); } catch (e) { toast(e.refused ? `Not saved: ${e.message}` : 'Not sure it was saved. Look again in a moment.'); return; }
  try { const d = await S.src.messages(conv); if (S.current?.id === conv) { takeIn(d); renderMessages('refresh'); } } catch { /* saved; the next look shows it */ }
}
function reactionsEl(m) {
  const names = (r) => list(r.who.map((w) => (w === S.me.principal ? 'you' : named(w))));
  return h('div', { class: 'reactions' }, ...m.reactions.map((r) => { const mine = r.who.includes(S.me.principal); const label = `${r.emoji} ${r.who.length}, from ${names(r)}${mine && !S.current.past ? '. Tap to take yours back' : ''}`;
    return h('button', { type: 'button', class: `reaction${mine ? ' mine' : ''}`, 'aria-label': label, title: label, onclick: () => (mine && !S.current.past ? reactTo(m, r.emoji, false) : sheet(`${r.emoji} from`, h('ul', { class: 'reactors' }, ...r.who.map((w) => h('li', { text: w === S.me.principal ? 'You' : named(w) }))))) }, h('span', { class: 'emoji', 'aria-hidden': 'true', text: r.emoji }), h('span', { 'aria-hidden': 'true', text: String(r.who.length) })); }));
}

function openActions(m) {
  S.actionFor = m;
  const now = Date.now(); const all = S.acks.get(m.id) || []; const my = mineAck(m);
  $('actions-title').textContent = `Message from ${m.author === S.me.principal ? 'you' : named(m.author)}`;
  const line = (x) => (x.meanwhile ? 'Read and understood while you were away' : x.state === 'acknowledged' ? `${x.nothing ? 'Acknowledged, nothing to answer' : 'Read and understood'}, ${inLine(x.at, now)}`
    : `${x.replied ? `Replied, ${inLine(x.repliedAt, now)}. Not acknowledged, waiting` : 'Not yet. Waiting'} since ${inLine(x.since, now)}`);
  const item = (x, words) => h('li', { class: x.state === 'acknowledged' ? 'yes' : null }, x.state === 'acknowledged' ? icon('thumb') : words ? h('i', { 'aria-hidden': 'true' }) : icon('clock'), h('span', { text: x.who === S.me.principal ? 'You' : named(x.who) }), h('small', { text: words || line(x) }));
  const group = isGroup(S.current); const missed = (x) => (group && !x.replied && x.state !== 'acknowledged' ? waiting(x, S.people) : '');
  const o = outcome(all, S.people); const parts = group ? [['Read and understood', o.yes], ['Has not answered', o.no], ['Not counted', o.out]] : [['', all]];
  $('actions-body').replaceChildren(h('p', { class: 'sheet-note', text: fullDateTime(m.created_at) }), ...(S.current.past ? [] : parts.filter(([, l]) => l.length).flatMap(([t, l]) => [...(t ? [h('h3', { class: 'acks-title', text: t })] : []), h('ul', { class: 'acks' }, l.map((x) => item(x, missed(x))))])));
  $('act-reply').hidden = !!S.current.past;
  const b = $('act-ack'); b.hidden = !my || my.state === 'acknowledged'; b.textContent = 'I’ve read and understood';
  b.onclick = () => { $('actions').close(); acknowledge(m); };
  $('actions').showModal();
}

/** Replying to an agent asks it: the button says so, and it can be taken off before sending. */
function startReply(m) { if (S.current.past) return; S.replyTo = m; if (isGroup(S.current) && !isPerson(m.author) && S.current.participants.includes(m.author)) { const t = S.to.get(S.current.id) || []; if (!t.includes(m.author)) S.to.set(S.current.id, [...t, m.author]); } renderTo(); renderReplyBar(); VOICE.focus(); }
/** Only a group's box and Send have the sentence as their description; nothing of it stays for another kind of conversation. */
function describe(on) { for (const id of ['text', 'send']) if (on) $(id).setAttribute('aria-describedby', 'to-hint'); else $(id).removeAttribute('aria-describedby'); if (!on) { $('to-hint').textContent = ''; $('to-ask').textContent = ''; $('who-face').replaceChildren(); S.shown = null; } }
/** The button above the box and the sentence under it: whom a message is for. */
function renderTo() {
  const c = S.current; const b = $('to-ask'); if ($('profile').open && $('ask-hint') && (c.past || S.askFor !== c.id)) $('profile').close(); describe(isGroup(c) && !c.past && S.boxOf === c.id); const off = !isGroup(c) || !!c.past || S.boxOf !== c.id; $('who-line').hidden = off; if (off) return;
  const to = S.to.get(c.id) || []; // never changed here: only by the person, or by a reply they make
  // One line: the face of whom it asks first, what is asked and who reads it, and a link to change it.
  $('who-face').replaceChildren(...(to.length ? [avatar(to[0], 28)] : []));
  const parts = hintParts(c, S.me.principal, to, (id) => named(id)); const words = hint(c, S.me.principal, to, (id) => named(id));
  $('to-hint').replaceChildren(h('strong', { text: parts.lead }), parts.rest ? ` ${parts.rest}` : '');
  b.textContent = to.length ? 'Change' : 'Ask someone'; b.setAttribute('aria-label', to.length ? 'Change whom you ask' : 'Ask someone'); S.shown = { id: c.id, room: c.room, to: [...to] };
  if ($('profile').open && $('ask-hint')) { if (S.askRoom !== c.room) openAsk(S.askRoom); else { $('ask-hint').textContent = words; $('ask-none').hidden = !to.length; $('ask-clear').hidden = !to.length; } } autoGrow();
}
/** Whom to ask: everybody in it, each with a tick that counts at once. The heading, the sentence and the buttons stay; the list scrolls. */
function openAsk(since) {
  S.question = true; const c = S.current; const keep = document.activeElement?.value; const down = document.querySelector('.ask-list')?.scrollTop || 0; const again = typeof since === 'number'; S.askRoom = c.room; S.askFor = c.id; const gone = goneFrom(c, S.me.principal, S.to.get(c.id) || []); const others = agentsOf(c); const done = () => $('profile').close();
  const pick = (id, on) => { if (S.current?.id !== c.id) return; const to = (S.to.get(c.id) || []).filter((x) => x !== id); S.to.set(c.id, on ? [...to, id] : to); renderTo(); };
  const row = (id) => h('li', {}, h('label', { class: 'agent-opt ask-row' }, avatar(id, 40), h('span', {}, h('span', { text: nameOf(id) }), ' ', tagEl(id)), h('input', { type: 'checkbox', value: id, checked: (S.to.get(c.id) || []).includes(id), onchange: (e) => pick(id, e.target.checked) })));
  const part = (title, l) => (l.length ? [h('h3', { class: 'acks-title', text: `${title}, ${l.length}` }), h('ul', { class: 'menu' }, l.map(row))] : []);
  sheet('Who do you ask?', again ? h('p', { class: 'sheet-note', role: 'status', text: cameOrWent(S.events, since, S.me.principal, named) }) : null, h('div', { class: 'ask-list' }, ...part('No longer here', gone), ...part('Agents', others.filter((x) => !isPerson(x))), ...part('People', others.filter(isPerson))), h('div', { id: 'ask-said', tabindex: '0' }, h('p', { id: 'ask-hint' }), h('p', { id: 'ask-clear', text: `Clear selection: ${clearWords(c, S.me.principal, named)}.` })),
    h('div', { class: 'ask-end' }, h('button', { id: 'ask-none', type: 'button', class: 'secondary wide', text: 'Clear selection', 'aria-describedby': 'ask-clear', onclick: () => { if (S.current?.id === c.id) { S.to.set(c.id, []); renderTo(); } done(); } }), big('Done', done)));
  $('profile-name').tabIndex = -1; const at = again && keep ? $('profile').querySelector(`input[value="${CSS.escape(keep)}"]`) : null; (at || $('profile-name')).focus({ preventScroll: again }); if (again) document.querySelector('.ask-list').scrollTop = down; renderTo();
}
function renderReplyBar() {
  const m = S.replyTo;
  $('reply-bar').hidden = !m;
  if (!m) return;
  $('reply-name').textContent = `Replying to ${m.author === S.me.principal ? 'yourself' : named(m.author)}`;
  $('reply-preview').textContent = previewText(m.body, 120);
}

async function send(e) {
  e.preventDefault();
  const ta = $('text');
  const text = ta.value.trim();
  if ((!text && !FILES.count) || !ready()) return;
  ta.value = ''; VOICE.fresh();
  await sendText(text);
}
// What is sent is what was last shown: whom it asks, and the room the sentence was made for.
const sendable = () => !!S.current && !S.current.past && (!isGroup(S.current) || maySend(S.shown, S.current, S.me.principal));
const ready = () => { if (sendable()) return true; if (S.current && !S.current.past) renderConvHead(); return false; };
async function sendText(text, dictated) {
  const { shown } = S;
  const files = FILES.take();
  const f = { conv: S.current.id, text, msg: { ...(files.length ? { files } : {}), text, in_reply_to: S.replyTo?.id || undefined, send_key: crypto.randomUUID(), ...(dictated ? { dictated } : {}), ...(isGroup(S.current) ? { room: shown.room, to: shown.to } : {}) } };
  // Whom it asks stays, as an email keeps its To: only the person changes it (a reply to an agent adds that agent).
  autoGrow(); S.replyTo = null; renderReplyBar(); renderTo();
  await deliver(f);
}
// A message without its tick is not known to be stored. Trying again uses the same key, so the service can't store it twice.
// Only the service's own answer about this very message makes it sent. Unsent text is kept in this tab only, so that a reload does not lose it.
const FAILED = 'business-os-chat:unsent';
function keepFailed() { if (DEMO) return; try { sessionStorage.setItem(`${FAILED}:${S.me.principal}`, JSON.stringify(S.failed.map((f) => { const { files, ...msg } = f.msg; return { conv: f.conv, text: f.text, msg, refused: !!f.refused, tail: f.tail || null, lost: f.lost || files?.length || 0 }; }))); } catch { /* in memory only */ } }
function loadFailed() { if (DEMO) return; try { const a = JSON.parse(sessionStorage.getItem(`${FAILED}:${S.me.principal}`) || '[]'); S.failed = a.filter((f) => f && typeof f.conv === 'string' && typeof f.text === 'string' && f.msg && typeof f.msg.send_key === 'string').map((f) => ({ conv: f.conv, text: f.text, msg: f.msg, refused: f.refused === true, tried: f.refused !== true, lost: Number.isInteger(f.lost) && f.lost > 0 && f.lost <= 4 ? f.lost : 0, tail: typeof f.tail === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(f.tail) ? f.tail : null })); } catch { S.failed = []; } }
/** The one receipt: this very message, its words, what it answers and its spoken mark. Sending, refreshing and reloading all ask it. */
const receipt = (m, f) => (isStored(m, { tail: f.tail, principal: S.me.principal, conv: f.conv, body: f.text, replyTo: f.msg.in_reply_to ?? null, dictated: f.msg.dictated, type: 'STATUS' }));
async function deliver(f) {
  $('send').disabled = true; f.busy = true; f.tail ||= await sendTail(S.me.principal, f.msg.send_key).catch(() => null); if (!S.failed.includes(f)) S.failed.push(f); keepFailed();
  try {
    const m = await S.src.send(f.conv, f.msg);
    if (!receipt(m, f)) throw new Error('The answer does not say that it is stored');
    S.failed = S.failed.filter((x) => x !== f); keepFailed();
    const [d, list] = await Promise.all([S.src.messages(f.conv), S.src.conversations()]).catch(() => [null, null]);
    if (list) S.conversations = list;
    if (d && S.current?.id === f.conv) { takeIn(d); renderConvHead(); }
    if (DEMO) toast('Demo mode: saved in this tab only, nothing was sent.');
  } catch (err) { Object.assign(f, afterError(f, err)); f.why = err.message; /* asked after its key was looked for, and a room never goes back: it is not stored and can't be any more */ f.room = roomIsAnother(err) && err.refused === true; if (f.room) Object.assign(f, { tried: false, refused: true }); if (f.room) { const d = await S.src.messages(f.conv).catch(() => null); if (d && S.current?.id === f.conv) { takeIn(d); renderConvHead(); } } keepFailed(); }
  f.busy = false;
  if (S.current?.id === f.conv) { renderMessages('refresh'); $('msgs-wrap').scrollTop = $('msgs-wrap').scrollHeight; }
  renderHome();
  autoGrow();
}
const editId = (f) => `edit-${f.msg.send_key}`;
function failedEl(f) {
  const button = (label, onclick) => h('button', { type: 'button', class: 'link', onclick: () => { if (!f.busy) onclick(); }, text: label });
  const redraw = () => renderMessages('refresh');
  const drop = () => { S.failed = S.failed.filter((x) => x !== f); keepFailed(); redraw(); };
  // Edited in its own place: it keeps what it answers, and never meets what is open in the box.
  const edit = () => { f.ask = null; f.draft = f.text; delete f.emptied; redraw(); document.getElementById(editId(f))?.focus(); };
  // As it is shown here, and sent so: also one that was refused for certain, when the room changed since.
  const now = isGroup(S.current) && S.current.id === f.conv && (f.room || (f.refused === true && f.msg.room !== S.current.room)) ? forRoomNow(f.msg, S.current, S.me.principal) : null; const was = f.msg.room;
  const says = (n) => [`${changedWords(S.events, was, S.me.principal, named)} `, n.gone.length ? `${n.gone.map((id) => named(id)).join(', ')}: no longer here. ` : '', ...(n.sendable || !n.gone.length ? [h('span', { class: 'readers', text: `${hint(S.current, S.me.principal, n.msg.to, (id) => named(id))} ` })] : [])];
  const resend = () => {
    const text = (f.draft || '').trim(); if (!text) return;
    delete f.draft; if (f.emptied && f.msg.dictated) { const { dictated, ...msg } = f.msg; Object.assign(f, { msg: { ...msg, send_key: crypto.randomUUID() }, tail: null, tried: false, refused: false }); }
    if (text !== f.text) Object.assign(f, { text, msg: { ...f.msg, text, send_key: crypto.randomUUID() }, tail: null, tried: false, refused: false });
    if (now) { if (!now.sendable) { f.draft = text; redraw(); return; } f.msg = { ...now.msg, text, send_key: f.msg.send_key, dictated: f.msg.dictated }; f.room = false; }
    deliver(f);
  };
  // One that may have been sent says so before it goes.
  const ask = (what) => () => { if (f.refused === true) return what === 'Edit' ? edit() : drop(); f.ask = what; redraw(); };
  const target = S.messages.find((m) => m.id === f.msg.in_reply_to);
  const author = target && { ...target, attribution: attribute(target.author, target.envelope, S.directory) };
  const unsent = unsentWords(f);
  const quote = author ? h('div', { class: 'quote whole' }, h('strong', { text: quoted(author) }), h('span', { text: previewText(target.body, 120) })) : null;
  if (f.draft !== undefined) {
    const ta = h('textarea', { id: editId(f), rows: '3', maxlength: '8000', 'aria-label': 'Edit the message that was not sent' }); ta.value = f.draft; ta.addEventListener('input', () => { f.draft = ta.value; if (!ta.value.trim()) f.emptied = true; });
    return h('li', { class: 'msg mine failed editing' }, h('div', { class: 'line' }, h('div', { class: 'bubble' }, quote, ta)), h('span', { class: 'late' }, ...(now ? says(now) : isGroup(S.current) ? [h('span', { class: 'readers', text: `${hint(S.current, S.me.principal, f.msg.to || [], (id) => named(id))} ` })] : []), !now || now.sendable ? button(now ? sendWords(S.current, S.me.principal, named, now.msg.to) : 'Send', resend) : null, ' ', button('Cancel', () => { delete f.draft; redraw(); })));
  }
  if (now && !f.ask) {
    const r = now;
    return h('li', { class: 'msg mine failed' }, h('div', { class: 'line' }, h('div', { class: 'bubble' }, quote, h('p', { text: f.text }))), h('span', { class: 'late', role: 'status' }, ...says(r),
      ...(r.sendable && !S.current.past ? [button(sendWords(S.current, S.me.principal, named, r.msg.to), () => { f.msg = r.msg; f.room = false; f.tail = null; deliver(f); }), ' '] : []), button('Edit', ask('Edit')), ' ', button('Discard', ask('Discard'))));
  }
  return h('li', { class: 'msg mine failed' }, h('div', { class: 'line' }, h('div', { class: 'bubble' }, quote, h('p', { text: f.text }))),
    h('span', { class: 'late', role: 'status', title: f.why }, ...(f.ask ? [f.ask === 'Edit' ? 'It may have been sent. An edited one is a new message. ' : 'It may have been sent. ', button(f.ask, f.ask === 'Edit' ? edit : drop), ' ', button('Keep', () => { f.ask = null; redraw(); })]
      : f.lost ? [`${unsent} ${f.lost === 1 ? 'Its photo or file is not kept on this device: attach it again.' : `Its ${f.lost} photos or files are not kept on this device: attach them again.`} `, button('Edit', ask('Edit')), ' ', button('Discard', ask('Discard'))]
      : [`${unsent} `, button('Try again', () => deliver(f)), ' ', button('Edit', ask('Edit')), ' ', button('Discard', ask('Discard'))])));
}
function autoGrow() { const ta = $('text'); ta.style.height = 'auto'; ta.style.height = `${Math.min(ta.scrollHeight, 160)}px`; $('send').disabled = (!ta.value.trim() && !FILES.count) || (isGroup(S.current) && !maySend(S.shown, S.current, S.me.principal)); VOICE.draw(); }

// ---------- new chat ----------
function openNewChat(preselect) {
  $('agent-filter').value = '';
  S.group = false; $('new-title').textContent = 'New chat'; $('new-group').hidden = !S.groups; $('start-chat').hidden = true;
  renderAgentOptions(preselect ? [preselect] : []);
  $('new-chat').showModal();
}
function renderAgentOptions(checked = [...document.querySelectorAll('#agent-list input:checked')].map((i) => i.value)) {
  const q = $('agent-filter').value.trim().toLowerCase();
  const ul = $('agent-list'); ul.replaceChildren();
  let head = null;
  for (const p of [...S.directory.principals].sort((a, b) => (S.group ? isPerson(b.id) - isPerson(a.id) : 0))) {
    if (!(p.id.startsWith('agent:') || (S.group && isPerson(p.id) && p.id !== S.me.principal)) || !isActive(p)) continue;
    if (q && !`${named(p.id)} ${p.role}`.toLowerCase().includes(q)) continue;
    const kind = isPerson(p.id) ? 'People' : 'Agents'; if (S.group && head !== kind) { head = kind; ul.append(h('li', {}, h('h3', { class: 'acks-title', text: kind }))); }
    const id = `opt-${p.id.replace(/[^a-z0-9]/g, '-')}`;
    const who = [avatar(p.id, 40), ' ', h('span', {}, h('span', { text: nameOf(p.id) }), ' ', tagEl(p.id), p.status !== 'ACTIVE' ? ' ' : null, p.status !== 'ACTIVE' ? h('span', { class: 'limited', text: 'Limited: does not work fully now' }) : null)];
    ul.append(h('li', {}, S.group ? h('label', { class: 'agent-opt', for: id }, h('input', { type: 'checkbox', id, value: p.id, checked: checked.includes(p.id), onchange: updateStart }), who)
      : h('button', { type: 'button', class: 'agent-opt', onclick: () => { $('new-chat').close(); startChat([p.id]); } }, who)));
  }
  updateStart();
}
function updateStart() { const l = [...document.querySelectorAll('#agent-list input:checked')].map((i) => i.value); $('start-chat').disabled = l.length < 2 || l.every(isPerson); $('group-note').hidden = !S.group || l.every(isPerson); }
async function startChat(agents = [...document.querySelectorAll('#agent-list input:checked')].map((i) => i.value)) {
  if (!agents.length) return;
  const group = S.group; const who = JSON.stringify([group, agents]); if (!S.acking.has(who)) S.acking.set(who, crypto.randomUUID());
  try {
    const c = await S.src.create(agents.filter((x) => !isPerson(x)), S.acking.get(who), agents.filter(isPerson), group); S.acking.delete(who);
    S.conversations = await S.src.conversations().catch(() => S.conversations);
    location.hash = `#/c/${encodeURIComponent(c.id)}`;
  } catch (e) { toast(e.refused ? `Could not start the chat: ${e.message}` : 'Not sure the chat was started. Look at the list, or try again.'); }
}

// ---------- routing ----------
let FILES = { waiting: [], count: 0, take: () => [], show() {} };
let VOICE = { draw() {}, focus() { $('text').focus(); }, fresh() {}, drop() {}, hide() {}, on: false, holds: false };
/** Something spoken would be lost by leaving: the microphone closes, the address goes back, and it is asked. */
function stays() {
  const here = S.current && `#/c/${encodeURIComponent(S.current.id)}`;
  if (!VOICE.holds || !here || location.hash === here) return false;
  S.leaveTo = location.hash || '#/'; history.pushState(null, '', here); VOICE.hide(); if (!$('leave').open) $('leave').showModal();
  return true;
}
async function route() {
  closePress(true); endSelect();
  const hash = location.hash;
  const conv = hash.match(/^#\/c\/(.+)$/);
  const fresh = hash.match(/^#\/new\/(.+)$/);
  if (conv) return openConversation(decodeURIComponent(conv[1]));
  if (fresh) { history.replaceState(null, '', '#/'); const id = decodeURIComponent(fresh[1]); const c = oneToOne(id); if (c) { location.hash = `#/c/${encodeURIComponent(c.id)}`; return; } openNewChat(id); }
  if (stays()) return;
  S.current = null; S.loadingConv = null;
  $('app').dataset.view = 'home';
  $('conv-empty').hidden = false; $('gone').hidden = true;
  for (const el of ['conv-head', 'msgs-wrap', 'composer']) $(el).hidden = true;
  renderHome();
}

// A message's open menu or selection is never drawn over, whenever the look began: what it brought waits, and is fetched again when they end.
const busy = () => !!(S.press || S.selecting);
async function refresh() {
  if (document.visibilityState !== 'visible') return;
  try {
    const list = await S.src.conversations(); S.conversations = list;
    const id = S.current?.id;
    if (id && busy()) S.later = true; else if (id) { const d = await S.src.messages(id); if (busy()) S.later = true; else if (S.current?.id === id && d.conversation.id === id) { const was = `${S.current.room} ${S.current.past}`; takeIn(d); if (was !== `${S.current.room} ${S.current.past}`) { if (S.current.past) VOICE.drop(); $('composer').hidden = !!S.current.past; $('gone').hidden = !S.current.past; renderConvHead(); } renderMessages('refresh'); } } // another chat may be open by now
    renderHome();
  } catch { /* transient; next poll retries */ }
}

// ---------- start ----------
async function main() {
  try {
    S.src = DEMO ? await demoSource() : liveSource();
    const init = await S.src.init();
    S.me = init.me; S.directory = init.directory; S.groups = init.groups === true;
    S.V = S.src.viewer || viewerState(storage, `business-os-chat:v1:${S.me.principal}`);
    S.conversations = await S.src.conversations();
    loadFailed();
    FILES = filesFace({ $, h, changed: () => autoGrow() }); if (DEMO || !S.src.files) $('attach').hidden = true;
    VOICE = voiceFace({ $, h, name: typeof init.voice === 'string' && !DEMO ? init.voice : null, viewer: () => S.V, words: S.src.words, canSend: sendable, ready, send: (text, spoken) => { VOICE.fresh(); sendText(text, spoken ? 'service' : undefined); } });
    for (const f of S.failed) f.tail = await sendTail(S.me.principal, f.msg.send_key).catch(() => null);
  } catch (e) {
    $('off-text').textContent = DEMO ? 'The demo is not on this site.' : e.off ? 'Agent Chat is not switched on yet. It needs your sign-in to be set up.'
      : e.status === 401 || e.status === 403 ? `${e.message}. Ask the owner to add your work email.`
        : `Agent Chat could not load (${e.message}). Reload the page to try again.`;
    $('off').hidden = false; $('app').dataset.off = '';
    $('demo-link').hidden = !(await demoPresent((u, o) => fetch(u, o)));
    return;
  }
  if (DEMO) { $('mode-note').hidden = false; $('mode-note').textContent = 'Demo mode: synthetic agents, nothing leaves this tab.'; $('sign-out').hidden = true; }
  $('settings-open').hidden = !VOICE.on; $('settings-open').addEventListener('click', () => VOICE.settings());
  $('leave-stay').addEventListener('click', () => $('leave').close());
  $('leave-go').addEventListener('click', () => { const to = S.leaveTo; VOICE.drop(); $('leave').close(); location.hash = to; });
  $('me-name').textContent = `Signed in as ${S.me.name}`;
  $('search').addEventListener('input', (e) => { S.query = e.target.value; renderHome(); });
  $('new-btn').addEventListener('click', () => openNewChat());
  $('to-ask').addEventListener('click', openAsk);
  $('new-group').addEventListener('click', () => { S.group = true; $('new-title').textContent = 'New group: choose at least one agent and one more.'; $('new-group').hidden = true; $('start-chat').hidden = false; renderAgentOptions([]); $('agent-filter').focus(); });
  $('archived-back').addEventListener('click', () => { S.view = 'chats'; renderHome(); $('search').focus(); });
  $('conv-who').addEventListener('click', () => (isGroup(S.current) ? openRoom() : openProfile(agentsOf(S.current))));
  $('composer').addEventListener('submit', send);
  $('text').addEventListener('input', autoGrow);
  $('text').addEventListener('input', suggestEmoji); $('text').addEventListener('blur', () => setTimeout(closeSuggest, 0));
  $('text').addEventListener('keydown', (e) => { if (!SUGGEST.open) return; if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); moveSuggest(e.key === 'ArrowDown' ? 1 : -1); } else if ((e.key === 'Enter' || e.key === 'Tab') && !e.isComposing) { e.preventDefault(); e.stopImmediatePropagation(); putSuggest(); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeSuggest(); } });
  $('text').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(hover: hover)').matches) { e.preventDefault(); $('composer').requestSubmit(); } });
  $('reply-cancel').addEventListener('click', () => { S.replyTo = null; renderReplyBar(); VOICE.focus(); });
  $('agent-filter').addEventListener('input', () => renderAgentOptions());
  $('new-form').addEventListener('submit', (e) => { if (e.submitter?.value === 'start') startChat(); });
  $('act-reply').addEventListener('click', () => { $('actions').close(); if (S.actionFor) startReply(S.actionFor); });
  $('act-close').addEventListener('click', () => $('actions').close());
  for (const d of document.querySelectorAll('dialog')) d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
  $('press').addEventListener('close', () => { if (!$('press').open) closePress(false); }); // Escape, or a tap beside it; its event comes late, maybe after the next opening
  for (const [id, keys] of [['press-react', ['ArrowLeft', 'ArrowRight']], ['press-menu', ['ArrowUp', 'ArrowDown']]]) $(id).addEventListener('keydown', (e) => { const l = [...$(id).querySelectorAll('button')]; const i = nextIndex(e.key, l.indexOf(document.activeElement), l.length, keys); if (i < 0) return; e.preventDefault(); l.forEach((b, k) => { b.tabIndex = k === i ? 0 : -1; }); l[i].focus(); });
  document.addEventListener('pointerdown', (e) => { if (S.selecting && !e.target.closest?.('.bubble.selectable')) endSelect(); });
  document.addEventListener('pointerdown', (e) => { if (!e.target.closest('.row-wrap.revealed')) closeRevealed(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && S.selecting && !document.querySelector('dialog[open]')) { endSelect(); getSelection()?.removeAllRanges(); return; } if (e.key === 'Escape' && VOICE.holds && !document.querySelector('dialog[open]')) return VOICE.escape(); if (e.key === 'Escape' && S.current && !document.querySelector('dialog[open]') && !wide()) location.hash = '#/'; });
  addEventListener('hashchange', route);
  if (!DEMO) setInterval(refresh, POLL_MS);
  document.addEventListener('visibilitychange', refresh);
  route();
}
main();
