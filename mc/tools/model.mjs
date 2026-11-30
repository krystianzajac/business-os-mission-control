// Mission Control v1 model: authoritative GitHub snapshot + KPI definitions + agent directory
// -> business overview, per-function KPIs with status against target, agents with current tasks and WIP.
// Pure and read-only. KPIs without a connected source are returned as not connected, never estimated.
import { analyse, agentRows, snapshotDoubt, unreadSource, unreadEnvelopes, tidy } from './status.mjs';

const DAY = 86400000;
// Lazy-answer defects (common architecture v0.2 §10): one line per defect, `### Defect LAZY-ANSWER agent:<id>`, in a comment on the record where the answer was given.
// Only comments written by a non-retired directory principal (agent or founder) count; without a directory the count is unknown.
const LAZY = /^###\s+Defect\s+LAZY-ANSWER\s+(agent:[A-Za-z0-9._-]+)/gm;
export function lazyDefects(snapshot, now, directory) {
  if (!directory || !directory.principals) return null;
  const authors = new Set(directory.principals.filter((p) => p.status !== 'RETIRED').flatMap((p) => (p.transports || []).filter((t) => t.provider === 'github').map((t) => String(t.user_id))));
  const since = Date.parse(now) - 7 * DAY;
  return (snapshot.repos || []).flatMap((r) => r.comments || []).filter((c) => Date.parse(c.created_at) >= since && c.user && authors.has(String(c.user.id)))
    .flatMap((c) => [...(c.body || '').matchAll(LAZY)].map((m) => m[1]));
}
const median = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

