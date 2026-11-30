import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDue, londonDay, nextDay, dueLine, shortDay } from '../tools/dates.mjs';

const text = (due, now, answered) => dueLine(due, now, answered).replace(/<[^>]*>/g, '');

test('days are London calendar days, at both clock changes and around midnight', () => {
  // Clocks go back 25 Oct 2026 01:00Z (a 25 hour day), forward 29 Mar 2026 01:00Z (a 23 hour day).
  const back = '2026-10-24T23:30:00Z'; // 00:30 BST on 25 Oct
  assert.equal(text('2026-10-25T22:00:00Z', back), 'Due today, Sunday 25 Oct');
  assert.equal(text('2026-10-26T00:00:00Z', back), 'Due tomorrow, Monday 26 Oct');
  assert.equal(text('2026-10-26T23:59:00Z', back), 'Due tomorrow, Monday 26 Oct');
  assert.equal(text('2026-10-27T00:00:00Z', back), 'Due Tuesday 27 Oct');
  const forward = '2026-03-28T23:30:00Z'; // 23:30 GMT on 28 Mar
  assert.equal(text('2026-03-29T12:00:00Z', forward), 'Due tomorrow, Sunday 29 Mar');
  assert.equal(text('2026-03-29T22:59:00Z', forward), 'Due tomorrow, Sunday 29 Mar');
  assert.equal(text('2026-03-29T23:30:00Z', forward), 'Due Monday 30 Mar');
  // Summer evening: 23:30Z is already the next London day.
  assert.equal(text('2026-07-01T23:30:00Z', '2026-07-01T12:00:00Z'), 'Due tomorrow, Thursday 2 Jul');
  assert.equal(text('2026-01-11T00:00:00Z', '2026-01-10T23:59:59Z'), 'Due tomorrow, Sunday 11 Jan');
  assert.equal(londonDay(Date.parse('2026-07-01T23:30:00Z')), '2026-07-02');
  for (const [a, b] of [['2026-02-28', '2026-03-01'], ['2028-02-28', '2028-02-29'], ['2026-12-31', '2027-01-01'], ['2026-03-28', '2026-03-29'], ['2026-10-25', '2026-10-26']]) assert.equal(nextDay(a), b);
});

test('a date-only due date lasts to the end of that London day', () => {
  for (const [d, end] of [['2026-01-10', '2026-01-10T23:59:59.999Z'], ['2026-07-01', '2026-07-01T22:59:59.999Z'], ['2026-03-28', '2026-03-28T23:59:59.999Z'], ['2026-03-29', '2026-03-29T22:59:59.999Z'], ['2026-10-24', '2026-10-24T22:59:59.999Z'], ['2026-10-25', '2026-10-25T23:59:59.999Z']]) assert.equal(new Date(parseDue(d)).toISOString(), end, d);
  assert.equal(text('2026-01-10', '2026-01-10T12:00:00Z'), 'Due today, Saturday 10 Jan');
  assert.equal(text('2026-01-10', '2026-01-10T23:59:00Z'), 'Due today, Saturday 10 Jan');
  assert.equal(text('2026-01-10', '2026-01-11T00:00:00Z'), 'Overdue: was due Saturday 10 Jan');
  assert.equal(text('2026-07-01', '2026-07-01T23:00:00Z'), 'Overdue: was due Wednesday 1 Jul');
});

test('anything that is not a full date or a zoned time is no due date, never a guess', () => {
  for (const bad of ['5', 5, '', ' ', null, undefined, 'garbage', '2026-02-30', '2026-13-01', '2026-01-10T12:00:00', '2026-02-30T12:00:00Z', '2026-01-10T25:00:00Z', '01/02/2026', {}, []]) {
    assert.ok(Number.isNaN(parseDue(bad)), String(bad)); assert.equal(text(bad, '2026-01-10T12:00:00Z'), 'Due date not recorded');
  }
  assert.equal(parseDue('2026-01-10T12:00:00+01:00'), Date.parse('2026-01-10T11:00:00Z'));
});

test('a date outside the current London year names its year; dates carry the exact day in the markup', () => {
  assert.equal(shortDay('2027-01-04', '2026-12-30T12:00:00Z'), 'Mon 4 Jan 2027'); assert.equal(shortDay('2026-01-04', '2026-12-30T12:00:00Z'), 'Sun 4 Jan');
  assert.equal(shortDay('2026-12-31', '2026-12-30T12:00:00Z'), 'Tomorrow'); assert.equal(shortDay('2026-12-30', '2026-12-30T12:00:00Z'), 'Today'); assert.equal(shortDay('garbage', '2026-12-30T12:00:00Z'), 'Due date not recorded');
  assert.match(dueLine('2027-01-04', '2026-12-30T12:00:00Z'), /Due <time datetime="2027-01-04">Monday 4 Jan 2027<\/time>/);
});
