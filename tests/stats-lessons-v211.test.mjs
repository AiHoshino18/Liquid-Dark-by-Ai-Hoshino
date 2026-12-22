// The music stats, checked again with what Liquid Notch taught: numbers from real data only, every name fits, the phone's own clock style.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { daysElapsed, pctLabel, pctChange, rangeOf } from '../src/listenstats.js';
const L = readFileSync(new URL('../src/lstats.js', import.meta.url), 'utf8');
const C = readFileSync(new URL('../src/styles/app.css', import.meta.url), 'utf8');
const W = readFileSync(new URL('../native-android/StatsWidgets.java', import.meta.url), 'utf8');

test('daily average: Tuesday 00:30 is the 2nd day of the week (it used to count 1, so the average came out twice as high)', () => {
  const tue = new Date(2026, 11, 22, 0, 30).getTime(), w = rangeOf('weekly', tue);
  assert.equal(daysElapsed(w.from, w.to, tue), 2);
  assert.equal(daysElapsed(w.from, w.to, new Date(2026, 11, 21, 0, 5).getTime()), 1);   // Monday just after midnight
  assert.equal(daysElapsed(w.from, w.to, new Date(2026, 11, 27, 23, 59).getTime()), 7);   // Sunday night
  assert.equal(daysElapsed(w.from, w.to, new Date(2027, 0, 9).getTime()), 7);   // a past week: all 7 days
  const m = rangeOf('monthly', new Date(2026, 1, 10).getTime());
  assert.equal(daysElapsed(m.from, m.to, new Date(2026, 1, 1, 0, 10).getTime()), 1);
  assert.equal(daysElapsed(m.from, m.to, new Date(2026, 5, 1).getTime()), 28);   // February 2026, finished
  assert.match(L, /daysElapsed\(r\.from, r\.to\)/); assert.doesNotMatch(L, /- 36e5\) \/ 864e5/);
});

test('the change against last period is never a giant number', () => {
  assert.equal(pctLabel(pctChange(120, 100)), '▲ 20%');
  assert.equal(pctLabel(pctChange(40, 100)), '▼ 60%');
  assert.equal(pctLabel(pctChange(3600000, 10000)), '▲ 999%+');
  assert.equal(pctLabel(null), null);
  assert.match(L, /pctLabel\(p\)/);
});

test('long song, artist and album names fit their cards (two lines, then cut), also names without spaces', () => {
  assert.match(C, /\.lstop b\{[^}]*-webkit-line-clamp:2[^}]*overflow-wrap:anywhere/);
  assert.match(C, /\.lshlc b\{[^}]*-webkit-line-clamp:2[^}]*overflow-wrap:anywhere/);
  assert.match(C, /\.lshl2 b\{[^}]*overflow-wrap:anywhere/);
});

test('widgets: all-time hours fit the tile, the hour chart follows the phone clock (12 or 24 hour)', () => {
  assert.match(W, /if \(m \/ 60 >= 100\) return \(m \/ 60\) \+ "h";/);
  assert.match(W, /is24HourFormat\(c\)/);
  assert.match(W, /hourLabel\(i, h24\)/);
  assert.match(W, /\(h < 12 \? "a" : "p"\)/);
});
