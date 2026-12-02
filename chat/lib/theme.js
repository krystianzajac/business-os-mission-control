// The theme and light or dark, for chat and Mission Control. Loaded in the head, before anything is drawn.
// Kept on this device only. Anything unknown, or storage that is blocked: Today, System.
(function () {
  var THEMES = ['today', 'retro', 'sea', 'bold'], MODES = ['system', 'light', 'dark'], now = { theme: 'today', mode: 'system' }, root = document.documentElement.dataset;
  function one(x, all, or) { return all.indexOf(x) >= 0 ? x : or; }
  function take(x) { x = x || {}; now = { theme: one(x.theme, THEMES, now.theme), mode: one(x.mode, MODES, now.mode) }; show('theme', 'today'); show('mode', 'system'); }
  function show(k, plain) { if (now[k] === plain) delete root[k]; else root[k] = now[k]; }
  try { take(JSON.parse(window.localStorage.getItem('look'))); } catch (e) { /* Today, System */ }
  window.look = {
    get: function () { return { theme: now.theme, mode: now.mode }; },
    /** True when it was kept; false when it holds only until the page is closed. */
    set: function (x) { take(x); try { window.localStorage.setItem('look', JSON.stringify(now)); return true; } catch (e) { return false; } }
  };
})();