function measures(snapshot, now, a, lazy) {
  const repos = snapshot.repos || [];
  const since = Date.parse(now) - 7 * DAY;
  const all = (k) => repos.flatMap((r) => (r[k] || []).map((x) => ({ ...x, repo: r.name })));
  const open = all('issues');
  const openPrs = open.filter((i) => i.pull_request);
  const comments = all('comments');
  // The ideas backlog is one issue, named by the collector's configuration; without it the count is unknown.
  const src = snapshot.ideas; const known = !!src && typeof src.repo === 'string' && Number.isInteger(src.issue);
  const ideas = known ? comments.filter((c) => c.repo === src.repo && c.issue_number === src.issue)
    .reduce((n, c) => n + ((c.body || '').match(/^###\s+Idea\s+`IDEA-/gm) || []).length, 0) : null;
  const reviewsPassed = comments.filter((c) => Date.parse(c.created_at) >= since && /^###\s+IA-[A-Z0-9-]+[^\n]*\b(PASS|RESOLVED)\b/m.test(c.body || '')).length;
  const oldestDecision = a.decisions.length ? (Date.parse(now) - Date.parse(a.decisions[0].since)) / 3600000 : 0;
  return {
    decisions_waiting: a.decisions.length,
    decision_oldest_hours: Math.round(oldestDecision * 10) / 10,
    issues_open: open.filter((i) => !i.pull_request).length,
    issues_closed_7d: all('closed').filter((i) => !i.pull_request && Date.parse(i.closed_at) >= since).length,
    arch_wip: a.arch,
    requests_overdue: a.openRequests.filter((r) => r.overdue).length,
    prs_open: openPrs.length,
    prs_merged_7d: all('merged').filter((m) => Date.parse(m.merged_at) >= since).length,
    pr_median_age_days: openPrs.length ? Math.round(median(openPrs.map((p) => (Date.parse(now) - Date.parse(p.created_at)) / DAY)) * 10) / 10 : null,
    stalled_items: openPrs.filter((p) => Date.parse(now) - Date.parse(p.updated_at || p.created_at) > DAY).length,
    ideas_logged: ideas,
    reviews_passed_7d: reviewsPassed,
    lazy_answers_7d: lazy ? lazy.length : null,
  };
}

/** ok | attention | info | not_connected | unknown */
export function kpiStatus(def, value) {
  if (!['github', 'bndp'].includes(def.source)) return 'not_connected';
  if (value == null) return 'unknown';
  if (def.target == null || def.better === 'neutral') return 'info';
  if (def.better === 'lower') return value <= def.target ? 'ok' : 'attention';
  if (def.better === 'higher') return value >= def.target ? 'ok' : 'attention';
  return 'info';
}

/** Principal id -> directory display name. A name shared by two principals is left out: an id is clearer than an ambiguous name. */
export function displayNames(directory) {
  const ps = ((directory && directory.principals) || []).filter((p) => p.id && typeof p.display_name === 'string' && p.display_name.trim());
  const same = (p) => p.display_name.trim().replace(/\s+/g, ' ');
  return new Map(ps.filter((p) => ps.filter((q) => same(q) === same(p)).length === 1).map((p) => [p.id, p.display_name.trim()]));
}

export function buildModel(raw, defs, directory, now, maxSourceAgeMinutes = 30) {
  const snapshot = tidy(raw);
  const age = (Date.parse(now) - Date.parse(snapshot && snapshot.observed_at)) / 60000;
  const fresh = Number.isFinite(age) && age >= 0 && age <= maxSourceAgeMinutes && !(snapshot && snapshot.read_error);
  const a = analyse(snapshot || {}, now);
  const doubt = snapshotDoubt(raw); const garbled = unreadEnvelopes(snapshot); // a partly read repository makes every GitHub count unknown; an unreadable envelope, only those read from envelopes
  const read = fresh && !unreadSource(raw).length;
  const lazy = read ? lazyDefects(snapshot, now, directory) : null;
  const m = read ? measures(snapshot, now, a, lazy) : {};
  if (garbled) for (const k of ['decisions_waiting', 'decision_oldest_hours', 'requests_overdue']) m[k] = null;
  const functions = defs.functions.map((f) => {
    const kpis = f.kpis.map((k) => {
      const value = k.source === 'github' ? (read ? (m[k.id] ?? null) : null) : null;
      return { ...k, value, status: read || k.source !== 'github' ? kpiStatus(k, value) : 'unknown' };
    });
    const connected = kpis.filter((k) => ['github', 'bndp'].includes(k.source)).length;
    return { ...f, kpis, connected, attention: kpis.filter((k) => k.status === 'attention').length };
  });

  // Agents: roster plus current tasks (requests addressed to them, PRs and issues they authored or are assigned).
  const roster = (agentRows(directory, snapshot || {}, a) || []).filter((r) => r.status !== 'RETIRED');
  const byId = new Map((directory && directory.principals || []).map((p) => [p.id, p]));
  const open = (snapshot.repos || []).flatMap((r) => (r.issues || []).map((i) => ({ ...i, repo: r.name })));
  const agents = roster.map((r) => {
    const p = byId.get(r.id) || {};
    const ids = new Set((p.transports || []).map((t) => t.user_id));
    // Founder decisions are the founder's attention items, not the raising agent's tasks.
    const owned = r.attributable ? open.filter((i) => !(i.labels || []).includes('founder-decision') && ((i.author && ids.has(i.author.id)) || (i.assignees || []).some((x) => ids.has(x)))) : [];
    const requests = a.openRequests.filter((q) => (q.env.to || []).includes(r.id));
    const tasks = [
      ...requests.map((q) => ({ kind: 'request', title: q.env.label || q.env.message_id, from: q.env.from, url: q.url, overdue: q.overdue })),
      ...owned.map((i) => ({ kind: i.pull_request ? (i.draft ? 'draft PR' : 'PR') : 'issue', title: i.title, url: i.html_url })),
    ];
    const since7 = Date.parse(now) - 7 * DAY;
    const accepted = read && r.attributable ? (snapshot.repos || []).flatMap((x) => x.merged || []).filter((m) => ids.has(m.author_id) && Date.parse(m.merged_at) >= since7).length : null;
    return { ...r, role: p.role || '', tasks, accepted, lazy: lazy && lazy.filter((x) => x === r.id).length, wip: !read || garbled ? null : owned.filter((i) => i.pull_request).length + requests.length, wip_cap: Number.isInteger(p.wip_cap) ? p.wip_cap : null };
  });

  return {
    business: defs.business, now, observed_at: snapshot && snapshot.observed_at, fresh, max_source_age_minutes: maxSourceAgeMinutes,
    attention: fresh ? a.decisions : null, functions, agents, names: displayNames(directory), sources: { snapshot: doubt },
    totals: { kpis: functions.reduce((n, f) => n + f.kpis.length, 0), connected: functions.reduce((n, f) => n + f.connected, 0) },
  };
}
