// Speaking instead of typing: what happens, without a page. Nothing is sent by Stop, nothing is stored on the device, nothing plays, and the
// microphone is open only between Start and Stop. Everything outside is passed in, so that the tests can play it.
//   idle -> asking -> recording -> making -> check | nothing | nowords | limit         ended, longest: what was recorded waits for a tap
export const MOST_MS = 120000; export const MOST_BYTES = 1450000;
// What the service takes: AAC in MP4 first, since every phone can play it; Opus in WebM where there is no AAC.
export const FORMATS = ['audio/mp4;codecs=mp4a.40.2', 'audio/webm;codecs=opus', 'audio/mp4'];
export const formatOf = (Recorder) => (typeof Recorder?.isTypeSupported === 'function' ? FORMATS.find((t) => { try { return Recorder.isTypeSupported(t); } catch { return false; } }) ?? null : null);

/** env: { media, Recorder, words(blob) => {words}, now, setTimeout, clearTimeout }. onChange(state) after every step. */
export function createVoice(env, onChange = () => {}) {
  let state = { name: 'idle' }; let run = 0; let live = null; let sound = null; // sound: { blob, ms }, in this page's memory only
  const set = (name, more = {}) => { state = { name, ...more }; onChange(state); };
  const release = () => { const l = live; live = null; if (!l) return; env.clearTimeout(l.timer); for (const t of l.stream.getTracks()) { t.onended = null; t.stop(); } };
  const forget = () => { run += 1; const l = live; release(); if (l?.recorder && l.recorder.state !== 'inactive') { try { l.recorder.stop(); } catch { /* it is thrown away */ } } sound = null; };

  async function start() {
    if (['asking', 'recording', 'making'].includes(state.name)) return;
    forget(); const me = run; const type = formatOf(env.Recorder); if (!type || typeof env.media?.getUserMedia !== 'function') return set('nomic');
    set('asking'); let stream;
    try { stream = await env.media.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } }); } catch (e) { if (me === run) set('nomic', { refused: e?.name === 'NotAllowedError' || e?.name === 'SecurityError' }); return; }
    if (me !== run) { for (const t of stream.getTracks()) t.stop(); return; } // left meanwhile: closed at once
    const parts = []; let bytes = 0; const began = env.now(); let recorder;
    try { recorder = new env.Recorder(stream, { mimeType: type, audioBitsPerSecond: 32000 }); } catch { for (const t of stream.getTracks()) t.stop(); return set('nomic'); }
    live = { stream, recorder, began, why: null, timer: env.setTimeout(() => end('longest'), MOST_MS) };
    recorder.ondataavailable = (e) => { if (me !== run || !e.data?.size) return; parts.push(e.data); bytes += e.data.size; if (bytes > MOST_BYTES) end('ended'); };
    recorder.onerror = () => { if (me === run) end('ended'); };
    recorder.onstop = () => {
      if (me !== run) return; const why = live?.why ?? 'ended'; const ms = Math.min(env.now() - began, MOST_MS); release();
      if (!parts.length) { sound = null; return set('nothing'); }
      sound = { blob: new Blob(parts, { type: type.split(';')[0] }), ms };
      if (why === 'stop') make(); else set(why, { ms });
    };
    for (const t of stream.getTracks()) t.onended = () => { if (me === run) end('ended'); }; // a call, the phone's own switch
    try { recorder.start(1000); } catch { forget(); return set('nomic'); }
    set('recording', { began, stream });
  }
  function end(why) { if (!live || live.why) return; live.why = why; const { recorder } = live; try { if (recorder.state !== 'inactive') recorder.stop(); else recorder.onstop(); } catch { forget(); set('nothing'); } }
  async function make() {
    if (!sound || state.name === 'making') return; const me = run; const { blob, ms } = sound; set('making', { ms });
    try {
      const r = await env.words(blob); if (me !== run) return;
      if (typeof r?.words !== 'string') throw new Error('no words'); sound = null; // the words are here: the recording goes
      if (r.words.trim()) set('check', { words: r.words.trim() }); else set('nothing');
    } catch (e) { if (me !== run) return; if (e?.status === 429) { sound = null; set('limit'); } else if (e?.refused && e.status === 422) { sound = null; set('missing'); } else if (e?.refused && [413, 415].includes(e.status)) { sound = null; set('unusable', { ms }); } else set('nowords', { ms, refused: e?.status === 404 }); }
  }
  return {
    get state() { return state; },
    start, make,
    stop() { if (state.name === 'recording') end('stop'); },
    /** The page is hidden, or another conversation: the microphone closes, what was recorded stays, nothing is made or sent. */
    hide() { if (state.name === 'recording') end('ended'); else if (state.name === 'asking') { forget(); set('idle'); } },
    drop() { forget(); set('idle'); },
    /** Something that is lost by leaving. */
    get holds() { return ['asking', 'recording', 'ended', 'longest', 'making', 'nowords', 'check'].includes(state.name); },
  };
}
/** The words people are shown for each state: one place, so that the page says nothing else. */
export const clock = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
export function said(state, by = '') {
  switch (state.name) {
    case 'asking': return ['Allow the microphone to speak.', ''];
    case 'making': return [by ? `Making the words at ${by}.` : 'Making the words.', 'Nothing is sent to the conversation yet. Keep this page open, or the recording is lost.'];
    case 'check': return ['', 'A computer wrote these words. They may be wrong. Read it all before you send.'];
    case 'nothing': return ['Nothing was heard.', 'No words were found in the recording.'];
    case 'nowords': return ['We could not make the words.', 'Keep this page open, or the recording is lost.'];
    case 'missing': return ['Some of it may be missing.', 'Few words came back for so long a recording. Speak again, or type.'];
    case 'unusable': return ['This recording cannot be used.', 'Speak again, or type.'];
    case 'ended': return [`The recording ended early, at ${clock(state.ms)}.`, 'What was recorded is here. Nothing is sent.'];
    case 'longest': return [`The recording ended, at ${clock(state.ms)}.`, 'That is the longest. Nothing is sent.'];
    case 'limit': return ["Today's speaking time is used up.", 'You can type. Speaking is back tomorrow.'];
    case 'nomic': return ['We cannot use the microphone.', state.refused ? "Allow it in your phone's settings, or type." : 'You can type.'];
    default: return ['', ''];
  }
}
