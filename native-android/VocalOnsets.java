package com.liquid.flacplayer;

import java.util.Arrays;

/**
 * v402 Perfect sync for the Apple-style word fade-in (owner: "an option which is perfectly in sync, so the lyrics fade in at the correct time:
 * when 'let's go' comes out of the speakers, the word fades in exactly on 'let's go'").
 * Pure Java (no Android): tested on songs with a voice at known times in tests/java-probe-vocal.py.
 *
 * Most lyric files only say when a LINE starts. To know when each WORD starts, the song itself is listened to: this turns the decoded audio into
 * two numbers per 10 ms, which the app (src/lrc.js voiceWords) lines the words of each line up with:
 *  - onset: how sharply a new sound starts in any of four voice bands (200 - 4000 Hz, the middle of the stereo picture, where the singer is),
 *    so a new word is caught even when it follows the last one without a pause; sounds that start in the very high band at the same moment
 *    (snare, hi-hats, claps) are counted down, and the kick and bass are filtered out;
 *  - level: how loud the voice band is (0 = the song's quiet parts, 255 = its loud parts), to see where a line's singing ends.
 * Keeps no audio: a 4-minute song gives 2 x 24 000 bytes.
 */
final class VocalOnsets {
  private VocalOnsets() {}
  static final int HOP_MS = 10;

  /** A second-order filter (RBJ cookbook). */
  static final class Biq {
    final double b0, b1, b2, a1, a2; double z1, z2;
    Biq(double b0, double b1, double b2, double a0, double a1, double a2) { this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0; this.a1 = a1 / a0; this.a2 = a2 / a0; }
    static Biq hp(int rate, double f, double q) { double w = 2 * Math.PI * Math.min(f, rate * .45) / rate, c = Math.cos(w), al = Math.sin(w) / (2 * q); return new Biq((1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + al, -2 * c, 1 - al); }
    static Biq lp(int rate, double f, double q) { double w = 2 * Math.PI * Math.min(f, rate * .45) / rate, c = Math.cos(w), al = Math.sin(w) / (2 * q); return new Biq((1 - c) / 2, 1 - c, (1 - c) / 2, 1 + al, -2 * c, 1 - al); }
    double f(double x) { double y = b0 * x + z1; z1 = b1 * x - a1 * y + z2; z2 = b2 * x - a2 * y; return y; }
  }

  /** Streaming: feed the song's mono middle (L + R) / 2 sample by sample, in -1..1, at its own sample rate. */
  static final class Analyzer {
    static final double[][] BANDS = { { 200, 450 }, { 450, 1000 }, { 1000, 2200 }, { 2200, 4000 } };
    final int per, nb = BANDS.length; final Biq[][] bp = new Biq[nb][4]; final Biq x1, x2; final double[] acc = new double[nb]; double sh; int cnt, n;
    float[][] lb = new float[nb][4096]; float[] lh = new float[4096];
    Analyzer(int rate) {
      per = Math.max(1, rate * HOP_MS / 1000);
      for (int b = 0; b < nb; b++) { bp[b][0] = Biq.hp(rate, BANDS[b][0], .707); bp[b][1] = Biq.hp(rate, BANDS[b][0], .707); bp[b][2] = Biq.lp(rate, BANDS[b][1], .707); bp[b][3] = Biq.lp(rate, BANDS[b][1], .707); }
      x1 = Biq.hp(rate, 6000, .707); x2 = Biq.hp(rate, 6000, .707);   // the very high band (cymbals, snare and hat noise)
    }
    void add(double x) {
      for (int b = 0; b < nb; b++) { double v = bp[b][3].f(bp[b][2].f(bp[b][1].f(bp[b][0].f(x)))); acc[b] += v * v; }
      double h = x2.f(x1.f(x)); sh += h * h;
      if (++cnt >= per) flush();
    }
    void flush() {
      if (cnt == 0) return;
      if (n == lh.length) { for (int b = 0; b < nb; b++) lb[b] = Arrays.copyOf(lb[b], n * 2); lh = Arrays.copyOf(lh, n * 2); }
      for (int b = 0; b < nb; b++) { lb[b][n] = (float) (10 * Math.log10(acc[b] / cnt + 1e-11)); acc[b] = 0; }
      lh[n] = (float) (10 * Math.log10(sh / cnt + 1e-11)); sh = 0; cnt = 0; n++;
    }
    /** [onset 0..255 x n, level 0..255 x n] */
    byte[] result() { flush(); float[][] b = new float[nb][]; for (int k = 0; k < nb; k++) b[k] = Arrays.copyOf(lb[k], n); return encode(b, Arrays.copyOf(lh, n)); }
  }

  static float pct(float[] v, double p) { if (v.length == 0) return 0; float[] s = v.clone(); Arrays.sort(s); return s[(int) Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))]; }

  static float[] smooth3(float[] v) { int n = v.length; float[] o = new float[n]; for (int i = 0; i < n; i++) o[i] = (v[Math.max(0, i - 1)] + 2 * v[i] + v[Math.min(n - 1, i + 1)]) / 4; return o; }
  static float minPrev(float[] v, int i, int k) { float m = Float.MAX_VALUE; for (int j = Math.max(0, i - k); j < i; j++) m = Math.min(m, v[j]); return m == Float.MAX_VALUE ? v[i] : m; }
  static final float PH = .5f;   // how much a sound starting in the very high band at the same moment counts against it (fitted in tests/java-probe-vocal.py)

  /** dB levels per 10 ms of the four voice bands (lb) and the very high band (lh) -> bytes: onset strengths, then voice levels. */
  static byte[] encode(float[][] lb, float[] lh) {
    int nb = lb.length, n = lh.length; float[][] s = new float[nb][]; for (int b = 0; b < nb; b++) s[b] = smooth3(lb[b]); float[] sh = smooth3(lh);
    float[] lv = new float[n], on = new float[n];
    for (int i = 0; i < n; i++) { double e = 0; for (int b = 0; b < nb; b++) e += Math.pow(10, s[b][i] / 10); lv[i] = (float) (10 * Math.log10(e + 1e-11)); }
    float floor = pct(lv, .2f) + 3;
    for (int i = 0; i < n; i++) {
      float flux = 0; for (int b = 0; b < nb; b++) flux += Math.max(0, s[b][i] - minPrev(s[b], i, 3));   // a new sound starts in any part of the voice range
      float dh = Math.max(0, sh[i] - minPrev(sh, i, 3));
      float o = flux / nb - PH * dh;   // a drum hits the high band at the same moment; a voice mostly does not
      if (lv[i] < floor) o *= .3f;
      on[i] = Math.max(0, o);
    }
    for (int i = 0; i < n; i++) { boolean peak = on[i] > 0 && (i == 0 || on[i] >= on[i - 1]) && (i == n - 1 || on[i] > on[i + 1]); if (!peak) on[i] *= .6f; }
    float top = Math.max(1e-3f, pct(on, .995)), lo = pct(lv, .15), hi = Math.max(lo + 6, pct(lv, .97));
    byte[] out = new byte[2 * n];
    for (int i = 0; i < n; i++) {
      out[i] = (byte) Math.round(Math.max(0, Math.min(255, on[i] / top * 255)));
      out[n + i] = (byte) Math.round(Math.max(0, Math.min(255, (lv[i] - lo) / (hi - lo) * 255)));
    }
    return out;
  }
}
