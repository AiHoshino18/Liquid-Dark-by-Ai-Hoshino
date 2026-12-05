// v385 (owner): Liquid Dark Wrapped: an animated story like Spotify Wrapped / Apple Music Replay, for a day, a week, a month, a year, all time and custom dates.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { aggregate } from '../src/listenstats.js';
import { wrappedModel, PALETTES } from '../src/wrapped.js';
const rd = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');

const SONGS = Array.from({ length: 10 }, (_, i) => ({ id: 's' + i, title: 'Song ' + i, artist: 'Artist ' + (i % 4), album: 'Album ' + (i % 3), genre: ['R&B', 'Pop', 'Soul'][i % 3] }));
const meta = (genres = true) => g => { const s = SONGS.find(x => x.id === g.i); return { id: s.id, title: s.title, artists: [s.artist], albumKey: 'al' + s.album, album: s.album, genres: genres ? [s.genre] : [] }; };
const T0 = new Date(2026, 10, 1).getTime();   // 1 Nov 2026
function segs() {   // 30 days, song i played (10 - i) times a day at 20:00
  const out = []; let n = 0;
  for (let d = 0; d < 30; d++) for (let i = 0; i < 10; i++) for (let k = 0; k < 10 - i; k++) { if ((d + i) % 3 === 0 && i > 2) continue; out.push({ i: 's' + i, t: '', a: '', s: T0 + d * 864e5 + 20 * 36e5 + (i * 10 + k) * 200000, d: 180000, f: 1, q: 1, sid: 'd' + d, pid: 'p' + n++ }); }
  return out;
}
const kinds = M => M.slides.map(s => s.k);

