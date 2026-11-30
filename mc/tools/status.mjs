// Mission Control v0: a pure function from an authoritative GitHub snapshot to a private,
// source-backed status page. Read-only: it never writes to GitHub or anywhere else.
//
//   node tools/status.mjs --input SNAPSHOT.json --now ISO --out STATUS.md [--max-source-age-minutes 30]
//
// SNAPSHOT.json (produced by tools/collect.sh through the agent's read-only broker):
//   { observed_at, repos: [ { name, issues: [ {number, title, html_url, labels:[name], created_at, draft?, pull_request?, head_ref?} ],
//                             comments: [ {id, issue_number, html_url, created_at, user:{login,id}, body} ] } ] }
//
// Rules (all explicit, all source-backed):
//   Founder decision queue = open issues/PRs labelled `founder-decision`
//                          + envelopes (connect-schema info-v0) whose `to` includes human:founder,
//                            expecting a decision or answer, with no later envelope replying to them.
//   Open agent requests    = envelopes expecting a reply (kind != none) with no envelope reply yet; overdue if `due` passed.
//   Reply latency          = reply.created_at - request.created_at for envelope pairs (in_reply_to).
//   WIP                    = open PRs; architecture PRs (head starts with architecture/) against cap 3.
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const MARK = '<!-- connect-envelope v0.1 -->';
export const DECISION_LABEL = 'founder-decision';
export const ARCH_CAP = 3;

/** Minimal extractor for connect-schema v0.1 envelope blocks (contract: business-os-connect schema/v0.1). */
export function envelopeOf(body) {
  if (typeof body !== 'string') return null;
  const i = body.indexOf(MARK); if (i < 0) return null;
  const m = body.slice(i + MARK.length).match(/^\s*```json\n([\s\S]*?)\n```/);
  if (!m) return null;
  try { const e = JSON.parse(m[1]); return e && typeof e === 'object' && typeof e.message_id === 'string' ? e : null; } catch { return null; }
}

