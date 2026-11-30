// Speech to words. The deployment's own configuration chooses who makes them (CHAT_VOICE): nobody, unless it says so by exactly one of
// these names; never the database, so that nobody who writes it can send voices elsewhere. Nothing of a recording is kept: it is read,
// given to the adapter, and gone. What is kept is how long somebody spoke on a day.
import { commit } from './audit.js';
import { soundOf } from './sound.js';

export const LIMITS = { bytes: 1500000, noteMs: 122000, personMs: 3600000, deploymentMinutes: 107, text: 8000 };
const WAIT_MS = 50000;
const base64 = (u) => { let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); return btoa(s); };

/** name: { label, words: async (env, bytes) => { text, language, seconds } }. A company's own is one more entry, in a release of its own. */
export const ADAPTERS = Object.freeze({
  cloudflare: {
    label: 'Cloudflare',
    async words(env, sound) {
      const r = await env.AI.run('@cf/openai/whisper-large-v3-turbo', { audio: base64(sound), task: 'transcribe', vad_filter: true, condition_on_previous_text: false });
      if (!r || typeof r !== 'object') throw new Error('no answer');
      return { text: r.text, language: r.transcription_info?.language, seconds: r.transcription_info?.duration };
    },
  },
});
const adapterOf = (env) => (typeof env.CHAT_VOICE === 'string' && Object.hasOwn(ADAPTERS, env.CHAT_VOICE) && env.AI && typeof env.AI.run === 'function' ? ADAPTERS[env.CHAT_VOICE] : null);
/** The name people are told, or null: no voice here. */
export const voiceName = (env) => adapterOf(env)?.label ?? null;
/** What the whole deployment may use in a day: half of what is free, unless it says another number of minutes. A number that is none: nothing. */
export const capMs = (env) => { const m = env.CHAT_VOICE_MINUTES; return (m === undefined ? LIMITS.deploymentMinutes : typeof m === 'string' && /^[1-9]\d{0,3}$/.test(m) && Number(m) <= 1440 ? Number(m) : 0) * 60000; };

/** The whole body, or null as soon as it is too large: a header that says otherwise changes nothing. */
async function read(request) {
  const parts = []; let n = 0; const r = request.body?.getReader(); if (!r) return new Uint8Array();
  for (;;) { const { done, value } = await r.read(); if (done) break; n += value.length; if (n > LIMITS.bytes) { r.cancel().catch(() => {}); return null; } parts.push(value); }
  const u = new Uint8Array(n); let i = 0; for (const p of parts) { u.set(p, i); i += p.length; } return u;
}
/** A machine's words as a message may hold them: no controls, nothing that turns the direction, no lines of nothing, never more than a message. */
export function cleanWords(t) {
  if (typeof t !== 'string') return '';
  const s = t.slice(0, 100000).replace(/\r\n?/g, '\n').replace(/[\p{Cc}\p{Cf}]/gu, (c) => (c === '\n' ? c : '')).replace(/\n{3,}/g, '\n\n').trim();
  return s.length > LIMITS.text ? s.slice(0, LIMITS.text).replace(/[\ud800-\udbff]$/, '').trim() : s;
}

// Fewer words than this for so long a recording: a part was left out, or most of it was no speech. It can't see one lost sentence (measured: 1.07 words
// a second with one lost, 1.56 with none).
const FEW = { ms: 9500, perSecond: 0.5 };
const refuse = (status, error) => ({ status, body: { error } });
/**
 * POST voice/words: { status, body }. The length is counted from the recording's own packets and taken from the day, the person's and the
 * deployment's, in one statement before anybody is asked to make the words. It never comes back: a try that fails may have cost all the same.
 */
export async function words(request, env, { db, me, now, waitMs = WAIT_MS }) {
  const adapter = adapterOf(env); if (!adapter || me.kind !== 'human') return refuse(404, 'Not found');
  const bytes = await read(request); if (!bytes) return refuse(413, 'The recording is too large');
  const sound = soundOf(bytes); if (sound?.timing) return refuse(415, 'This recording\'s timing can\'t be measured');
  if (!sound || sound.type !== String(request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()) return refuse(415, 'Not a recording this service knows');
  if (sound.ms > LIMITS.noteMs) return refuse(413, 'The recording is longer than two minutes');
  // The most it can be, reserved before anybody is asked and never given back: its packets, or its bytes at Opus's lowest rate (6 kbit/s,
  // which silence can undercut, so the packets count too), never more than the longest. Nothing is charged after the call.
  const ms = Math.min(LIMITS.noteMs, Math.max(1000, Math.ceil(sound.ms), Math.ceil(bytes.length * 8 / 6))); const key = [me.principal, new Date(now).toISOString().slice(0, 10), 'words'];
  const [took] = await commit(db, [db.prepare(`INSERT INTO voice_use (principal, day, kind, ms) SELECT ?1, ?2, ?3, ?4 + COALESCE((SELECT ms FROM voice_use WHERE principal = ?1 AND day = ?2 AND kind = ?3), 0)
    WHERE (SELECT COALESCE(sum(ms), 0) FROM voice_use WHERE principal = ?1 AND day = ?2) + ?4 <= ?5 AND (SELECT COALESCE(sum(ms), 0) FROM voice_use WHERE day = ?2) + ?4 <= ?6
    ON CONFLICT (principal, day, kind) DO UPDATE SET ms = excluded.ms`).bind(...key, ms, LIMITS.personMs, capMs(env))]);
  if (!Number(took?.meta?.changes || 0)) return refuse(429, 'Today\'s speaking time is used up');
  let timer; let heard;
  try { heard = await Promise.race([adapter.words(env, bytes), new Promise((_, no) => { timer = setTimeout(() => no(new Error('too long')), waitMs); })]); } catch { return refuse(502, 'The words could not be made'); } finally { clearTimeout(timer); }
  const said = cleanWords(heard.text); const count = said.split(/\s+/).filter(Boolean).length;
  if (count && sound.ms >= FEW.ms && count < Math.round(sound.ms / 1000) * FEW.perSecond) return refuse(422, 'Some of it may be missing');
  return { status: 200, body: { words: said, language: typeof heard.language === 'string' && /^[a-z]{2}$/.test(heard.language) ? heard.language : null } };
}