test('v385 Wrapped: a month has every story slide, built only from real numbers', () => {
  const A = aggregate(segs(), T0, T0 + 30 * 864e5, meta());
  const M = wrappedModel(A, { label: 'November 2026', period: 'monthly', cover: () => ({ url: '', g: 'red' }), seen: { songs: new Set(['s0', 's1']), artists: new Set(['Artist 0']) }, streak: { current: 0, best: 30 }, from: T0, to: T0 + 30 * 864e5 });
  assert.deepEqual(kinds(M), ['intro', 'minutes', 'milestones', 'rhythm', 'quiz', 'topsong', 'topsongs', 'topartist', 'sprint', 'topalbum', 'albumflow', 'genre', 'clock', 'days', 'obsession', 'discover', 'persona', 'summary']);
  const ml = M.slides.find(s => s.k === 'milestones').list; assert.ok(ml.length >= 2 && ml.every((m, i) => !i || (m.mins > ml[i - 1].mins && m.t >= ml[i - 1].t)), 'milestones in order, on the real days');
  const rh = M.slides.find(s => s.k === 'rhythm'); assert.equal(rh.unit, 'day'); assert.equal(rh.bars.length, 30); assert.equal(rh.bars.reduce((a, b) => a + b.ms, 0), A.totalMs, 'the bars add up to the total');
  const g = k => M.slides.find(s => s.k === k);
  assert.equal(g('minutes').mins, Math.round(A.totalMs / 60000)); assert.equal(g('minutes').plays, A.plays);
  assert.equal(g('topsong').id, 's0'); assert.equal(g('topsong').plays, A.songs.get('s0').plays);
  const q = g('quiz'); assert.equal(q.opts.length, 4); assert.equal(new Set(q.opts.map(o => o.id)).size, 4, 'four different songs'); assert.ok(q.opts.some(o => o.id === q.answer) && q.answer === 's0');
  assert.deepEqual(g('topsongs').list.map(e => e.id), ['s0', 's1', 's2', 's3', 's4']);
  assert.equal(g('sprint').list[0].w, 100); assert.ok(g('sprint').list.every((a, i, l) => !i || a.w <= l[i - 1].w), 'the race is in order');
  assert.equal(g('days').span, 30); assert.equal(g('days').dots.length, 30); assert.equal(g('days').active, 30);
  assert.equal(g('discover').songs, 8, 'songs not heard before the month'); assert.equal(g('clock').hours.length, 24); assert.equal(g('clock').bh, 20);
  assert.ok(M.slides.every(s => s.ms >= 4000), 'every slide has time to play its animation');
});
test('v385 Wrapped (Replay-style): a wall of covers when there are 4+ different covers; months for a year, years for a long all time', async () => {
  const { rhythmOf } = await import('../src/wrapped.js');
  const A = aggregate(segs(), T0, T0 + 30 * 864e5, meta());
  const W = wrappedModel(A, { label: 'x', period: 'monthly', cover: (k, e) => ({ url: '', g: 'g-' + k + e.id }) });
  assert.equal(W.slides[1].k, 'wall'); assert.ok(W.slides[1].covs.length >= 10);
  const y = new Date(2026, 0, 1).getTime(), Y = rhythmOf(A, 'yearly', y, new Date(2027, 0, 1).getTime()); assert.equal(Y.unit, 'month'); assert.equal(Y.bars.length, 12); assert.equal(Y.peak, 10, 'November');
  const old = [{ i: 's0', t: '', a: '', s: new Date(2021, 5, 1, 20).getTime(), d: 600000, f: 1, q: 1, sid: 'o', pid: 'o1' }, ...segs()];
  const O = rhythmOf(aggregate(old, 0, T0 + 40 * 864e5, meta()), 'overall', 0, 0); assert.equal(O.unit, 'year'); assert.deepEqual(O.bars.map(b => b.l), ['2021', '2022', '2023', '2024', '2025', '2026']);
  assert.equal(rhythmOf(A, 'daily', T0, T0 + 864e5), null);
});
test('v385 Wrapped: a day has no "your days" slide; all time has no calendar; no genres = no genre slide; no listening = a quiet slide', () => {
  const A = aggregate(segs(), T0, T0 + 864e5, meta(false));
  const D = wrappedModel(A, { label: 'Today', period: 'daily' });
  assert.ok(!kinds(D).includes('days') && !kinds(D).includes('genre') && !kinds(D).includes('discover'), kinds(D).join());
  const O = wrappedModel(aggregate(segs(), 0, T0 + 40 * 864e5, meta()), { label: 'All time', period: 'overall' });
  assert.deepEqual(O.slides.find(s => s.k === 'days').dots, []);
  const E = wrappedModel(aggregate([], 0, 1, meta()), { label: 'Today', period: 'daily' });
  assert.ok(E.empty); assert.deepEqual(kinds(E), ['intro', 'empty']);
  assert.ok(PALETTES.length >= 5 && PALETTES.every(p => p.length === 4));
});
test('v385 Wrapped: its page is inside Listening Stats (Stats lit), a banner opens it, the Snapshot stays separate, Back closes the story', () => {
  const M = rd('src/main.js'), L = rd('src/lstats.js'), W = rd('src/wrapped.js'), C = rd('src/styles/wrapped.css');
  assert.match(M, /const LS_PAGES = \['lstats', 'lall', 'ldetail', 'lwrap'\];/);
  assert.match(M, /import '\.\/styles\/wrapped\.css';/);
  assert.match(M, /if \(lsx && lsx\.wrapOpen && lsx\.wrapOpen\(\)\) \{ lsx\.wrapClose\(\); return true; \}/);
  assert.match(L, /screens: \{ lstats: screenLStats, lall: screenAll, ldetail: screenDetail, lwrap: screenWrap \}/);
  assert.match(L, /\$\{wrapBanner\(ov \? 'overall' : S\.period/); assert.match(L, /<button class="lssnap" data-act="ls-snap">/, 'the Snapshot button stays');
  assert.match(L, /const WP = \[\['daily', 'Day'\], \['weekly', 'Week'\], \['monthly', 'Month'\], \['yearly', 'Year'\], \['overall', 'Overall'\], \['custom', 'Custom timeline'\]\];/);
  assert.match(W, /export function playWrapped\(host, M, opts = \{\}\)/);
  for (const k of ['wrDrop', 'wrRoll', 'wrFlipIn', 'wrRun', 'wrBubIn', 'wrSweep', 'wrFall', 'wrMorph', 'wrCardIn']) assert.match(C, new RegExp('@keyframes ' + k + '\\{'), k);
  assert.match(C, /@property --c1/);
});

test('v386 Wrapped covers: Original covers or My pictures & GIFs (its own choice, lf.wrapown), own art first with the original as the fallback', () => {
  const L = rd('src/lstats.js');
  assert.match(L, /const wrapOwn = \(\) => \{ try \{ return localStorage\.getItem\('lf\.wrapown'\) === '1'; \}/);
  assert.match(L, /if \(wrapOwn\(\) && D\.ownCover\) \{ let own = ''; try \{ own = D\.ownCover\(kind, e\) \|\| ''; \} catch \{ own = ''; \} if \(own\) return \{ url: own, g: '', own: true \}; \}/);
  assert.match(L, /data-act="wr-cov" data-v="orig"[^>]*>Original covers<\/button><button[^>]*data-act="wr-cov" data-v="own"[^>]*>My pictures &amp; GIFs<\/button>/);
  assert.match(L, /case 'wr-cov': try \{ localStorage\.setItem\('lf\.wrapown', d\.v === 'own' \? '1' : '0'\); \}/);
});
