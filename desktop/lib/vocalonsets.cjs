'use strict';
/* Liquid Dark for Windows: Perfect sync's "listening". A line-by-line port of native-android/VocalOnsets.java (same filters, bands, constants and output),
 * so the lyrics alignment in src/lrc.js (fitted on the Java numbers) gets the same input on a PC. Fed the song's mono middle (L + R) / 2 in -1..1.
 * Output: Uint8Array [n onset strengths 0..255, then n voice levels 0..255], one value per 10 ms. tests/desktop-audio.test.mjs compares it with the Java class. */
const HOP_MS = 10, PH = 0.5, BANDS = [[200, 450], [450, 1000], [1000, 2200], [2200, 4000]];
function biq(b0, b1, b2, a0, a1, a2) { const o = { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0, z1: 0, z2: 0 }; return o; }
function hp(rate, f, q) { const w = 2 * Math.PI * Math.min(f, rate * 0.45) / rate, c = Math.cos(w), al = Math.sin(w) / (2 * q); return biq((1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + al, -2 * c, 1 - al); }
function lp(rate, f, q) { const w = 2 * Math.PI * Math.min(f, rate * 0.45) / rate, c = Math.cos(w), al = Math.sin(w) / (2 * q); return biq((1 - c) / 2, 1 - c, (1 - c) / 2, 1 + al, -2 * c, 1 - al); }
const run = (q, x) => { const y = q.b0 * x + q.z1; q.z1 = q.b1 * x - q.a1 * y + q.z2; q.z2 = q.b2 * x - q.a2 * y; return y; };
const f32 = x => Math.fround(x);

function analyze(mono, rate) {
  const per = Math.max(1, Math.floor(rate * HOP_MS / 1000)), nb = BANDS.length;
  const bp = BANDS.map(([a, b]) => [hp(rate, a, 0.707), hp(rate, a, 0.707), lp(rate, b, 0.707), lp(rate, b, 0.707)]), x1 = hp(rate, 6000, 0.707), x2 = hp(rate, 6000, 0.707);
  const cap = Math.ceil(mono.length / per) + 1, lb = BANDS.map(() => new Float32Array(cap)), lh = new Float32Array(cap), acc = new Float64Array(nb);
  let sh = 0, cnt = 0, n = 0;
  const flush = () => { if (!cnt) return; for (let b = 0; b < nb; b++) { lb[b][n] = f32(10 * Math.log10(acc[b] / cnt + 1e-11)); acc[b] = 0; } lh[n] = f32(10 * Math.log10(sh / cnt + 1e-11)); sh = 0; cnt = 0; n++; };
  for (let i = 0; i < mono.length; i++) {
    const x = mono[i];
    for (let b = 0; b < nb; b++) { const q = bp[b], v = run(q[3], run(q[2], run(q[1], run(q[0], x)))); acc[b] += v * v; }
    const h = run(x2, run(x1, x)); sh += h * h;
    if (++cnt >= per) flush();
  }
  flush();
  return encode(lb.map(a => a.slice(0, n)), lh.slice(0, n));
}
function pct(v, p) { if (!v.length) return 0; const s = Float32Array.from(v).sort(); return s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))]; }
function smooth3(v) { const n = v.length, o = new Float32Array(n); for (let i = 0; i < n; i++) o[i] = f32((v[Math.max(0, i - 1)] + 2 * v[i] + v[Math.min(n - 1, i + 1)]) / 4); return o; }
function minPrev(v, i, k) { let m = Infinity; for (let j = Math.max(0, i - k); j < i; j++) m = Math.min(m, v[j]); return m === Infinity ? v[i] : m; }
function encode(lb, lh) {
  const nb = lb.length, n = lh.length, s = lb.map(smooth3), sh = smooth3(lh), lv = new Float32Array(n), on = new Float32Array(n);
  for (let i = 0; i < n; i++) { let e = 0; for (let b = 0; b < nb; b++) e += Math.pow(10, s[b][i] / 10); lv[i] = f32(10 * Math.log10(e + 1e-11)); }
  const floor = pct(lv, 0.2) + 3;
  for (let i = 0; i < n; i++) {
    let flux = 0; for (let b = 0; b < nb; b++) flux += Math.max(0, s[b][i] - minPrev(s[b], i, 3));
    const dh = Math.max(0, sh[i] - minPrev(sh, i, 3));
    let o = flux / nb - PH * dh;
    if (lv[i] < floor) o *= 0.3;
    on[i] = Math.max(0, o);
  }
  for (let i = 0; i < n; i++) { const peak = on[i] > 0 && (i === 0 || on[i] >= on[i - 1]) && (i === n - 1 || on[i] > on[i + 1]); if (!peak) on[i] = f32(on[i] * 0.6); }
  const top = Math.max(1e-3, pct(on, 0.995)), lo = pct(lv, 0.15), hi = Math.max(lo + 6, pct(lv, 0.97)), out = new Uint8Array(2 * n);
  for (let i = 0; i < n; i++) { out[i] = Math.round(Math.max(0, Math.min(255, on[i] / top * 255))); out[n + i] = Math.round(Math.max(0, Math.min(255, (lv[i] - lo) / (hi - lo) * 255))); }
  return out;
}
module.exports = { HOP_MS, analyze };
