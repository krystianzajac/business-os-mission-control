/**
 * Who has read and understood what: for every message that was sent to someone, one entry per person or agent it was sent to.
 * state: 'waiting' (since the message) or 'acknowledged', for good. Only the explicit act counts, and only
 * when its stored author is the envelope sender. A reply is none ("I do not understand" is a reply); it shows as `replied`.
 * It says "read and understood", never "agreed".
 */
/** Who is asked for a thumb: an agent always, for its receipt; a person only where the message asks (expected_response.kind = 'ack'). */
export function acknowledgements(messages) {
  const byId = new Map(); const out = new Map();
  for (const m of messages) if (m.kind !== 'system' && m.envelope && m.envelope.type !== 'ACK') { byId.set(m.id, m); out.set(m.id, (m.envelope.to || []).filter((who) => !who.startsWith('human:') || m.envelope.expected_response?.kind === 'ack').map((who) => m.read_meanwhile?.includes(who) ? { who, state: 'acknowledged', meanwhile: true } : ({ who, state: 'waiting', since: m.created_at, ...(m.unseen_by?.includes(who) ? { unseen: true } : {}) }))); }
  for (const m of messages) {
    const e = m.envelope; const t = m.kind !== 'system' && e && byId.get(m.in_reply_to);
    if (!t || m.author !== e.from || m.author === t.author || !(e.in_reply_to || []).includes(t.id)) continue;
    const x = out.get(t.id).find((y) => y.who === m.author); if (!x) continue;
    if (e.type !== 'ACK') { Object.assign(x, { replied: true, repliedAt: m.created_at }); continue; }
    Object.assign(x, { state: 'acknowledged', at: m.created_at, nothing: m.payload?.no_reply_needed === true });
  }
  return out;
}
/** What is overdue, apart from thumbs: a message with a due time past now is owed, by each it was sent to who still sees it, an answer in words
 *  (a question) or the thumb that was asked for (words are none). Map: id -> { due, action: 'answer' | 'thumb', waiting }. */
export function overdue(messages, now) {
  const out = new Map();
  for (const m of messages) {
    const e = m.envelope; if (m.kind === 'system' || !e?.due || !(Date.parse(e.due) < now)) continue;
    const action = e.expected_response?.kind === 'ack' ? 'thumb' : 'answer';
    const done = (who) => messages.some((r) => r.in_reply_to === m.id && r.author === who && r.kind !== 'system' && (r.envelope?.type === 'ACK') === (action === 'thumb'));
    const waiting = (e.to || []).filter((who) => who !== m.author && !(m.unseen_by || []).includes(who) && !done(who));
    if (waiting.length) out.set(m.id, { due: e.due, action, waiting });
  }
  return out;
}
