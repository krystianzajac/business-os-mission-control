/** Runs in the page. Calm lines ship hidden and show only while the oldest source behind them is within its age limit. */
export function calmClient(env) {
  function check() {
    var age = env.now() - Date.parse(env.builtAt), ok = age >= -60000 && age <= env.limitMinutes * 60000 && env.limitMinutes > 0;
    Array.prototype.forEach.call(env.all('.calm'), function (e) { e.hidden = !ok; });
    Array.prototype.forEach.call(env.all('.calmwait'), function (e) { e.hidden = ok; });
  }
  ['visibilitychange', 'pageshow', 'focus'].forEach(function (t) { env.on(t, check); });
  env.setInterval(check, 30000); check();
}
