package com.liquid.flacplayer;

import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * v324 (owner: volume levelling, crossfade): pure maths, no Android, tested on a computer (tests/java-probe-audiofx.py).
 * ReplayGain is read from whatever tag text the player hands over (Vorbis comments in FLAC / OGG, ID3 TXXX frames in MP3, Opus R128 gains):
 * the entries' text is searched for the key, so it does not depend on one tag class.
 */
final class AudioFxMath {
  private AudioFxMath() {}

  private static final Pattern NUM = Pattern.compile("([+-]?\\d+(?:[.,]\\d+)?)\\s*(?:db)?", Pattern.CASE_INSENSITIVE);
  private static final Pattern INT = Pattern.compile("([+-]?\\d+)");

  /** The gain in dB found after `key` in `text` (e.g. "VC: REPLAYGAIN_TRACK_GAIN=-6.20 dB"), or NaN. */
  static double gainAfter(String text, String key) {
    if (text == null) return Double.NaN;
    String low = text.toLowerCase(Locale.ROOT); int i = low.indexOf(key.toLowerCase(Locale.ROOT)); if (i < 0) return Double.NaN;
    Matcher m = NUM.matcher(text); if (!m.find(i + key.length())) return Double.NaN;
    if (m.start() - (i + key.length()) > 40) return Double.NaN;   // the number must belong to this key
    try { double g = Double.parseDouble(m.group(1).replace(',', '.')); return Math.abs(g) <= 60 ? g : Double.NaN; } catch (NumberFormatException e) { return Double.NaN; }
  }
  /** Opus R128_TRACK_GAIN / R128_ALBUM_GAIN: a Q7.8 integer relative to -23 LUFS; +5 dB puts it on the ReplayGain (-18 LUFS) scale. */
  static double r128After(String text, String key) {
    if (text == null) return Double.NaN;
    String low = text.toLowerCase(Locale.ROOT); int i = low.indexOf(key.toLowerCase(Locale.ROOT)); if (i < 0) return Double.NaN;
    Matcher m = INT.matcher(text); if (!m.find(i + key.length()) || m.start() - (i + key.length()) > 12) return Double.NaN;
    try { int q = Integer.parseInt(m.group(1)); return q / 256.0 + 5.0; } catch (NumberFormatException e) { return Double.NaN; }
  }
  /** Picks the gain for the mode ("track" / "album"); album falls back to track and the other way round. NaN = the song has no gain. */
  static double pick(String allText, String mode) {
    double t = gainAfter(allText, "replaygain_track_gain"), a = gainAfter(allText, "replaygain_album_gain");
    if (Double.isNaN(t)) t = r128After(allText, "r128_track_gain");
    if (Double.isNaN(a)) a = r128After(allText, "r128_album_gain");
    if ("album".equals(mode)) return Double.isNaN(a) ? t : a;
    if ("track".equals(mode)) return Double.isNaN(t) ? a : t;
    return Double.NaN;
  }
  /** Linear volume for a gain + pre-amp, never above 1 (no clipping): loud songs are turned down, quiet ones stay as they are. */
  static float factor(double gainDb, double preDb) {
    if (Double.isNaN(gainDb)) return 1f;
    return (float) Math.min(1.0, Math.pow(10.0, (gainDb + preDb) / 20.0));
  }
  /** Equal-power crossfade: k = 0..1 through the fade -> { outgoing volume, incoming volume }. */
  static float[] xf(double k) { k = Math.max(0, Math.min(1, k)); return new float[] { (float) Math.cos(k * Math.PI / 2), (float) Math.sin(k * Math.PI / 2) }; }
  /** Crossfade only when the song is long enough (both songs at least 2 x the fade) and there is a next song to blend into. */
  static boolean canCrossfade(long fadeMs, long durMs, long nextDurMs, boolean hasNext, boolean repeatOne) {
    return fadeMs > 0 && hasNext && !repeatOne && durMs > 2 * fadeMs && (nextDurMs <= 0 || nextDurMs > 2 * fadeMs);
  }
}
