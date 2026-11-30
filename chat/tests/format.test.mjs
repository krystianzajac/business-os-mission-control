import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayLabel, dayTime, dayWord, relativeTime, clockTime, dayNumber, avatarColour, avatarColours, initials, AVATAR_COLOURS } from '../lib/format.js';

const NOW = Date.parse('2026-11-29T12:00:00Z'); // Sunday

test('separators: a day once; times with their day', () => {
  const tz = 'Europe/London';
  assert.equal(dayLabel(null, '2026-11-29T03:39:00Z', NOW, tz), 'Today'); assert.equal(dayLabel('2026-11-29T03:39:00Z', '2026-11-29T09:50:00Z', NOW, tz), null);
  assert.equal(dayLabel('2026-11-27T23:50:00Z', '2026-11-28T00:05:00Z', NOW, tz), 'Yesterday', 'crossing midnight starts a new day even within an hour');
  assert.equal(dayTime('2026-11-24T09:00:00Z', NOW, tz), 'Tuesday 09:00'); assert.equal(dayTime('2026-11-02T09:00:00Z', NOW, tz), '2 Nov 09:00'); assert.equal(dayTime('2025-11-02T09:00:00Z', NOW, tz), '2 Nov 2025 09:00');
});

test('day boundaries follow the viewer time zone', () => {
  const t = '2026-11-28T23:30:00Z';
  assert.equal(dayWord(t, NOW, 'Europe/London'), 'Yesterday');
  assert.equal(dayWord(t, NOW, 'Europe/Warsaw'), 'Today', '00:30 on Sunday in Warsaw');
  assert.equal(dayWord(t, NOW, 'America/New_York'), 'Yesterday');
  assert.equal(clockTime(t, 'Europe/Warsaw'), '00:30');
  assert.equal(clockTime(t, 'Asia/Kolkata'), '05:00');
  // Same instants, different zones: a pair split by midnight in one zone but not the other.
  const a = '2026-11-28T22:50:00Z'; const b = '2026-11-28T23:10:00Z';
  assert.equal(dayLabel(a, b, NOW, 'Europe/London'), null);
  assert.equal(dayLabel(a, b, NOW, 'Europe/Warsaw'), 'Today');
  assert.equal(dayNumber(Date.parse('2026-03-29T00:30:00Z'), 'Europe/London') + 1, dayNumber(Date.parse('2026-03-30T00:30:00Z'), 'Europe/London'), 'clock change day');
});

test('list times and avatars', () => {
  assert.equal(relativeTime('2026-11-29T08:05:00Z', NOW, 'UTC'), '08:05');
  assert.equal(relativeTime('2026-11-28T08:05:00Z', NOW, 'UTC'), 'Yesterday');
  assert.equal(relativeTime('not a date', NOW, 'UTC'), '');
  assert.equal(avatarColour('agent:gtm'), avatarColour('agent:gtm'));
  assert.ok(AVATAR_COLOURS.includes(avatarColour('x')));
  assert.equal(initials('Remy (GTM)'), 'R');
  assert.equal(initials('Ops manager'), 'OM');
});

test('avatar colours pass WCAG AA against white text', () => {
  const lum = (hex) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  for (const c of AVATAR_COLOURS) assert.ok(1.05 / (lum(c) + 0.05) >= 4.5, c);
});

test('no two agents share a colour while there are colours left, whatever the order', () => {
  const ids = ['gtm', 'engineering-lead', 'assurance-reviewer', 'strategic-reviewer', 'researcher', 'finance'].map((x) => `agent:${x}`); const a = avatarColours(ids); assert.equal(new Set(a.values()).size, 6); assert.deepEqual([...avatarColours([...ids].reverse())], [...a]);
  const many = Array.from({ length: 25 }, (_, i) => `agent:n${i}`); const m = avatarColours(many); assert.equal(m.size, 25); assert.equal(new Set(m.values()).size, AVATAR_COLOURS.length); assert.ok([...m.values()].every((c) => AVATAR_COLOURS.includes(c)));
});