const obj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const text = (x) => typeof x === 'string' && x.trim() !== '';
/** A comment is read when its text is there and any envelope in it parses with the fields decisions depend on. */
function readable(c) {
    const marks = c.body.split(MARK).length - 1; if (!marks) return true;
  const e = envelopeOf(c.body);
  return marks === 1 && e !== null && Array.isArray(e.to) && e.to.length > 0 && e.to.every(text) && (e.expected_response === undefined || (obj(e.expected_response) && text(e.expected_response.kind)));
}
/** The only way a link is built from data: https with no embedded login, otherwise null (shown as plain text). */
export const href = (url) => { if (typeof url !== 'string' || !/^https:\/\//i.test(url)) return null; try { const u = new URL(url); return u.protocol === 'https:' && !u.username && !u.password ? url : null; } catch { return null; } };
export const unreadEnvelopes = (s) => (s.repos || []).some((r) => r.comments.some((c) => typeof c.body === 'string' && !readable(c)));
const LIMIT = 1000; // collect.sh stops after 10 pages of 100, so a full list may be cut off
/** Why the GitHub snapshot is not proven read. Empty only when every repository carries its issues and comments. */
export function snapshotDoubt(s) {
  const why = unreadSource(s); if (why.length) return why;
  return unreadEnvelopes(s) ? ['GitHub: a structured message could not be read'] : [];
}
/** The part of that doubt that makes every GitHub number unknown: a source or repository that was not fully read. */
export function unreadSource(s) {
  if (!obj(s)) return ['GitHub: not read'];
  if (s.read_error != null || !Array.isArray(s.repos) || !s.repos.length) return ['GitHub: not read'];
  const repo = (r) => obj(r) && text(r.name) && r.read_error == null && ['issues', 'comments', 'closed', 'merged'].every((k) => Array.isArray(r[k]) && r[k].every(obj)) && ['issues', 'comments', 'closed'].every((k) => r[k].length < LIMIT) && r.comments.every((c) => obj(c) && typeof c.body === 'string')
    && r.issues.every((i) => obj(i) && Array.isArray(i.labels) && i.labels.every((l) => typeof l === 'string'));
  return s.repos.every(repo) ? [] : ['GitHub: a repository was not fully read'];
}
/** A snapshot safe to compute from: anything malformed is dropped here and reported by snapshotDoubt. */
export function tidy(s) {
  if (!obj(s)) return {};
  const rows = (x) => (Array.isArray(x) ? x.filter(obj) : []);
  return { ...s, repos: rows(s.repos).map((r) => ({ ...r, issues: rows(r.issues).map((i) => ({ ...i, labels: Array.isArray(i.labels) ? i.labels : [], assignees: Array.isArray(i.assignees) ? i.assignees : [] })), comments: rows(r.comments), closed: rows(r.closed), merged: rows(r.merged) })) };
}

const hours = (a, b) => (Date.parse(b) - Date.parse(a)) / 3600000;
const median = (xs) => { if (!xs.length) return null; const s = [...xs].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const fmtH = (h) => h == null ? 'insufficient data' : h < 1 ? `${Math.round(h * 60)} min` : h < 48 ? `${h.toFixed(1)} h` : `${(h / 24).toFixed(1)} days`;

export function analyse(snapshot, now) {
  const repos = Array.isArray(snapshot.repos) ? snapshot.repos : [];
  const msgs = [];
  for (const r of repos) for (const c of r.comments || []) {
    const e = envelopeOf(c.body);
    if (e) msgs.push({ env: e, repo: r.name, url: c.html_url, created_at: c.created_at, login: c.user && c.user.login });
  }
  const replied = new Map(); // message_id -> earliest reply
  for (const m of msgs) for (const id of m.env.in_reply_to || []) {
    const prev = replied.get(id);
    if (!prev || Date.parse(m.created_at) < Date.parse(prev.created_at)) replied.set(id, m);
  }
  const expecting = msgs.filter((m) => m.env.expected_response && m.env.expected_response.kind !== 'none' && !replied.has(m.env.message_id));
  const openRequests = expecting.map((m) => ({ ...m, overdue: !!(m.env.due && Date.parse(m.env.due) < Date.parse(now)) }));
  const latencies = [];
  for (const m of msgs) {
    const reply = replied.get(m.env.message_id);
    if (reply && m.env.expected_response && m.env.expected_response.kind !== 'none') latencies.push(hours(m.created_at, reply.created_at));
  }

  const decisions = [];
  for (const r of repos) for (const i of r.issues || []) {
    if ((i.labels || []).includes(DECISION_LABEL)) decisions.push({ source: 'label', repo: r.name, title: i.title, url: i.html_url, since: i.created_at });
  }
  for (const m of openRequests) {
    if ((m.env.to || []).includes('human:founder') && ['decision', 'answer'].includes(m.env.expected_response.kind)) {
      decisions.push({ source: 'envelope', message_id: m.env.message_id, repo: m.repo, title: m.env.label || m.env.message_id, url: m.url, since: m.created_at, overdue: m.overdue });
    }
  }
  decisions.sort((a, b) => Date.parse(a.since) - Date.parse(b.since));

  const prs = []; let arch = 0;
  for (const r of repos) for (const i of r.issues || []) if (i.pull_request) {
    prs.push({ repo: r.name, draft: !!i.draft });
    if (String(i.head_ref || '').startsWith('architecture/')) arch++;
  }
  return { decisions, openRequests, latencyMedianHours: median(latencies), latencySamples: latencies.length, prs, arch, envelopes: msgs.length, repoCount: repos.length };
}

/** Per-agent view from the agent directory (connect-schema BC-3): attribution, last activity, open requests to them. */
export function agentRows(directory, snapshot, analysis) {
  if (!directory || !Array.isArray(directory.principals)) return null;
  const byTransport = new Map();
  for (const p of directory.principals) for (const t of p.transports || []) {
    const k = String(t.user_id); byTransport.set(k, [...(byTransport.get(k) || []), p.id]);
  }
  const lastSeen = new Map();
  for (const r of snapshot.repos || []) for (const c of r.comments || []) {
    const k = String(c.user && c.user.id); const prev = lastSeen.get(k);
    if (!prev || Date.parse(c.created_at) > Date.parse(prev)) lastSeen.set(k, c.created_at);
  }
  return directory.principals.filter((p) => !p.id.startsWith('human:')).map((p) => {
    const ids = (p.transports || []).map((t) => String(t.user_id));
    const shared = ids.some((k) => (byTransport.get(k) || []).length > 1);
    const last = ids.map((k) => lastSeen.get(k)).filter(Boolean).sort().pop() || null;
    const waiting = analysis.openRequests.filter((r) => (r.env.to || []).includes(p.id)).length;
    return { id: p.id, name: p.display_name || p.id, vendor: p.vendor, status: p.status, wake: p.wake && p.wake.mode, attributable: ids.length > 0 && !shared, last: shared ? null : last, waiting };
  });
}

export function render(raw, { now, maxSourceAgeMinutes = 30, directory = null }) {
  const snapshot = tidy(raw); const doubt = snapshotDoubt(raw);
  const age = (Date.parse(now) - Date.parse(snapshot && snapshot.observed_at)) / 60000;
  const fresh = Number.isFinite(age) && age >= 0 && age <= maxSourceAgeMinutes && !snapshot.read_error;
  const a = analyse(snapshot || {}, now);
  const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
  const L = ['# Mission Control', '', `Checked ${now}. Source: GitHub, ${a.repoCount} repositories, read at ${snapshot.observed_at || 'unknown'}.`, ''];
  if (!fresh) {
    L.push(`> **Source stale or unreadable.** Nothing below can be relied on until the next successful read (age ${Number.isFinite(age) ? Math.round(age) : 'unknown'} min, limit ${maxSourceAgeMinutes} min).`, '');
  }
  const partial = fresh && doubt.length > 0;
  if (partial) L.push(`> **Not fully read.** ${doubt.join('; ')}: the counts below may be too low.`, '');
  const where = (d) => (href(d.url) ? `[${cell(d.repo)}](${d.url.replace(/[()|\s]/g, encodeURIComponent)})` : cell(d.repo));
  L.push('## Your attention', '');
  if (fresh && a.decisions.length === 0 && !doubt.length) {
    L.push('**No decision is raised in GitHub right now.**', '');
  } else if (fresh && a.decisions.length === 0) {
    L.push(`Unknown: ${doubt.join('; ')}, so an empty queue cannot be shown.`, '');
  } else if (!fresh) {
    L.push('Unknown: the source is stale, so an empty queue cannot be shown.', '');
  } else {
    L.push(`**${partial ? 'at least ' : ''}${a.decisions.length} decision${a.decisions.length === 1 ? '' : 's'} waiting for you**, oldest ${fmtH(hours(a.decisions[0].since, now))}.`, '', '| Decision | Waiting | Where |', '|---|---|---|');
    for (const d of a.decisions) L.push(`| ${cell(d.title)}${d.overdue ? ' (overdue)' : ''} | ${fmtH(hours(d.since, now))} | ${where(d)} |`);
    L.push('');
  }
  const overdue = a.openRequests.filter((r) => r.overdue);
  L.push('## Agents', '',
    `| Measure | Value | Basis |`, `|---|---|---|`,
    `| Open requests awaiting a reply | ${a.openRequests.length} (${overdue.length} overdue) | envelopes expecting a reply with no envelope reply |`,
    `| Median reply time | ${fmtH(a.latencyMedianHours)} | ${a.latencySamples} request/reply pair${a.latencySamples === 1 ? '' : 's'} |`,
    `| Structured messages seen | ${a.envelopes} | connect-schema v0.1 envelopes in comments |`, '');
  if (a.openRequests.length) {
    L.push('| Request | From | To | Due | Where |', '|---|---|---|---|---|');
    for (const r of a.openRequests) L.push(`| ${cell(r.env.message_id)}${r.overdue ? ' (overdue)' : ''} | ${cell(r.env.from)} | ${cell((r.env.to || []).join(', '))} | ${cell(r.env.due || '-')} | ${where(r)} |`);
    L.push('');
  }
  const roster = agentRows(directory, snapshot || {}, a);
  if (roster) {
    L.push('### Who is who', '', '| Agent | Vendor | Status | Wake | Attributable | Last activity | Requests waiting |', '|---|---|---|---|---|---|---|');
    for (const r of roster) L.push(`| ${cell(r.name)} | ${cell(r.vendor)} | ${cell(r.status)} | ${cell(r.wake || '-')} | ${r.attributable ? 'yes' : '**no** (shared or missing identity)'} | ${r.last ? fmtH(hours(r.last, now)) + ' ago' : (r.attributable ? 'none in window' : 'unknown')} | ${r.waiting} |`);
    L.push('');
  }
  const drafts = a.prs.filter((p) => p.draft).length;
  L.push('## Work in progress', '',
    `| Measure | Value | Limit |`, `|---|---|---|`,
    `| Open pull requests | ${a.prs.length} (${drafts} draft) | none set |`,
    `| Architecture work items (Playbooks) | ${a.arch} | ${ARCH_CAP} (proposed, awaiting ratification)${a.arch > ARCH_CAP ? ' **over limit**' : ''} |`, '',
    '_Read-only. Every number above links to or derives from GitHub. Unknown or stale data is shown as such._', '');
  return L.join('\n');
}

function arg(n, d) { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let snap; try { snap = JSON.parse(readFileSync(arg('input'), 'utf8')); } catch (e) { snap = { observed_at: null, repos: [], read_error: String(e.message) }; }
  let directory = null; if (arg('directory')) { try { directory = JSON.parse(readFileSync(arg('directory'), 'utf8')); } catch { directory = null; } }
  writeFileSync(arg('out'), render(snap, { now: arg('now', new Date().toISOString().replace(/\.\d+Z$/, 'Z')), maxSourceAgeMinutes: Number(arg('max-source-age-minutes', 30)), directory }));
  process.exit(snap.read_error ? 2 : 0);
}
