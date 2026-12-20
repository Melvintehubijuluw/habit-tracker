import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeRepeat, matchesDate, nextOccurrence, zonedTime } from '../public/schedule.js';

const AMS = 'Europe/Amsterdam';
const at = (iso) => new Date(iso).getTime();
const next = (repeat, from, time = '08:00', tz = AMS) => nextOccurrence({ time, tz, repeat }, at(from))?.toISOString() ?? null;

test('daily: later today, else tomorrow', () => {
  // 20 Dec 2026, winter time: Amsterdam = UTC+1
  assert.equal(next({ freq: 'daily' }, '2026-12-20T06:00:00Z'), '2026-12-20T07:00:00.000Z');
  assert.equal(next({ freq: 'daily' }, '2026-12-20T07:00:00Z'), '2026-12-21T07:00:00.000Z');
});

test('daily across the change to summer time', () => {
  // 29 Mar 2026: clocks go from 02:00 to 03:00, after that Amsterdam = UTC+2
  assert.equal(next({ freq: 'daily' }, '2026-03-28T08:00:00Z'), '2026-03-29T06:00:00.000Z');
});

test('time zone: 08:00 in New York', () => {
  assert.equal(next({ freq: 'daily' }, '2026-12-20T00:00:00Z', '08:00', 'America/New_York'), '2026-12-20T13:00:00.000Z');
});

test('weekly on Monday and Tuesday', () => {
  const repeat = { freq: 'weekly', days: [1, 2] };
  // Sun 20 Dec → Mon 21 Dec
  assert.equal(next(repeat, '2026-12-20T12:00:00Z'), '2026-12-21T07:00:00.000Z');
  // Mon 21 Dec after 08:00 → Tue 22 Dec
  assert.equal(next(repeat, '2026-12-21T09:00:00Z'), '2026-12-22T07:00:00.000Z');
  // Tue 22 Dec after 08:00 → Mon 28 Dec
  assert.equal(next(repeat, '2026-12-22T09:00:00Z'), '2026-12-28T07:00:00.000Z');
});

test('monthly on the 10th, 20th and 30th; February uses its last day', () => {
  const repeat = { freq: 'monthly', dates: [10, 20, 30] };
  assert.equal(next(repeat, '2026-12-20T08:00:00Z'), '2026-12-30T07:00:00.000Z');
  assert.equal(next(repeat, '2027-02-20T08:00:00Z'), '2027-02-28T07:00:00.000Z');
  assert.equal(next(repeat, '2027-02-28T08:00:00Z'), '2027-03-10T07:00:00.000Z');
  assert.ok(matchesDate(repeat, 2028, 2, 29)); // leap year
  assert.ok(!matchesDate(repeat, 2028, 2, 28));
});

test('monthly: the 29th, 30th and 31st go off only once on a short month\'s last day', () => {
  const repeat = { freq: 'monthly', dates: [29, 30, 31] };
  assert.equal(next(repeat, '2027-02-01T00:00:00Z'), '2027-02-28T07:00:00.000Z');
  // Summer time started on 28 Mar 2027, so 08:00 is 06:00 UTC again.
  assert.equal(next(repeat, '2027-02-28T08:00:00Z'), '2027-03-29T06:00:00.000Z');
});

test('every 4 weeks on Monday, counted from the start week', () => {
  // Start Wed 23 Dec 2026: that week's Monday (21 Dec) has passed, so the first is Mon 18 Jan 2027.
  const repeat = { freq: 'weeks', interval: 4, days: [1], start: '2026-12-23' };
  assert.equal(next(repeat, '2026-12-23T12:00:00Z'), '2027-01-18T07:00:00.000Z');
  assert.equal(next(repeat, '2027-01-18T08:00:00Z'), '2027-02-15T07:00:00.000Z');
  // Nothing before the start week
  assert.ok(!matchesDate(repeat, 2026, 11, 23));
});

test('every 2 weeks on Saturday and Sunday', () => {
  const repeat = { freq: 'weeks', interval: 2, days: [6, 7], start: '2026-12-21' };
  assert.equal(next(repeat, '2026-12-21T00:00:00Z'), '2026-12-26T07:00:00.000Z');
  assert.equal(next(repeat, '2026-12-26T08:00:00Z'), '2026-12-27T07:00:00.000Z');
  assert.equal(next(repeat, '2026-12-27T08:00:00Z'), '2027-01-09T07:00:00.000Z');
});

test('incomplete or broken reminders never go off', () => {
  assert.equal(next({ freq: 'weekly', days: [] }, '2026-12-20T00:00:00Z'), null);
  assert.equal(next({ freq: 'monthly', dates: [] }, '2026-12-20T00:00:00Z'), null);
  assert.equal(next({ freq: 'daily' }, '2026-12-20T00:00:00Z', '25:00'), null);
  assert.equal(next({ freq: 'nope' }, '2026-12-20T00:00:00Z'), null);
});

test('an unknown time zone falls back to UTC', () => {
  assert.equal(next({ freq: 'daily' }, '2026-12-20T00:00:00Z', '08:00', 'Mars/Base'), '2026-12-20T08:00:00.000Z');
});

test('zonedTime in a time that does not exist (summer time gap) still gives an instant', () => {
  const t = zonedTime(2026, 3, 29, 2, 30, AMS);
  assert.ok(Number.isFinite(t));
});

test('describeRepeat', () => {
  assert.equal(describeRepeat({ freq: 'daily' }), 'Every day');
  assert.equal(describeRepeat({ freq: 'weekly', days: [2, 1] }), 'Every week on Mon, Tue');
  assert.equal(describeRepeat({ freq: 'monthly', dates: [30, 10, 20] }), 'Every month on the 10th, 20th and 30th');
  assert.equal(describeRepeat({ freq: 'monthly', dates: [1, 2, 3, 11, 21, 22, 23] }), 'Every month on the 1st, 2nd, 3rd, 11th, 21st, 22nd and 23rd');
  assert.equal(describeRepeat({ freq: 'weeks', interval: 4, days: [1], start: '2026-12-21' }), 'Every 4 weeks on Mon');
});
