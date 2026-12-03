/** Runs in the page: what is open, search, settings, and how old the page is. Sends nothing. */
export function pageClient(env) {
  var doc = env.document, all = function (s) { return Array.prototype.slice.call(doc.querySelectorAll(s)); };
  var banner = doc.getElementById('checker-stale'), built = Date.parse(doc.body.dataset.built);
  function age() { if (banner) banner.hidden = env.now() - built <= 2 * 3600 * 1000; } // a time that cannot be read is out of date
  age(); env.setInterval(age, 30000);
  function open(move) {
    var id = env.hash().slice(1), el = id && doc.getElementById(id), shown = el && el.className === 'view' ? el : null;
    all('#rows .row').forEach(function (a) { if (shown && a.getAttribute('href') === '#' + shown.dataset.src) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    var h = shown ? doc.getElementById(shown.id + '-t') : doc.getElementById('home-t');
    if (move && h) h.focus({ preventScroll: true });
  }
  env.onHash(function () { open(true); }); open(false);
  // That there is nothing is a claim: every source read, whole, and still current in this browser.
  function whole() { var d = doc.body.dataset, max = Number(d.limit) * 60000; return d.whole === 'yes' && max > 0 && ['waiting', 'problems', 'roadmap'].every(function (k) { var age = env.now() - Date.parse(d[k]); return age >= -60000 && age <= max; }); }
  // A tap stored in this visit: its row says Sent, as the card does; only the record says Saved. The number stays the records'; how many were just answered stands beside it.
  var acts = all('.act'), told = {}, just = 0;
  acts.forEach(function (a) { var v = a.closest('.view'); if (v) told[v.id] = { sent: a.dataset.sent, news: !a.dataset.saved }; });
  function heard() {
    acts.forEach(function (a) {
      var v = a.closest('.view'), was = v && told[v.id], now = a.dataset.sent;
      if (!was || !now || was.sent === now) return;
      if (was.news && !was.sent) just++;
      was.sent = now;
      all('#waiting .row').filter(function (r) { return r.getAttribute('href') === '#' + v.id && !(r.dataset && r.dataset.moved); }).forEach(function (r) {
        var line = r.querySelector('.row-preview'), b = r.querySelector('.btn');
        if (line) line.textContent = 'Sent: ' + now + '.';
        if (b) b.textContent = 'Open';
      });
    });
    if (just) all('.just').forEach(function (x) { x.hidden = false; x.textContent = just + ' just answered'; });
  }
  if (env.watch) env.watch(acts, heard);
  // Answers that would take more than half the window scroll with the card, after it: what is asked can always be read.
  function fit() { acts.forEach(function (a) { var v = a.closest('.view'); if (v) v.classList.toggle('tall', v.clientHeight > 0 && a.scrollHeight > v.clientHeight / 2); }); }
  if (env.onSize) { env.onSize(acts, fit); fit(); }
  var box = doc.getElementById('search');
  if (box) box.addEventListener('input', function () {
    var q = box.value.trim().toLowerCase(), n = 0;
    all('#found li').forEach(function (li) { var hit = !!q && li.textContent.toLowerCase().indexOf(q) >= 0; li.hidden = !hit; if (hit) n++; });
    doc.getElementById('rows').hidden = !!q; doc.getElementById('found').hidden = !q;
    doc.getElementById('found-n').textContent = !q ? '' : n ? n + ' found on this page' : whole() ? 'Nothing found.' : 'Nothing found in what we could read.';
  });
  var look = env.look, now = look ? look.get() : null;
  all('#settings input').forEach(function (i) {
    if (now) i.checked = now[i.name] === i.value; else i.disabled = true;
    i.addEventListener('change', function () { var x = {}; x[i.name] = i.value; doc.getElementById('kept').textContent = look.set(x) ? 'Kept on this device.' : 'This browser keeps nothing: it holds until you close the page.'; });
  });
}
