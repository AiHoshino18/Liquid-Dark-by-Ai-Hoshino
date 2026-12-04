package com.liquid.flacplayer;

import java.util.Arrays;

/**
 * v330 (owner: "make crossfade listen to the song, like Apple Music / Spotify, for every song, without any loading time").
 * Pure Java (no Android): tested on real audio in tests/java-probe-audioedges.py.
 *
 * What it does with a loudness envelope (one dBFS value per WIN_MS of decoded audio):
 *  - tail(): where the music of a song REALLY ends (silence after it is not music), and whether the song fades out by itself
 *    (then that fade-out is used as the crossfade instead of fading the song a second time);
 *  - head(): where the next song's music really starts (silence before it is skipped, at most HEAD_MAX_MS),
 *    and whether it starts softly (then it is not faded in again, so a quiet intro is not lost);
 *  - plan(): when the blend starts, how long it is, where the next song starts, which side is faded.
 *    Like Apple Music ("albums play without transitions"), the next track of the same album is never blended: it follows gaplessly.
 * Every threshold is relative to the song's own loudness, so quiet classical and loud rock are judged the same way.
 */
final class AudioEdges {
  private AudioEdges() {}

  static final int WIN_MS = 50;                 // one envelope value per 50 ms
  static final long TAIL_SCAN_MS = 40_000L;     // how much of a song's end is looked at
  static final long HEAD_SCAN_MS = 15_000L;     // how much of a song's start is looked at
  static final long HEAD_MAX_MS = 12_000L;      // never skip more than this at a song's start
  static final long PREROLL_MS = 60L;           // keep a little before the first sound (no clipped attack)
  static final float FLOOR_DB = -100f;

  /** RMS loudness per window, in dBFS, of interleaved 16-bit PCM (channels mixed). */
  static float[] envelope(short[] pcm, int n, int channels, int rate) {
    int frames = n / Math.max(1, channels), per = Math.max(1, rate * WIN_MS / 1000), w = (frames + per - 1) / per;
    float[] out = new float[w];
    for (int i = 0; i < w; i++) {
      int a = i * per, b = Math.min(frames, a + per); double s = 0; int c = 0;
      for (int f = a; f < b; f++) { double m = 0; for (int ch = 0; ch < channels; ch++) m += pcm[f * channels + ch]; m /= channels; s += m * m; c++; }
      out[i] = db(c == 0 ? 0 : Math.sqrt(s / c) / 32768.0);
    }
    return out;
  }
  static float db(double amp) { return amp <= 1e-5 ? FLOOR_DB : (float) Math.max(FLOOR_DB, 20 * Math.log10(amp)); }

  /** Streaming version for the decoder: feed samples, get the envelope. Keeps no audio, only one number per window. */
  static final class Meter {
    final int per; double sum; int cnt; float[] env = new float[1024]; int n;
    Meter(int rate) { per = Math.max(1, rate * WIN_MS / 1000); }
    /** one mono value in -1..1 */
    void add(double v) { sum += v * v; if (++cnt >= per) flush(); }
    void flush() { if (cnt == 0) return; if (n == env.length) env = Arrays.copyOf(env, n * 2); env[n++] = db(Math.sqrt(sum / cnt)); sum = 0; cnt = 0; }
    float[] result() { flush(); return Arrays.copyOf(env, n); }
  }

