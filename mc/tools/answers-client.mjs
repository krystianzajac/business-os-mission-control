/**
 * Runs in the page: sends a person's answer and says only what is known about it. Inlined by build.mjs, so it uses
 * nothing but `env`. Three outcomes: Recorded (201 with ok true), Refused (our API's own 4xx JSON), else Not confirmed.
 */
export function answerClient(env) {
  var doc = env.document, WAIT = 15000, GAP = 600, armed = null, armedAt = 0;
  var state = doc.getElementById('sendstate');
  // Resolves to {status, body, redirected} or null when the outcome is unknown: error, redirect, timeout, unreadable body.
  function call(url, o) {
    var c = new env.AbortController(), timer; o.signal = c.signal; o.redirect = 'error';
    var late = new Promise(function (ok) { timer = env.setTimeout(function () { c.abort(); ok(null); }, WAIT); });
    var run = new Promise(function (ok) { ok(env.fetch(url, o)); }).then(function (r) {
      if (r.redirected) return null;
      if (r.status === 401) return { status: 401 };
      return r.json().then(function (b) { return { status: r.status, body: b }; });
    }).catch(function () { return null; });
    return Promise.race([run, late]).then(function (x) { env.clearTimeout(timer); return x; });
  }
  function object(x) { return x !== null && typeof x === 'object' && !Array.isArray(x); }
  function outcome(x) {
    if (x && x.status === 401) return 'signedout'; // the gate answered, so it never reached the store
    if (!x || !object(x.body)) return 'unsure';
    if (x.status === 201 && x.body.ok === true) return 'recorded';
    if ((x.status === 400 || x.status === 403) && ['origin', 'body', 'id', 'answer', 'note', 'request_id', 'occurrence_id'].indexOf(x.body.error) >= 0) return 'refused';
    return 'unsure';
  }
  function requestId() { var a = env.crypto.getRandomValues(new Uint8Array(16)), s = ''; for (var i = 0; i < a.length; i++) s += (a[i] + 256).toString(16).slice(1); return s; }
  // Every tap is a new answer with a new id. Only a resend of the same answer, straight after one whose outcome is not known,
  // keeps its id: it is remembered from the moment of sending and forgotten as soon as the answer is recorded or refused.
  function storeKey(card) { return card.dataset.occ ? 'mc-answer:' + card.dataset.occ : null; }
  function idFor(key, ans, note) {
    var said = JSON.stringify([ans, note]), last = null;
    if (key) try { last = JSON.parse(env.storage.getItem(key)); } catch (err) { last = null; }
    if (!(object(last) && last.said === said && /^[0-9a-f]{32}$/.test(last.id))) last = { said: said, id: requestId() };
    if (key) try { env.storage.setItem(key, JSON.stringify(last)); } catch (err) { /* then a resend is a new answer */ }
    return last.id;
  }
  function settled(key) {
    if (key) try { env.storage.removeItem(key); } catch (err) { /* it was never kept */ }
  }
  // A note is always a record of its own, and an answer carries none. Nothing of it is kept on the device. It gets its id when it is
  // sent, and keeps it only while that send is unresolved on this page, so that sending it again stores it once.
  var MOST = 2000;
  function part(card, c) { return card.querySelector(c); }
  function say(card, t, c) { var p = part(card, '.notest'); p.className = 'notest ' + (c || 'warnt'); p.textContent = t; }
  function ready(card) { part(card, '.sendnote').disabled = !!card.noting || !part(card, 'textarea').value.trim(); }
  var UNSURE = 'Not sure it was saved. Tap again: it is stored only once.';
  function unsent(card) { var v = part(card, 'textarea').value; if (card.note && card.note.doubt && card.note.text === v) say(card, UNSURE); else say(card, v.trim() ? 'Not sent yet. A reload loses this text.' : '', 'small'); }
  function sendNote(card) {
    var box = part(card, 'textarea'), v = box.value;
    if (!v.trim() || card.noting) return;
    if (v.length > MOST) { say(card, 'Not sent: at most ' + MOST + ' characters, this has ' + v.length); return; }
    if (!card.note || card.note.text !== v) card.note = { text: v, id: requestId() };
    card.noting = true; ready(card); say(card, 'Sending...', 'small');
    call('/api/answers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: card.dataset.id, kind: 'note', note: v, request_id: card.note.id, occurrence_id: card.dataset.occurrence || undefined }) }).then(function (x) {
      var o = outcome(x), certain = o === 'refused' || (x && x.status === 503 && object(x.body) && x.body.configured === false); card.noting = false;
      if (o === 'unsure' && !certain) card.note.doubt = true; // from here on only a confirmed send settles it
      var doubt = card.note.doubt; if (o === 'recorded' || (certain && !doubt)) card.note = null;
      if (o === 'recorded') { if (box.value === v) { box.value = ''; say(card, 'Note sent', 'small'); } else unsent(card); }
      else if (doubt) say(card, o === 'signedout' ? 'Not sure it was saved. You have been signed out. Reload to sign in; the text is in the box until then.' : UNSURE);
      else if (o === 'refused' && x.body.error === 'answer') say(card, 'Not sent: this server does not take notes yet. The text stays in the box.');
      else if (o === 'signedout') say(card, 'Not sent. You have been signed out. Reload to sign in; the text is in the box until then.');
      else say(card, certain ? 'Not sent, tap again' : UNSURE);
      ready(card);
    });
  }
  function look() { Array.prototype.forEach.call(doc.querySelectorAll('.ask textarea'), function (t) { var card = t.closest('.ask'); ready(card); if (!card.noting && t.value) unsent(card); }); }
  look(); env.onShow(look); // a browser may put text back after the script has run
  doc.addEventListener('input', function (e) { var t = e.target.closest('.ask textarea'), card = t && t.closest('.ask'); if (!card) return; ready(card); if (!card.noting) unsent(card); });
  function disarm() { if (armed) { armed.classList.remove('armed'); armed = null; } }
  function offerCopy(st, t) {
    var b = doc.createElement('button'); b.type = 'button'; b.textContent = 'Copy'; b.className = 'copy';
    b.addEventListener('click', function () { new Promise(function (ok) { ok(env.navigator.clipboard.writeText(t)); }).then(function () { b.textContent = 'Copied'; }, function () { b.textContent = 'Select the text to copy it'; }); });
    st.appendChild(b);
  }
  call('/api/answers?ready=1', { headers: { Accept: 'application/json' } }).then(function (x) {
    var ok = !!x && x.status === 200 && object(x.body) && (x.body.ready === true || Array.isArray(x.body.answers)); // the old API lists instead
    state.textContent = ok ? 'The store for answers can be read. Each card says whether its answer was recorded. ' + (x.body.ready === true ? '' : 'Notes are not available here yet. ') + 'With one shared password, a tap does not prove who tapped.' : 'Answers cannot be recorded here now. Tell Claude Code instead.';
    state.hidden = false;
    state.className = ok ? 'small' : 'warnt';
  });
  doc.addEventListener('keydown', function (e) { if (e.repeat && e.target.closest('.opts button')) e.preventDefault(); });
  doc.addEventListener('click', function (e) {
    var s = e.target.closest('.sendnote'); if (s) { disarm(); if (!s.disabled) sendNote(s.closest('.ask')); return; }
    var b = e.target.closest('.opts button');
    if (!b) { disarm(); return; }
    if (b.disabled) return;
    if (b.dataset.answer === 'Done') {
      if (armed !== b) { disarm(); armed = b; armedAt = env.now(); b.classList.add('armed'); return; }
      if (env.now() - armedAt < GAP) return; // a double tap is one tap
    }
    disarm();
    var card = b.closest('.ask'), st = card.querySelector('.st'), all = Array.prototype.slice.call(card.querySelectorAll('.opts button'));
    var ans = b.dataset.answer, said = '#' + card.dataset.n + ' (' + card.dataset.id + '): ' + ans;
    if (card.busy) return;
    card.busy = true; card.classList.remove('done'); all.forEach(function (x) { x.disabled = true; }); st.className = 'st'; st.textContent = 'Sending...';
    call('/api/answers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: card.dataset.id, answer: ans, note: '', request_id: idFor(storeKey(card), ans, ''), occurrence_id: card.dataset.occurrence || undefined }) }).then(function (x) {
      var o = outcome(x); card.busy = false; all.forEach(function (x) { x.disabled = o === 'unsure' || (o === 'recorded' && x === b); }); // after Not confirmed none: this tap may still arrive, later than the next
      if (o === 'recorded' || o === 'refused') settled(storeKey(card)); // signed out keeps the id: an earlier send of it may have arrived
      if (o === 'recorded') { card.classList.add('done'); st.textContent = 'Recorded: ' + ans + '. Who tapped is not verified.'; return; }
      st.className = 'st problem';
      if (o === 'refused') { st.textContent = 'Refused: not recorded. Your answer: ' + said + ' '; }
      else if (o === 'signedout') { st.textContent = 'You have been signed out. This tap was not recorded. Reload to sign in. Your answer: ' + said + ' '; }
      else st.textContent = 'Not confirmed. It may have been recorded, so do not send it again. To answer differently, reload first. Check with Claude Code: ' + said + ' ';
      offerCopy(st, said);
    });
  });
}
