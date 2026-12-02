// Mission Control answers (Cloudflare Pages Function). Sits behind the site gate (_middleware.js).
// POST {id, answer, note, request_id?, occurrence_id?} records one human answer to a For you card; GET lists recorded answers for agents.
// POST {id, kind: 'note', note, request_id, occurrence_id?} records a note about it. It is stored under its own id, `<id>/note`, so that
// nothing that looks for the card's answer can take it for one. GET ?ready=1 says whether the store answers, and lists nothing.
// Storage: the ANSWERS KV binding. Without it every call returns 503 and the page falls back to copy and paste.
const ID = /^[A-Z]{2}-[A-Z]{3}-\d{3}$/;
const REQUEST = /^[0-9a-f]{32}$/;
const DAY = /^[1-9]\d{3}-\d\d-\d\d$/; const VISIBLE = /[\p{L}\p{N}\p{P}\p{S}]/u;
const realDay = (s) => DAY.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' } });

export function validate(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return 'body';
  if (typeof b.id !== 'string' || !ID.test(b.id)) return 'id';
  if (b.kind !== undefined && b.kind !== 'note') return 'kind';
  const note = b.kind === 'note';
  if (note ? b.answer !== undefined : typeof b.answer !== 'string' || !VISIBLE.test(b.answer) || b.answer.length > 100) return 'answer';
  if (b.note != null && (typeof b.note !== 'string' || b.note.length > 2000)) return 'note';
  if (note && !VISIBLE.test(b.note ?? '')) return 'note';
  if (note && b.request_id === undefined) return 'request_id';
  // Both ids are optional, so the old shape is accepted; present, they must be exactly right.
  if (b.request_id !== undefined && (typeof b.request_id !== 'string' || !REQUEST.test(b.request_id))) return 'request_id';
  // The time of the tap orders answers; arrival only breaks ties. Not ahead by more than 5 minutes, nor older than 14 days.
  if (b.tapped_at !== undefined && (typeof b.tapped_at !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(b.tapped_at) || !(Date.parse(b.tapped_at) <= Date.now() + 5 * 60e3) || !(Date.parse(b.tapped_at) >= Date.now() - 14 * 864e5))) return 'tapped_at';
  if (b.occurrence_id !== undefined && (typeof b.occurrence_id !== 'string' || !b.occurrence_id.startsWith(`${b.id}@`) || !realDay(b.occurrence_id.slice(b.id.length + 1)))) return 'occurrence_id';
  return null;
}

/**
 * KV reads lag, so a repeat is never looked for: its key is made from the request id and what was answered. The same answer
 * sent again overwrites itself, and one request id can never replace a different answer. Without a request id every tap is its
 * own answer: the time, and a random part, because two can arrive in one millisecond.
 */
async function keyOf(rec) {
  if (!rec.request_id) return `a:${rec.at}:${rec.id}:${[...crypto.getRandomValues(new Uint8Array(16))].map((x) => x.toString(16).padStart(2, '0')).join('')}`;
  const said = new TextEncoder().encode(JSON.stringify([rec.answer, rec.note, rec.occurrence_id ?? null]));
  const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', said))].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `a:r:${rec.id}:${rec.request_id}:${digest}`;
}

export async function onRequestPost({ request, env }) {
  if (!env.ANSWERS) return json(503, { configured: false });
  const origin = request.headers.get('Origin');
  if (origin && origin !== new URL(request.url).origin) return json(403, { error: 'origin' });
  let b; try { b = await request.json(); } catch { return json(400, { error: 'body' }); }
  const bad = validate(b); if (bad) return json(400, { error: bad });
  // A page from before tap times sends none: its answers could not be put in order, so it is told to reload and nothing is stored.
  if (b.kind !== 'note' && b.tapped_at === undefined) return json(409, { error: 'reload' });
  const at = new Date().toISOString();
  const rec = { ...(b.kind === 'note' ? { id: `${b.id}/note`, about: b.id, kind: 'note', answer: 'Note' } : { id: b.id, answer: b.answer.trim() }), note: (b.note || '').trim(), at, via: 'mission-control', identity: 'site-password holder (not individually verified)', ...(b.request_id ? { request_id: b.request_id } : {}), ...(b.occurrence_id ? { occurrence_id: b.occurrence_id } : {}), ...(b.tapped_at ? { tapped_at: b.tapped_at } : {}) };
  // A refused write is never a recorded answer; the page then says it is not confirmed.
  const key = await keyOf(rec);
  try { await env.ANSWERS.put(key, JSON.stringify(rec)); } catch { return json(503, { stored: false }); }
  return json(201, { ok: true, at });
}

export async function onRequestGet({ request, env }) {
  if (!env.ANSWERS) return json(503, { configured: false });
  if (request && new URL(request.url).searchParams.get('ready') === '1') { try { await env.ANSWERS.get('ready'); return json(200, { ready: true }); } catch { return json(503, { ready: false }); } }
  // Listed but not readable yet counts as unreadable, so a late answer is never taken for an absent one.
  const read_at = new Date().toISOString(); const out = []; const notes = []; let cursor; let unreadable = 0;
  const add = (v) => { let a = null; try { a = JSON.parse(v); } catch { /* counted below */ } if (a && typeof a === 'object' && !Array.isArray(a)) (a.kind === 'note' ? notes : out).push(a); else unreadable++; };
  do { const l = await env.ANSWERS.list({ prefix: 'a:', cursor }); for (const k of l.keys) { let v = null; try { v = await env.ANSWERS.get(k.name); } catch { /* counted */ } add(v); } cursor = l.list_complete ? null : l.cursor; } while (cursor);
  const oldest = (x, y) => (String(x.at) < String(y.at) ? -1 : String(x.at) > String(y.at) ? 1 : 0);
  const tap = (x) => String(x.tapped_at ?? x.at); const tapped = (x, y) => (tap(x) < tap(y) ? -1 : tap(x) > tap(y) ? 1 : oldest(x, y)); // in the order of the taps, as the collector and the deploy read them
  return json(200, { answers: out.sort(tapped), notes: notes.sort(oldest), unreadable, complete: unreadable === 0, read_at });
}