  static float pct(float[] v, int from, int to, double p) {
    from = Math.max(0, from); to = Math.min(v.length, to); if (to <= from) return FLOOR_DB;
    float[] s = Arrays.copyOfRange(v, from, to); Arrays.sort(s); return s[(int) Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))];
  }
  /** "silence" for this song: 35 dB under its loud parts, never louder than -45 dBFS, never quieter than -65 dBFS */
  static float silenceDb(float loud) { return Math.max(-65f, Math.min(-45f, loud - 35f)); }
  static float[] smooth(float[] v, int k) { float[] o = new float[v.length]; for (int i = 0; i < v.length; i++) { double s = 0; int c = 0; for (int j = Math.max(0, i - k); j <= Math.min(v.length - 1, i + k); j++) { s += v[j]; c++; } o[i] = (float) (s / c); } return o; }

  /** The end of a song. All times are measured BACK from the end of the file, so they stay right even when the decoder's clock drifts. */
  static final class Tail {
    long silenceMs;      // silence after the music (0 = the music runs to the very end)
    long fadeMs;         // length of the song's own fade-out before that (0 = it ends at full strength)
    boolean natural;     // the song fades out by itself
    boolean ok;
    @Override public String toString() { return "Tail{silence=" + silenceMs + " fade=" + fadeMs + " natural=" + natural + " ok=" + ok + "}"; }
  }
  static Tail tail(float[] env) {
    Tail t = new Tail(); int n = env.length; if (n < 20) return t;
    int bodyEnd = Math.max(n / 3, n - 10_000 / WIN_MS);   // the loud part of the song: everything but the last 10 s
    float loud = pct(env, 0, bodyEnd, 0.85), quiet = silenceDb(loud);
    if (loud < -55f) return t;                              // nearly silent material: no judgement
    int last = -1; for (int i = n - 1; i >= 0; i--) if (env[i] > quiet) { last = i; break; }
    if (last < 0) return t;
    t.silenceMs = (long) (n - 1 - last) * WIN_MS;
    float[] sm = smooth(env, 10);                           // ~1 s average: a beat or a short break is not a fade
    float body = pct(sm, 0, bodyEnd, 0.6);
    int start = last; while (start > 0 && sm[start] < body - 6f) start--;
    t.fadeMs = (long) (last - start) * WIN_MS;
    // a real fade-out goes DOWN: the second half of it is quieter than the first half
    if (t.fadeMs >= 2500) { int mid = (start + last) / 2; float a = avg(sm, start, mid), b = avg(sm, mid, last + 1); t.natural = b < a - 4f; }
    if (!t.natural) t.fadeMs = 0;
    t.ok = true; return t;
  }
  static float avg(float[] v, int a, int b) { double s = 0; int c = 0; for (int i = Math.max(0, a); i < Math.min(v.length, b); i++) { s += v[i]; c++; } return c == 0 ? FLOOR_DB : (float) (s / c); }

  /** The start of a song (times from the start of the file). */
  static final class Head {
    long startMs;        // where its music starts (silence before it is skipped)
    boolean soft;        // it starts quietly and builds up: no extra fade-in
    boolean ok;
    @Override public String toString() { return "Head{start=" + startMs + " soft=" + soft + " ok=" + ok + "}"; }
  }
  static Head head(float[] env) {
    Head h = new Head(); int n = env.length; if (n < 10) return h;
    float loud = pct(env, 0, n, 0.85), quiet = silenceDb(loud);
    if (loud < -55f) return h;
    int first = -1; for (int i = 0; i < n; i++) if (env[i] > quiet) { first = i; break; }
    if (first < 0) { h.ok = true; return h; }                       // nothing found in the first seconds: start at 0, no skip
    long s = Math.max(0, (long) first * WIN_MS - PREROLL_MS); h.startMs = s <= HEAD_MAX_MS ? s : 0;
    int a = (int) (h.startMs / WIN_MS); float opening = avg(env, a, a + 2000 / WIN_MS);
    h.soft = opening < loud - 12f;                                  // the first 2 s are much quieter than the song: a soft intro
    h.ok = true; return h;
  }

  /** What the player does. Times in ms of song time. */
  static final class Plan {
    boolean blend;       // false = no crossfade (plain gapless)
    long startAt;        // position in the current song where the blend starts
    long lengthMs;       // blend length
    long nextStart;      // where the next song starts
    boolean fadeOut, fadeIn;
    @Override public String toString() { return "Plan{blend=" + blend + " at=" + startAt + " len=" + lengthMs + " next=" + nextStart + " out=" + fadeOut + " in=" + fadeIn + "}"; }
  }
  /** t / h may be null or not ok (not analysed yet, or a file the phone can not decode): then the plain timing is used, never a wait. */
  static Plan plan(Tail t, Head h, long durMs, long settingMs, boolean albumNext) {
    Plan p = new Plan(); p.fadeOut = true; p.fadeIn = true;
    if (settingMs <= 0 || durMs <= 0) return p;
    if (albumNext) return p;                                         // albums play straight on, like Apple Music
    long end = durMs; long len = settingMs;
    if (t != null && t.ok) {
      end = Math.max(1000, durMs - t.silenceMs);                     // the music's real end
      if (t.natural) { len = Math.min(settingMs, Math.max(1500, t.fadeMs)); p.fadeOut = false; }   // its own fade-out does the fading
    }
    if (h != null && h.ok) { p.nextStart = h.startMs; p.fadeIn = !h.soft; }
    if (len > end / 2) len = end / 2;                                // a very short song is never mostly blended
    if (len < 500) return p;
    p.startAt = end - len; p.lengthMs = len; p.blend = p.startAt > 0 && p.startAt < durMs - 300;
    return p;
  }

  /** Gains for both songs at progress k (0..1). Equal power where a side is faded; a side that fades by itself (or starts softly) stays at full. */
  static float[] gains(Plan p, double k) {
    k = Math.max(0, Math.min(1, k));
    float out = p.fadeOut ? (float) Math.cos(k * Math.PI / 2) : (float) (k < 0.92 ? 1 : Math.max(0, (1 - k) / 0.08));   // even a self-fading song is closed smoothly at the very end
    float in = p.fadeIn ? (float) Math.sin(k * Math.PI / 2) : 1f;
    return new float[] { out, in };
  }
}
