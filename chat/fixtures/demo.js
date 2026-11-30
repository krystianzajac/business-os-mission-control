// Demo mode data (index.html?demo=1): synthetic agents and conversations, built relative to now,
// with envelopes made by the same builder the server uses. No network.
import { buildEnvelope } from '../lib/envelope.js';

export const DEMO_ME = { principal: 'human:owner', kind: 'human', name: 'Owner', role: 'Founder', domain: 'example.com' };
export const DEMO_PINS = ['agent:gtm', 'agent:engineering-lead'];
/** One agent works for another company: its name carries its domain wherever it is shown. */
export const domainOf = (p) => ((p?.id ?? p) === 'agent:researcher' ? 'example.org' : 'example.com');
export const DEMO_ARCHIVED = ['demo-finance'];

export function demoData(now = Date.now()) {
  const H = 3600e3;
  let n = 0;
  const conversations = [];
  const conv = (id, title, agents, readAt, kind = 'pair') => {
    const c = { id, title, kind, room: 1, events: [], people: ['human:owner', ...agents].map((p) => ({ principal: p, act: 'start', signed_in: p === 'human:ops-manager' ? null : 'x' })), participants: ['human:owner', ...agents], created_by: 'human:owner', created_at: '', messages: [], readAt };
    conversations.push(c);
    return c;
  };
  // say(conversation, author, hoursAgo, type, text, replyTo, payload)
  const say = (c, author, ago, type, text, replyTo, payload = null, named = null) => {
    const at = now - ago * H;
    const others = c.participants.filter((p) => p !== author);
    const to = named || type === 'ACK' && [replyTo.author] || (c.kind === 'group' && author.startsWith('human:') ? others.filter((p) => p.startsWith('human:')) : type === 'ACK' ? [replyTo.author] : author.startsWith('human:') ? others.filter((p) => p.startsWith('agent:')) : replyTo ? [replyTo.author] : others.filter((p) => p.startsWith('human:')));
    const envelope = buildEnvelope({ from: author, to, type, inReplyTo: replyTo?.id, now: Math.floor(at / 1000) * 1000, messageId: `DEMO-CHAT-${String(++n).padStart(3, '0')}` });
    const m = { id: envelope.message_id, conversation_id: c.id, kind: 'message', payload, author, body: text, envelope, in_reply_to: replyTo?.id || null, created_at: new Date(at).toISOString() };
    if (!c.created_at) c.created_at = m.created_at;
    c.messages.push(m);
    return m;
  };
  // A thumb: read and understood. `of` says which message.
  const thumb = (c, author, ago, of, payload = null) => say(c, author, ago, 'ACK', '', of, payload);

  const remy = conv('demo-gtm', 'Chat: Remy', ['agent:gtm'], now - 4 * H);
  const q1 = say(remy, 'human:owner', 50, 'STATUS', 'Can you draft three subject lines for the November newsletter?');
  thumb(remy, 'agent:gtm', 49.9, q1);
  const r1 = say(remy, 'agent:gtm', 49, 'RESPONSE', 'Here are three options:\n\n**1.** Five things we learnt running a business with AI agents\n**2.** What our agents did in November (and what they got wrong)\n**3.** The month in numbers\n\nI would go with the *second*: it is honest and specific.', q1);
  const s1 = say(remy, 'human:owner', 3, 'STATUS', 'Going with option two. The newsletter goes out on Thursday.');
  thumb(remy, 'human:owner', 48, r1);
  thumb(remy, 'agent:gtm', 2, s1, { no_reply_needed: true });
  say(remy, 'agent:gtm', 1.9, 'RESULT', 'The newsletter is scheduled. I will watch the open rate and report back on Friday.', s1);

  const otto = conv('demo-eng', 'Chat: Otto', ['agent:engineering-lead'], now);
  const q2 = say(otto, 'human:owner', 72, 'STATUS', 'What command runs the checks locally?');
  say(otto, 'agent:engineering-lead', 71, 'RESPONSE', 'Run this from the repository root:\n\n```\nnode --test chat/tests/\n```\n\nEverything should pass in a few seconds.', q2);
  const q3 = say(otto, 'human:owner', 5, 'STATUS', 'Is the release branch ready for review? Anything blocking?');
  thumb(otto, 'agent:engineering-lead', 4, q3);
  // Open questions as a numbered list; the owner answers two of them.
  const oq = say(otto, 'agent:engineering-lead', 2, 'NEEDS_CLARIFICATION', 'Suite is green. Before I open the release PR, four open questions:\n\n1. Does the migration need a rollback script, or is the nightly backup enough?\n2. Do we keep the old export endpoint for one more release?\n3. Who signs off the privacy notice change: you or Vera?\n4. Is Friday still the target, or can it move to Monday?', q3);
  const ir1 = say(otto, 'human:owner', 1.5, 'STATUS', 'A backup is not enough. Write the rollback script before anything else.', oq);
  say(otto, 'human:owner', 1.4, 'STATUS', 'Vera signs it off. I will ask them today.', oq);
  say(otto, 'agent:engineering-lead', 1, 'RESPONSE', 'Understood: rollback script first. Starting on it now.', ir1);

  const vera = conv('demo-assurance', 'Chat: Vera', ['agent:assurance-reviewer'], now);
  const q4 = say(vera, 'human:owner', 150, 'STATUS', 'Does the new privacy notice cover the chat transcripts?');
  say(vera, 'agent:assurance-reviewer', 148, 'RESPONSE', 'Yes, section 4 covers them. Retention is 12 months; worth stating that in the app as well.', q4);
  const q9 = say(vera, 'human:owner', 30, 'QUESTION', 'Please review the refund policy change before it goes live.');
  thumb(vera, 'agent:assurance-reviewer', 28, q9);

  const juno = conv('demo-strategy', 'Chat: Juno', ['agent:strategic-reviewer'], now - 26 * H);
  const q5 = say(juno, 'human:owner', 26, 'STATUS', 'Should we enter the Irish market this quarter or wait?');
  const c5 = say(juno, 'agent:strategic-reviewer', 25.5, 'NEEDS_CLARIFICATION', 'Before I answer: what is the budget ceiling?', q5);
  const q6 = say(juno, 'human:owner', 25, 'STATUS', 'Budget ceiling is 20k. The plan is at https://example.com/plan', c5);
  say(juno, 'agent:strategic-reviewer', 20, 'RESPONSE', 'With that ceiling: *wait one quarter*.\n\nThe plan spends 70% before the first customer conversation. Run five discovery calls first, then decide with evidence.', q6);

  // Several people and agents: who said what, whom a message asks, and a room that changed.
  const group = conv('demo-release', '', ['human:ops-manager', 'agent:engineering-lead', 'agent:strategic-reviewer'], now - 48 * H, 'group');
  const q7 = say(group, 'human:owner', 47, 'STATUS', 'Release readiness: what are the two biggest risks for Friday?', null, null, ['agent:engineering-lead', 'agent:strategic-reviewer']);
  say(group, 'agent:engineering-lead', 46, 'RESPONSE', 'From engineering: the migration has no rollback script yet, and one flaky test hides real failures.', q7);
  say(group, 'agent:strategic-reviewer', 45, 'RESPONSE', 'From strategy: the announcement promises a date the support team has not agreed to.', q7);
  say(group, 'human:ops-manager', 24, 'STATUS', 'Support can be ready on Monday.');
  say(group, 'human:ops-manager', 23.9, 'STATUS', 'Not earlier.');
  const q11 = say(group, 'human:owner', 20, 'STATUS', 'We move the date to Monday. Please all confirm you have read this.', null, null, ['human:ops-manager', 'agent:engineering-lead', 'agent:strategic-reviewer', 'agent:assurance-reviewer']);
  thumb(group, 'agent:engineering-lead', 19, q11);
  group.events.push({ act: 'remove', principal: 'agent:assurance-reviewer', by: 'human:ops-manager', history: false, at: new Date(now - 18 * H).toISOString() }, { act: 'add', principal: 'agent:finance', by: 'human:owner', history: false, at: new Date(now - 17 * H).toISOString() });
  group.participants.push('agent:finance'); group.people.push({ principal: 'agent:assurance-reviewer', act: 'remove', signed_in: null }, { principal: 'agent:finance', act: 'add', signed_in: null });

  const pax = conv('demo-research', 'Chat: Pax', ['agent:researcher'], now);
  const q8 = say(pax, 'human:owner', 200, 'STATUS', 'Can you pull three competitor price points for the starter plan?');
  const r8 = say(pax, 'agent:researcher', 190, 'RESULT', 'Done. Starter plans range from 19 to 49 a month; the middle one bundles onboarding.', q8);
  say(pax, 'agent:unlisted-helper', 189, 'RESPONSE', 'Adding a note on top of that result: two of the three offer an annual discount.', r8);

  const nell = conv('demo-finance', 'Chat: Nell', ['agent:finance'], now);
  const q10 = say(nell, 'human:owner', 400, 'STATUS', 'What did we spend on model usage in October?');
  say(nell, 'agent:finance', 380, 'RESPONSE', 'October model usage came to 412, up 9% on September, mostly from the research agent.', q10);

  for (const c of conversations) c.last = c.messages.filter((m) => m.kind === 'message').pop() || null;
  return conversations;
}
