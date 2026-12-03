/**
 * Runs in the page: sends a person's answer and says only what is known about it. Inlined by build.mjs, so it uses
 * nothing but `env`. Three outcomes: Recorded (201 with ok true), Refused (our API's own 4xx JSON), else Not confirmed.
 */
export function answerClient(env) {
  var doc = env.document, WAIT = 15000, GAP = 600, armed = null, armedAt = 0, proved = false;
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
    if (x && x.status === 503 && object(x.body) && x.body.configured === false) return 'nostore'; // said before any write is tried
    if (x && x.status === 409 && object(x.body) && x.body.error === 'reload') return 'reload'; // a page out of date: nothing was stored
    if (x && x.status === 401) return 'signedout'; // the gate answered, so it never reached the store
    if (!x || !object(x.body)) return 'unsure';
    if (x.status === 201 && x.body.ok === true) return 'recorded';
    if ((x.status === 400 || x.status === 403) && ['origin', 'body', 'id', 'answer', 'note', 'request_id', 'occurrence_id', 'tapped_at'].indexOf(x.body.error) >= 0) return 'refused';
    return 'unsure';
  }
  function requestId() { var a = env.crypto.getRandomValues(new Uint8Array(16)), s = ''; for (var i = 0; i < a.length; i++) s += (a[i] + 256).toString(16).slice(1); return s; }
  // Every tap is its own answer: a new request id and the time of the tap. Copies of one request (a late or doubled delivery) carry both,
  // so the server stores it once. A tap again, of any answer, is a new answer, and the latest tap wins. The last tap is kept for a reload.
  function storeKey(card) { return card.dataset.occ ? 'mc-answer:' + card.dataset.occ : null; }
  function mine(card) { var key = storeKey(card), v = null; if (key) try { v = JSON.parse(env.storage.getItem(key)); } catch (err) { v = null; } return object(v) && typeof v.answer === 'string' && /^[0-9a-f]{32}$/.test(v.id) && typeof v.tapped === 'string' ? v : null; }
  function remember(card, v) { var key = storeKey(card); if (key) try { if (v) env.storage.setItem(key, JSON.stringify(v)); else env.storage.removeItem(key); } catch (err) { /* then only this page knows */ } }
  function tapFor(ans) { return { answer: ans, id: requestId(), tapped: new Date(env.now()).toISOString() }; }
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
      if (o === 'recorded') { if (box.value === v) { box.value = ''; say(card, 'Note saved', 'small'); } else unsent(card); }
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
  function buttons(card) { return Array.prototype.slice.call(card.querySelectorAll('.opts button')); }
  function focus(x) { var at = doc.activeElement; if (x && x.focus && (!at || at === doc.body || at.hidden || (at.closest && at.closest('[hidden]')))) x.focus(); }
  // Of the answers, "Change my answer" and the question, one is there at a time, or none.
  function show(card, what) { ['.opts', '.change', '.askonce'].forEach(function (k) { var x = part(card, k); if (x) x.hidden = k !== what; }); }
  // Before the record has it, this page's own stored tap stands in its place here, so a stray tap can't replace it unasked.
  function current(card) { return (card.tap && card.tap.sent && card.tap.answer) || card.dataset.saved || ''; }
  function mark(card) { var cur = card.dataset.saved; if (cur) buttons(card).forEach(function (x) { x.setAttribute('aria-pressed', String(x.dataset.answer === cur)); }); } // the record's answer is named, never shut: any answer can be tapped at any time
  // A saved answer is replaced only after this question. Where its parts are missing, not at all.
  function ask(card, b) {
    if (!part(card, '.askonce')) return;
    var was = current(card) || card.dataset.known;
    card.asked = b; card.askedAt = env.now(); part(card, '.askq').textContent = 'Replace ' + was + ' with ' + b.dataset.answer + '?';
    part(card, '.replace').textContent = 'Replace with ' + b.dataset.answer; part(card, '.keep').textContent = 'Keep ' + was;
    show(card, '.askonce'); focus(part(card, '.keep'));
  }
  // This page's own last tap has a line of its own, beside the record's line (.st), which only the build writes. It never says Saved.
  function tell(card, t, c) { var st = part(card, '.tap'); st.className = 'st tap' + (c ? ' ' + c : ''); st.textContent = t; return st; }
  var SENT = '.';
  // An answer the card lists as closing it takes the card off the list at once, to the top of Answered as "Just answered".
  // Only where the page shows Answered and the card says what closes it; another answer later puts it back where it was.
  function norm(t) { return String(t).normalize('NFC').replace(/[\u2018\u2019\u02bc\u00b4`]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase(); }
  function closes(card, ans) { var xs = null; try { xs = JSON.parse(card.dataset.closes || 'null'); } catch (err) { xs = null; } return Array.isArray(xs) && xs.some(function (x) { return typeof x === 'string' && norm(x) === norm(ans); }); }
  function settle(card, ans) {
    var list = doc.getElementById('answered-past-list'); if (!list || !card.dataset.closes) return; var v = card.closest('.view'); if (!v) return;
    var row = doc.querySelector('#waiting a.row[href="#' + v.id + '"]'), li = row && row.closest('li'), n = doc.querySelector('#answered-past .answered-n'); if (!li) return;
    var shut = closes(card, ans), moved = li.parentNode === list;
    if (shut && !moved) { li.home = { parent: li.parentNode, next: li.nextSibling }; list.insertBefore(li, list.firstChild); row.dataset.moved = 'yes'; if (n) n.textContent = String(Number(n.textContent) + 1); }
    else if (!shut && moved && li.home) { li.home.parent.insertBefore(li, li.home.next && li.home.next.parentNode === li.home.parent ? li.home.next : null); delete row.dataset.moved; if (n) n.textContent = String(Number(n.textContent) - 1); return; }
    if (!shut) return;
    var line = row.querySelector('.row-preview'), b = row.querySelector('.btn');
    if (line) line.textContent = 'Just answered: ' + ans + '.'; if (b) b.textContent = 'Open';
  }
  function send(card, b) {
    var ans = b.dataset.answer, tap = tapFor(ans), said = '#' + card.dataset.n + ' (' + card.dataset.id + '): ' + ans;
    card.tap = tap; remember(card, tap); tell(card, 'Sending ' + ans + '...'); show(card, current(card) ? '.change' : '.opts');
    call('/api/answers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: card.dataset.id, answer: ans, note: '', request_id: tap.id, tapped_at: tap.tapped, occurrence_id: card.dataset.occurrence || undefined }) }).then(function (x) {
      var o = outcome(x), last = card.tap === tap; // a reply to an earlier tap changes nothing a later tap says
      if (o === 'recorded') { proved = true; state.hidden = true; state.textContent = ''; tap.sent = true; if (last) { remember(card, tap); card.dataset.sent = ans; tell(card, 'Sent: ' + ans + SENT); mark(card); show(card, '.change'); focus(part(card, '.change')); settle(card, ans); } return; }
      if (o !== 'unsure' && last) { card.tap = null; remember(card, null); } // known not stored (signed out too: the gate answered), so nothing of it is said after a reload
      if (!last) return;
      var st = o === 'unsure' ? tell(card, ans + ' may not have been saved. Tap again.', 'problem')
        : tell(card, o === 'signedout' ? 'You were signed out. ' + ans + ' was not saved. Reload to sign in.' : o === 'reload' ? 'This page is out of date. Reload it, then answer again.' : o === 'nostore' ? 'Answers cannot be saved here now. ' + ans + ' was not saved. Tell Claude instead.' : ans + ' was not saved. Tap again.', 'failed');
      mark(card); show(card, '.opts'); focus(b); offerCopy(st, said); // the answers again, to tap again
    });
  }
  call('/api/answers?ready=1', { headers: { Accept: 'application/json' } }).then(function (x) {
    var ok = !!x && x.status === 200 && object(x.body) && (x.body.ready === true || Array.isArray(x.body.answers)); // the old API lists instead
    if (proved) return; // a save says more than a read
    state.textContent = !x || x.status !== 503 || !object(x.body) || x.body.configured !== false ? (ok ? (x.body.ready === true ? '' : 'Notes are not available here yet.') : 'We could not check if answers can be saved here.') : 'Answers cannot be saved here now. Tell Claude instead.';
    state.hidden = !state.textContent;
    state.className = ok ? 'small' : 'warnt';
  });
  doc.addEventListener('keydown', function (e) { if (e.repeat && (e.target.closest('.opts button') || e.target.closest('.change') || e.target.closest('.replace') || e.target.closest('.keep'))) e.preventDefault(); });
  doc.addEventListener('click', function (e) {
    var s = e.target.closest('.sendnote'); if (s) { disarm(); if (!s.disabled) sendNote(s.closest('.ask')); return; }
    var c = e.target.closest('.change'), r = e.target.closest('.replace'), k = e.target.closest('.keep');
    if (c || r || k) {
      disarm(); var of = (c || r || k).closest('.ask');
      if (part(of, c ? '.change' : '.askonce').hidden) return;
      if (c) { mark(of); show(of, '.opts'); focus(buttons(of).filter(function (x) { return !x.disabled; })[0]); }
      else if (k) { of.asked = null; show(of, current(of) ? '.change' : '.opts'); focus(current(of) ? part(of, '.change') : buttons(of).filter(function (x) { return !x.disabled; })[0]); }
      else if (of.asked && env.now() - of.askedAt >= GAP) { var yes = of.asked; of.asked = null; send(of, yes); } // a double tap is one tap
      return;
    }
    var b = e.target.closest('.opts button');
    if (!b) { disarm(); return; }
    if (b.disabled) return;
    if (b.dataset.answer === 'Done') {
      if (armed !== b) { disarm(); armed = b; armedAt = env.now(); b.classList.add('armed'); return; }
      if (env.now() - armedAt < GAP) return; // a double tap is one tap
    }
    disarm();
    var card = b.closest('.ask'), opts = part(card, '.opts');
    if (opts && opts.hidden) return;
    var cur = current(card) || card.dataset.known; if (cur && cur !== b.dataset.answer) ask(card, b); else send(card, b); // the one shown now goes again at once
  });
  // After a reload: this session's own tap, when the record does not have it yet (the record's latest tap is older), is said again.
  Array.prototype.forEach.call(doc.querySelectorAll('.ask'), function (card) {
    var t = mine(card), then = Date.parse(card.dataset.at); if (!t) return;
    if (Date.parse(t.tapped) <= then) { remember(card, null); return; } // the record has it, or a later tap
    card.tap = t; tell(card, t.sent ? 'Sent: ' + t.answer + SENT : t.answer + ' may not have been saved. Tap again.', t.sent ? '' : 'problem'); if (t.sent) { card.dataset.sent = t.answer; show(card, '.change'); settle(card, t.answer); }
  });
  // The page ships unable to answer. Only here, when everything above is in place, can it be used.
  Array.prototype.forEach.call(doc.querySelectorAll('.ask'), function (card) { buttons(card).forEach(function (x) { x.disabled = false; }); ['.change', '.keep', '.replace'].forEach(function (k) { var x = part(card, k); if (x) x.disabled = false; }); mark(card); });
  Array.prototype.forEach.call(doc.querySelectorAll('.unready'), function (x) { x.hidden = true; });
}
