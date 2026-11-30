/** The end of the id a message gets from its sender and their key: the same on the server and in the page, so that the page knows its own. */
export async function sendTail(principal, key) {
  const h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`send ${principal} ${key}`)))].map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase();
  return `${h.slice(0, 12)}-${h.slice(12, 36)}`;
}

/** The same for an acknowledgement: from who and what, so that there is one for ever. A send_key has no space, so they never meet. */
export const ackTail = (principal, messageId) => sendTail(principal, `ack ${messageId}`);

const text = (x) => typeof x === 'string' && x !== '';
/** Is this the service's own answer about exactly this message? Anything else, a 200 included, says nothing about whether it is stored. */
export function isStored(m, { tail, principal, conv, body = '', replyTo = null, type, dictated }) {
  return !!tail && !!m && typeof m === 'object' && text(m.id) && new RegExp(`^[A-Z]{2,6}-${tail}$`).test(m.id) && m.author === principal && m.conversation_id === conv && m.body === body && (m.in_reply_to ?? null) === replyTo && (type === undefined || m.envelope?.type === type) && (m.payload?.dictated ?? undefined) === dictated;
}
/** The service refuses with its own words: a JSON body with an error, below 500. A page from anything in between is no refusal of ours. */
export const isRefusal = (status, body) => status >= 400 && status < 500 && !!body && typeof body === 'object' && text(body.error);
const isMessage = (m) => !!m && typeof m === 'object' && text(m.id) && text(m.author) && typeof m.body === 'string' && !Number.isNaN(Date.parse(m.created_at));
export const isConversation = (c) => !!c && typeof c === 'object' && text(c.id) && Array.isArray(c.participants) && c.participants.every(text) && (c.last == null || isMessage(c.last));
export const areMessages = (l) => Array.isArray(l) && l.every(isMessage);
export const areConversations = (l) => Array.isArray(l) && l.every(isConversation);

/** After a try that failed. Refused only when the service certainly refused and no try before it may have arrived. */
export const afterError = (f, err) => { const tried = f.tried === true || err?.refused !== true; return { tried, refused: !tried }; };
export const unsentWords = (f) => (f.refused === true ? 'Not sent.' : 'Not sure it was sent.');
