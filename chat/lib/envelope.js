// connect-schema v0.1, profile info-v0: build and validate chat envelopes.
// Hand-written port of schemas/envelope.schema.json (no ajv in the browser or Workers).
// tests/envelope.test.mjs checks this validator against the real schema with ajv.

export const ENVELOPE_MARKER = '<!-- connect-envelope v0.1 -->';

export const MESSAGE_TYPES = ['QUESTION', 'RESPONSE', 'WORK_REQUEST', 'ACCEPT', 'REJECT', 'NEEDS_CLARIFICATION', 'STATUS', 'RESULT', 'EVENT', 'ESCALATION', 'CANCEL_REQUEST', 'KNOWLEDGE_PROPOSAL', 'ACK'];
const REPLY_TYPES = ['ACK', 'ACCEPT', 'REJECT', 'RESPONSE', 'RESULT', 'NEEDS_CLARIFICATION'];
const EXPECTED_KINDS = ['none', 'ack', 'decision', 'answer', 'result'];
const EVIDENCE_LABELS = ['SPECIFIED', 'TESTED LOCALLY', 'INTEGRATED', 'EXTERNALLY ENFORCED', 'OBSERVED IN OPERATION'];
const VALIDATION_TYPES = ['PACKAGE', 'POLICY_MODEL', 'AGENT_ACCEPTANCE', 'LIVE_INTEGRATION'];
const KEYS = ['schema_version', 'profile', 'message_id', 'label', 'from', 'to', 'cc', 'type', 'in_reply_to', 'subject_ref', 'correlation_id', 'created_at', 'expires_at', 'due', 'expected_response', 'authority', 'evidence', 'body_ref'];
const REQUIRED = ['schema_version', 'profile', 'message_id', 'from', 'to', 'type', 'created_at', 'authority'];

