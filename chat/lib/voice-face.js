// The face of speaking (lib/voice.js): what stands where the box stands. Off (no name from the service): the box as ever, and nothing of this.
import { createVoice, formatOf, said, clock, MOST_MS } from './voice.js';

const MIC = '<path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3M5 11a7 7 0 0 0 14 0M12 18v3"/>'; const KEYS = '<path d="M3 6h18v12H3zM7 10h.01M11 10h.01M15 10h.01M8 14h8"/>'; const X = '<path d="M6 6l12 12M18 6L6 18"/>';
/** p: { $, h, name, viewer, words(blob), canSend(), ready(), send(text, dictated) } */
export function voiceFace({ $, h, name, viewer, words, canSend, ready, send }) {
  const can = () => !!name && !!formatOf(window.MediaRecorder) && !!navigator.mediaDevices?.getUserMedia;
  let typing = false; let note = null; let shown = ''; let timer = 0; let sound = null; let emptied = false; let told = ''; let warned = false; let deleting = false;
  const by = () => (viewer().get('writeBy', 'voice') === 'keyboard' ? 'keyboard' : 'voice');
  const svg = (d) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); s.innerHTML = d; return s; };
  const button = (label, onclick, cls = 'say-btn') => h('button', { type: 'button', class: cls, onclick, text: label });
  const round = (label, d, onclick) => h('button', { type: 'button', class: 'say-round', 'aria-label': label, title: label, onclick }, svg(d));
  const tell = (t) => { if (t !== told) { told = t; $('say-status').textContent = t; } }; // the one live line; never every second
  const voice = createVoice({ media: navigator.mediaDevices, Recorder: window.MediaRecorder, now: () => performance.now(), setTimeout: (f, n) => setTimeout(f, n), clearTimeout: (t) => clearTimeout(t), words }, changed);
  const quiet = () => { clearInterval(timer); timer = 0; const s = sound; sound = null; s?.close().catch(() => {}); };
  let first = false; // the recording that is made before the person was told where it goes: it says so while it records
  const speak = () => { first = viewer().get('voiceTold', false) !== true; note = null; typing = false; emptied = false; deleting = false; voice.start(); };
  const type = () => { typing = true; note = null; voice.drop(); draw(); $('text').focus(); };
  const ask = () => { const ta = $('say-text'); if (ta && voice.state.name === 'check') voice.state.words = ta.value; deleting = true; draw(); };
  const keep = () => { deleting = false; draw(); };
  const drop = () => { deleting = false; voice.drop(); tell('Deleted.'); };

  function changed(s) {
    if (s.name !== 'recording') { quiet(); if (!['ended', 'longest', 'nowords'].includes(s.name)) deleting = false; }
    if (s.name === 'limit' || s.name === 'nomic') { note = s; typing = true; }
    if (s.name === 'check') emptied = false;
    if (s.name === 'recording') { warned = false; listen(s); if (first) viewer().set('voiceTold', true); } // told only once it is shown, while it records
    draw(true);
    const [a, b] = said(s, name); tell(s.name === 'idle' ? '' : s.name === 'recording' ? '' : s.name === 'check' ? `Words ready. ${b}` : `${a} ${b}`);
  }
  // The level is decoration. The clock is in Stop's name, not in the live line.
  function listen(s) {
    let meter = null; let data = null;
    try { sound = new AudioContext(); meter = sound.createAnalyser(); meter.fftSize = 256; data = new Uint8Array(meter.frequencyBinCount); sound.createMediaStreamSource(s.stream).connect(meter); } catch { meter = null; }
    let n = 0; timer = setInterval(() => {
      const ms = performance.now() - s.began; const t = $('say').querySelector('.say-time'); const stop = $('say').querySelector('.say-stop');
      if (n++ % 4 === 0) { if (t) t.textContent = `Recording, ${clock(ms)}`; stop?.setAttribute('aria-label', `Stop, ${clock(ms)} recorded`); }
      if (!warned && ms >= MOST_MS - 10000) { warned = true; tell('Ten seconds left.'); }
      if (meter) { meter.getByteTimeDomainData(data); const bars = $('say').querySelectorAll('.say-level i'); const step = Math.max(1, Math.floor(data.length / (bars.length || 1))); bars.forEach((b, i) => { let m = 0; for (let k = i * step; k < (i + 1) * step; k++) m = Math.max(m, Math.abs((data[k] ?? 128) - 128)); b.style.height = `${6 + Math.min(34, m)}px`; }); }
    }, 250);
  }
  const words2 = (s) => { const [a, b] = said(s, name); return h('p', { class: 'say-words' }, a ? h('b', { text: a }) : null, a && b ? h('br') : null, b || null); };
  const row = (...k) => h('div', { class: 'say-row' }, ...k);
  function body(s) {
    if (deleting && s.name === 'check') return [h('p', { class: 'say-words' }, h('b', { text: 'Delete these words?' }), h('br'), 'They are not sent, and cannot be brought back.'), row(button('Keep the words', keep, 'say-btn main'), button('Delete them', drop))];
    if (deleting) return [h('p', { class: 'say-words' }, h('b', { text: 'Delete this recording?' }), h('br'), 'It is not sent, and cannot be brought back.'), row(button('Keep recording', keep, 'say-btn main'), button('Delete it', drop))];
    switch (s.name) {
      case 'asking': return [words2(s), row(round('Cancel', X, () => voice.drop()), button('Type instead', type))];
      case 'recording': return [...(first ? [h('p', { class: 'say-words say-first', text: `Stop sends your recording to ${name} to make the words. Send shares the words you checked.` })] : []), h('div', { class: 'say-time', 'aria-hidden': 'true', text: `Recording, ${clock(performance.now() - s.began)}` }), h('div', { class: 'say-level', 'aria-hidden': 'true' }, ...Array.from({ length: 15 }, () => h('i'))),
        row(round('Delete this recording', X, () => { voice.hide(); ask(); }), h('button', { type: 'button', class: 'say-mic say-stop', 'aria-label': 'Stop, 0:00 recorded', onclick: () => voice.stop(), text: 'Stop' }))];
      case 'making': return [words2(s)];
      case 'check': { const ta = h('textarea', { id: 'say-text', rows: '3', maxlength: '8000', 'aria-label': 'Your words', 'aria-describedby': $('text').getAttribute('aria-describedby') }); ta.value = s.words; const go = button('Send', () => { const text = ta.value.trim(); if (!text || !ready()) return; const spoken = !emptied; voice.drop(); tell('Sending.'); send(text, spoken); }, 'say-btn main'); go.id = 'say-send'; if ($('text').hasAttribute('aria-describedby')) go.setAttribute('aria-describedby', 'to-hint'); const grow = () => { ta.style.height = 'auto'; ta.style.height = `${Math.min(ta.scrollHeight + 2, 240)}px`; };
        ta.addEventListener('input', () => { if (!ta.value.trim()) emptied = true; grow(); sendable(); }); requestAnimationFrame(grow); return [words2(s), ta, go, row(button('Again', speak), button('Delete', ask))]; }
      case 'nothing': return [words2(s), row(button('Again', speak, 'say-btn main'), button('Type instead', type))];
      case 'unusable': case 'missing': return [words2(s), row(button('Again', speak, 'say-btn main'), button('Type instead', type))];
      case 'nowords': return [words2(s), button('Try again', () => voice.make(), 'say-btn main'), row(button('Delete', ask))];
      case 'ended': case 'longest': return [words2(s), row(button('Make the words', () => voice.make(), 'say-btn main'), button('Again', speak), button('Delete', ask))];
      default: return [...(viewer().get('voiceTold', false) === true ? [] : [h('p', { class: 'say-words say-first', text: `Stop sends your recording to ${name} to make the words. Send shares the words you checked.` })]), row(round('Type instead', KEYS, type), h('button', { type: 'button', class: 'say-mic', 'aria-label': 'Speak, record a message', onclick: speak }, svg(MIC), 'Speak')), via()];
    }
  }
  const via = () => h('p', { class: 'say-via', text: `Made into text by ${name}. One language at a time.` }); // the rest is in Settings
  /** In a group, while speaking and checking: whom it asks in one line, so that the words have room. The full rows come back after. Anyone
   *  chosen who is gone needs the full sentence: then there is no short line. While the microphone is open it opens nothing. */
  function askLine(want, live) {
    const full = $('to-ask'); const hint = $('to-hint').textContent.trim(); let b = $('say-ask');
    const show = want && !!full && !full.hidden && !!hint && !/no longer here/.test(hint); $('composer').classList.toggle('compact', show);
    if (!show) { if (b) b.hidden = true; return; }
    if (!b) { b = h('button', { type: 'button', id: 'say-ask', class: 'say-ask', onclick: () => { if (b.getAttribute('aria-disabled') === 'true') return; $('profile').addEventListener('close', () => { if (!b.hidden) b.focus(); }, { once: true }); full.click(); } }); $('say').before(b); }
    const who = full.querySelector('.ask-words')?.textContent.trim() || full.textContent.trim(); const first = hint.split(/(?<=\.)\s/)[0];
    b.hidden = false; b.textContent = `${who} · ${first}`; b.setAttribute('aria-label', `${who}. ${hint}`); if (live) b.setAttribute('aria-disabled', 'true'); else b.removeAttribute('aria-disabled');
  }
  function sendable() { const b = $('say-send'); if (b) b.disabled = !$('say-text').value.trim() || !canSend(); }
  /** The box, Speak, or a state of speaking. Drawn again only when it changes, so that nobody's words or focus are lost. */
  function draw(moved = false) {
    const on = can(); const s = voice.state; const box = $('compose-row'); const idle = s.name === 'idle' || s.name === 'limit' || s.name === 'nomic';
    const face = !on || (idle && (typing || by() === 'keyboard' || $('text').value)) ? 'box' : `${s.name}${deleting ? ' ?' : ''}`;
    const live = ['asking', 'recording', 'making'].includes(s.name); $('composer').classList.toggle('speaking', live); // nothing opens over an open microphone
    askLine(on && (live || s.name === 'check') && !deleting, live);
    box.hidden = face !== 'box'; $('say').hidden = face === 'box';
    const instead = $('speak-instead'); const empty = !$('text').value.trim(); instead.hidden = !(on && face === 'box' && empty); $('send').hidden = !instead.hidden;
    $('say-note').hidden = !(note && face === 'box'); if (note) $('say-note').replaceChildren(words2(note));
    if (face !== shown || moved) { const was = shown; shown = face; const had = $('composer').contains(document.activeElement) || document.activeElement === document.body; $('say').replaceChildren(...(face === 'box' ? [] : body(s)));
      if (had && was && (moved || was.endsWith('?') || face.endsWith('?'))) (face === 'box' ? $('text') : $('say').querySelector(face === 'recording' ? '.say-stop' : face === 'check' ? '#say-text' : '.main, .say-mic, button'))?.focus({ preventScroll: true }); }
    sendable();
  }
  function settings() {
    const pick = (id, label, all, now, set) => h('fieldset', { class: 'seg' }, h('legend', { text: label }), ...all.map(([k, t]) => { const i = h('input', { type: 'radio', name: id, id: `${id}-${k || 'any'}`, value: k }); i.checked = now === k; i.addEventListener('change', () => { set(k); typing = false; draw(); }); return h('label', { for: `${id}-${k || 'any'}` }, i, h('span', { text: t })); }));
    $('settings-body').replaceChildren(pick('writeBy', 'Write by', [['voice', 'Voice'], ['keyboard', 'Keyboard']], by(), (k) => viewer().set('writeBy', k)),
      h('p', { class: 'say-via', text: `Your voice is made into text by ${name}, in a place this page can’t choose. The recording is not kept here. An hour of speaking a day, counted from each recording’s size: about five times its length, and at most two minutes. So the hour holds about 11 minutes of short recordings, or 29 recordings of half a minute or more. This choice is kept on this device.` }));
    $('settings').showModal();
  }
  const api = {
    draw, settings, get on() { return can(); },
    /** Another conversation, or a sent message: Speak is the main button again, unless Settings say otherwise. */
    fresh() { typing = false; note = null; draw(); },
    escape() { if (voice.state.name === 'asking') return voice.drop(); voice.hide(); if (deleting) keep(); else ask(); },
    focus: () => ($('compose-row').hidden ? $('say-text') ?? $('say').querySelector('.say-mic') ?? $('say').querySelector('.main, button') : $('text'))?.focus(),
    get holds() { return voice.holds; }, hide: () => voice.hide(), drop: () => voice.drop(),
  };
  if (name) {
    $('speak-instead').addEventListener('click', speak);
    document.addEventListener('visibilitychange', () => { if (document.hidden) voice.hide(); });
    addEventListener('pagehide', () => voice.drop());
    addEventListener('beforeunload', (e) => { if (voice.holds) { e.preventDefault(); e.returnValue = ''; } });
  }
  return api;
}