export const MESSAGE_ID_RE = /^(?:[0-9A-HJKMNP-TV-Z]{26}|[A-Z]{2,6}-[A-Z0-9]{2,12}-[A-Z0-9-]{1,24})$/;
export const PRINCIPAL_RE = /^(human|agent|service):[a-z0-9][a-z0-9-]{1,62}$/;
const DATE_TIME_RE = /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(\.\d+)?([Zz]|[+-]\d{2}:\d{2})$/;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v) => typeof v === 'string';
export function isDateTime(v) {
  const m = isStr(v) && v.match(DATE_TIME_RE);
  if (!m) return false;
  const [y, mo, d, h, mi, s] = m.slice(1, 7).map(Number);
  const days = [31, (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return mo >= 1 && mo <= 12 && d >= 1 && d <= days[mo - 1] && h <= 23 && mi <= 59 && s <= 60;
}
const isUri = (v) => { if (!isStr(v) || !/^[a-z][a-z0-9+.-]*:/i.test(v)) return false; try { new URL(v); return true; } catch { return false; } };
const unique = (a) => new Set(a).size === a.length;

function idList(env, key, errors, minItems, re) {
  if (!(key in env)) return;
  const v = env[key];
  if (!Array.isArray(v)) return errors.push(`/${key} must be array`);
  if (v.length < minItems) errors.push(`/${key} must have at least ${minItems} item`);
  if (!unique(v)) errors.push(`/${key} must have unique items`);
  v.forEach((x, i) => { if (!isStr(x) || !re.test(x)) errors.push(`/${key}/${i} invalid`); });
}

/** Validate an info-v0 envelope. Returns { valid, errors }. Never throws. */
export function validateEnvelope(env) {
  const errors = [];
  if (!isObj(env)) return { valid: false, errors: ['/ envelope must be a JSON object'] };
  for (const k of Object.keys(env)) if (!KEYS.includes(k)) errors.push(`/${k} is not allowed`);
  for (const k of REQUIRED) if (!(k in env)) errors.push(`/ missing ${k}`);
  if ('schema_version' in env && env.schema_version !== '0.1') errors.push('/schema_version must be 0.1');
  if ('profile' in env && env.profile !== 'info-v0') errors.push('/profile must be info-v0');
  if ('message_id' in env && !(isStr(env.message_id) && MESSAGE_ID_RE.test(env.message_id))) errors.push('/message_id invalid');
  if ('label' in env && !(isStr(env.label) && env.label.length <= 64)) errors.push('/label invalid');
  if ('from' in env && !(isStr(env.from) && PRINCIPAL_RE.test(env.from))) errors.push('/from invalid');
  idList(env, 'to', errors, 1, PRINCIPAL_RE);
  idList(env, 'cc', errors, 0, PRINCIPAL_RE);
  idList(env, 'in_reply_to', errors, 1, MESSAGE_ID_RE);
  if ('type' in env && !MESSAGE_TYPES.includes(env.type)) errors.push('/type invalid');
  for (const k of ['subject_ref', 'body_ref']) if (k in env && !isUri(env[k])) errors.push(`/${k} must be a uri`);
  if ('correlation_id' in env && !(isStr(env.correlation_id) && env.correlation_id.length >= 1 && env.correlation_id.length <= 128)) errors.push('/correlation_id invalid');
  for (const k of ['created_at', 'expires_at', 'due']) if (k in env && !isDateTime(env[k])) errors.push(`/${k} must be date-time`);
  const er = env.expected_response;
  if ('expected_response' in env) {
    if (!isObj(er)) errors.push('/expected_response must be object');
    else {
      for (const k of Object.keys(er)) if (k !== 'kind' && k !== 'detail') errors.push(`/expected_response/${k} is not allowed`);
      if (!EXPECTED_KINDS.includes(er.kind)) errors.push('/expected_response/kind invalid');
      if ('detail' in er && !(isStr(er.detail) && er.detail.length <= 500)) errors.push('/expected_response/detail invalid');
    }
  }
  if ('authority' in env) {
    const a = env.authority;
    if (!isObj(a) || Object.keys(a).some((k) => k !== 'claim') || a.claim !== 'information_only') errors.push('/authority must be {claim: information_only}');
  }
  if ('evidence' in env) {
    if (!Array.isArray(env.evidence)) errors.push('/evidence must be array');
    else env.evidence.forEach((e, i) => {
      if (!isObj(e) || Object.keys(e).some((k) => !['label', 'validation_type', 'ref', 'revision'].includes(k))) return errors.push(`/evidence/${i} invalid`);
      if (!EVIDENCE_LABELS.includes(e.label)) errors.push(`/evidence/${i}/label invalid`);
      if ('validation_type' in e && !VALIDATION_TYPES.includes(e.validation_type)) errors.push(`/evidence/${i}/validation_type invalid`);
      if (!(isStr(e.ref) && e.ref.length >= 1)) errors.push(`/evidence/${i}/ref invalid`);
      if ('revision' in e && !(isStr(e.revision) && /^[0-9a-f]{7,64}$/.test(e.revision))) errors.push(`/evidence/${i}/revision invalid`);
    });
  }
  // allOf conditions from the schema.
  if (REPLY_TYPES.includes(env.type) && !('in_reply_to' in env) && !('subject_ref' in env)) errors.push(`/ ${env.type} needs in_reply_to or subject_ref`);
  if (env.type === 'ACK' && isObj(er) && 'kind' in er && er.kind !== 'none') errors.push('/expected_response/kind must be none for ACK');
  if (isObj(er) && ['ack', 'decision', 'answer', 'result'].includes(er.kind) && !('due' in env)) errors.push('/ due is required when a response is expected');
  // Semantic rules from business-os-connect tools/envelope.mjs.
  if (isStr(env.created_at) && isStr(env.expires_at) && !(Date.parse(env.expires_at) > Date.parse(env.created_at))) errors.push('/expires_at must be after created_at');
  if (isStr(env.created_at) && isStr(env.due) && !(Date.parse(env.due) > Date.parse(env.created_at))) errors.push('/due must be after created_at');
  if (Array.isArray(env.in_reply_to) && env.in_reply_to.includes(env.message_id)) errors.push('/in_reply_to must not reference itself');
  if (Array.isArray(env.to) && env.to.includes(env.from)) errors.push('/to must not include the sender');
  return { valid: errors.length === 0, errors };
}

const SYMBOLS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
/**
 * New message id: PREFIX-CHAT-<base36 time>-<15 crypto-random symbols>, filling the 24 characters the schema allows.
 * About 77 bits, so ids made in the same millisecond do not collide. There is no fallback: no crypto, no id.
 */
export function newMessageId(prefix = 'MC', now = Date.now(), fill = (a) => crypto.getRandomValues(a)) {
  const time = now.toString(36).toUpperCase(); const want = Math.min(15, 23 - time.length); let r = '';
  while (r.length < want) {
    const bytes = new Uint8Array(32); fill(bytes);
    for (const b of bytes) if (b < 252 && r.length < want) r += SYMBOLS[b % 36]; // 252 = 7 * 36: no symbol is favoured
  }
  return `${prefix}-CHAT-${time}-${r}`;
}

const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');

export const HUMAN_TYPES = ['QUESTION', 'STATUS', 'ACK'];
export const AGENT_TYPES = ['ACK', 'RESPONSE', 'RESULT', 'NEEDS_CLARIFICATION'];

/** Build a chat envelope. A QUESTION expects an answer with a due time (default 24 hours). */
export function buildEnvelope({ from, to, type = 'QUESTION', inReplyTo, now = Date.now(), dueHours = 24, prefix = 'MC', messageId }) {
  if (!MESSAGE_TYPES.includes(type)) throw new Error(`unknown message type ${type}`);
  const env = {
    schema_version: '0.1', profile: 'info-v0',
    message_id: messageId || newMessageId(prefix, now),
    from, to: [...new Set(to)].filter((p) => p !== from), type,
    created_at: iso(now),
    authority: { claim: 'information_only' },
  };
  if (inReplyTo) env.in_reply_to = [inReplyTo];
  if (type === 'QUESTION') { env.expected_response = { kind: 'answer' }; env.due = iso(now + dueHours * 3600e3); }
  return env;
}

/** Remove structured envelope blocks from display text (an agent may paste one into its text). */
export function stripStructured(markdown) {
  let structured = false;
  const text = String(markdown ?? '').replace(/<!-- connect-envelope v0\.1 -->\s*(```json\r?\n[\s\S]*?\r?\n```)?/g, () => { structured = true; return ''; }).trim();
  return { text, structured };
}

