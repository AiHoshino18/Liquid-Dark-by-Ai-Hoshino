package com.liquid.flacplayer;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * v324 (owner: tag editing, "also write into the file"): rewrites the title / artist / album / album artist / genre / year / track number tags of a
 * FLAC or MP3 file. Pure java.io (no Android), so it is tested on a computer (tests/java-probe-tagwriter.py).
 * The new file is written to `out`: the caller writes it to a temp file first and only then replaces the song, so a failure never leaves half a song.
 * Everything else in the file is kept byte for byte: the audio, the cover picture, other tags (lyrics, ReplayGain, comments ...).
 * Keys in `tags`: title, artist, album, albumArtist, genre, year, track. A key that is present with "" removes that tag; a missing key leaves it alone.
 */
final class TagWriter {
  /** v382 (owner: "we can add empty embedded lyrics too"): the "lyrics" value that means "write an EMPTY lyrics tag" (not: remove the lyrics) */
  static final String EMPTY_LYRICS = "\u0001liquid-empty-lyrics";

  private TagWriter() {}

  static final class Unsupported extends IOException { Unsupported(String m) { super(m); } }

  private static final String[][] VORBIS = { { "title", "TITLE" }, { "artist", "ARTIST" }, { "album", "ALBUM" }, { "albumArtist", "ALBUMARTIST" }, { "genre", "GENRE" }, { "year", "DATE" }, { "track", "TRACKNUMBER" },
    { "composer", "COMPOSER" }, { "lyricist", "LYRICIST" }, { "disc", "DISCNUMBER" }, { "comment", "COMMENT" }, { "label", "LABEL" } };   // v347: + label   // v345: + composer, lyricist, disc, comment

  /** v339: what kind of file this is, by its first bytes (never by the name): "flac", "mp3" (= an ID3v2 tag at the start: MP3, and raw ADTS .aac),
   *  "mp4" (.m4a / .mp4: AAC and ALAC), "ogg" (Opus, Vorbis), or "" when the app can not write into it. */
  static String sniff(byte[] h, String name) {
    String n = name == null ? "" : name.toLowerCase(java.util.Locale.ROOT);
    if (h.length >= 4 && h[0] == 'f' && h[1] == 'L' && h[2] == 'a' && h[3] == 'C') return "flac";
    if (h.length >= 4 && h[0] == 'O' && h[1] == 'g' && h[2] == 'g' && h[3] == 'S') return "ogg";
    if (h.length >= 8 && h[4] == 'f' && h[5] == 't' && h[6] == 'y' && h[7] == 'p') return "mp4";
    if (h.length >= 12 && h[0] == 'R' && h[1] == 'I' && h[2] == 'F' && h[3] == 'F' && h[8] == 'W' && h[9] == 'A' && h[10] == 'V' && h[11] == 'E') return "wav";   // v357: WAV (RIFF): tags in an "id3 " chunk + LIST INFO
    boolean id3 = h.length >= 3 && h[0] == 'I' && h[1] == 'D' && h[2] == '3', sync = h.length >= 2 && (h[0] & 0xFF) == 0xFF && (h[1] & 0xE0) == 0xE0;
    if ((id3 || sync) && !n.endsWith(".flac") && !n.endsWith(".ogg") && !n.endsWith(".opus") && !n.endsWith(".m4a") && !n.endsWith(".wav")) return "mp3";
    return "";
  }

  /** kind: "flac", "mp3", "mp4" or "ogg" (see sniff). Returns true when the audio MOVED inside the file (the new tags did not fit into the old space);
   *  false = the audio is at the same place, byte for byte (the tags were fitted into the old padding, or they are at the end of the file). */
  static boolean rewrite(InputStream in, OutputStream out, String kind, Map<String, String> tags) throws IOException { return rewrite(in, out, kind, tags, null); }
  /** v347: cover = the new front cover INSIDE the file (null = leave the pictures alone; an empty one = remove the front cover) */
  static boolean rewrite(InputStream in, OutputStream out, String kind, Map<String, String> tags, Pic cover) throws IOException {
    if (cover != null && cover.data.length > 0 && imageMime(cover.data).isEmpty()) throw new Unsupported("the cover must be a JPEG or PNG picture");
    if (cover != null && cover.data.length > (12 << 20)) throw new Unsupported("the cover picture is too big (12 MB at most)");
    if ("flac".equals(kind)) return flac(new DataInputStream(in), out, tags, cover);
    if ("mp3".equals(kind)) return mp3(new DataInputStream(in), out, tags, cover);
    if ("mp4".equals(kind)) return mp4(new DataInputStream(in), out, tags, cover);
    if ("ogg".equals(kind)) return ogg(new DataInputStream(in), out, tags, cover);
    if ("wav".equals(kind)) return wav(new DataInputStream(in), out, tags, cover);
    throw new Unsupported("the app can not write into this kind of file");
  }

  /* ---------------- FLAC: replace the VORBIS_COMMENT block, keep every other block, add 4 KB of padding ---------------- */
  private static boolean flac(DataInputStream in, OutputStream out, Map<String, String> tags, Pic cover) throws IOException {
    byte[] magic = new byte[4]; in.readFully(magic);
    if (magic[0] != 'f' || magic[1] != 'L' || magic[2] != 'a' || magic[3] != 'C') throw new Unsupported("this is not a FLAC file");
    List<byte[]> keep = new ArrayList<>(); List<Integer> keepType = new ArrayList<>();
    String vendor = "Liquid Dark"; List<String> comments = new ArrayList<>();
    boolean last = false; int guard = 0; long oldLen = 4;
    while (!last) {
      if (++guard > 4096) throw new Unsupported("too many FLAC blocks");
      int h = in.readUnsignedByte(); last = (h & 0x80) != 0; int type = h & 0x7F;
      int len = (in.readUnsignedByte() << 16) | (in.readUnsignedByte() << 8) | in.readUnsignedByte();
      byte[] body = new byte[len]; in.readFully(body); oldLen += 4 + len;
      if (type == 4) { String[] v = readVorbis(body, comments); if (v != null) vendor = v[0]; }
      else if (type == 1) { /* old padding: dropped, new padding is added */ }
      else if (type == 127) throw new Unsupported("broken FLAC header");
      else if (type == 6 && cover != null && isFrontPic(body)) { /* v347: the old front cover is replaced */ }
      else { keep.add(body); keepType.add(type); }
    }
    if (cover != null && cover.data.length > 0) { int at = 1; keep.add(at, flacPictureBody(cover)); keepType.add(at, 6); }   // v347: the new cover right after STREAMINFO (players take the first)
    if (keep.isEmpty() || keepType.get(0) != 0) throw new Unsupported("FLAC file without STREAMINFO");
    applyVorbis(comments, tags, null);
    byte[] vc = writeVorbis(vendor, comments);
    long need = 4 + 4 + keep.get(0).length + 4 + vc.length + 4; for (int i = 1; i < keep.size(); i++) need += 4 + keep.get(i).length;   // without padding, + the padding block's own header
    boolean moved = need > oldLen || oldLen - need > 0xFFFFFF;
    int pad = moved ? 4096 : (int) (oldLen - need);   // v339: fitted into the old space, so the audio stays exactly where it was
    out.write(magic);
    // STREAMINFO first, then the comments, then the other kept blocks (pictures, seek table, ...), padding last
    writeBlock(out, keepType.get(0), keep.get(0), false);
    writeBlock(out, 4, vc, false);
    for (int i = 1; i < keep.size(); i++) writeBlock(out, keepType.get(i), keep.get(i), false);
    writeBlock(out, 1, new byte[pad], true);
    copy(in, out);
    return moved;
  }
  /** Vorbis comments (FLAC, Ogg Opus, Ogg Vorbis): a key we set replaces every old value of that key; "lyrics" replaces every lyrics comment. */
  private static void applyVorbis(List<String> comments, Map<String, String> tags, Pic cover) {
    for (String[] k : VORBIS) {
      if (!tags.containsKey(k[0])) continue;
      String key = k[1];
      for (int i = comments.size() - 1; i >= 0; i--) { String c = comments.get(i); int eq = c.indexOf('='); if (eq > 0 && c.substring(0, eq).equalsIgnoreCase(key)) comments.remove(i); }
      if (key.equals("DATE")) for (int i = comments.size() - 1; i >= 0; i--) { String c = comments.get(i); if (c.toUpperCase().startsWith("YEAR=")) comments.remove(i); }
      if (key.equals("COMMENT")) for (int i = comments.size() - 1; i >= 0; i--) { String c = comments.get(i); if (c.toUpperCase().startsWith("DESCRIPTION=")) comments.remove(i); }
      if (key.equals("LABEL")) for (int i = comments.size() - 1; i >= 0; i--) { String c = comments.get(i).toUpperCase(); if (c.startsWith("ORGANIZATION=") || c.startsWith("PUBLISHER=")) comments.remove(i); }   // v347
      String v = tags.get(k[0]); if (v != null && !v.trim().isEmpty()) { comments.add(key + "=" + v.trim()); if (key.equals("DATE")) comments.add("YEAR=" + v.trim()); }   // v345: the year as DATE (the standard) AND YEAR: Android's own reader takes the year ONLY from YEAR (DATE is a separate "date"), so apps that ask Android (Musicolet ...) showed 0
    }
    if (tags.containsKey("lyrics")) {   // v326: embedded lyrics. Every old lyrics comment goes (a stale SYNCEDLYRICS would win when read back), LYRICIST stays
      for (int i = comments.size() - 1; i >= 0; i--) { String c = comments.get(i); int eq = c.indexOf('='); if (eq > 0 && isLyricKey(c.substring(0, eq))) comments.remove(i); }
      String v = tags.get("lyrics"); if (EMPTY_LYRICS.equals(v)) comments.add("LYRICS=");   // v382 (owner): empty lyrics can be saved inside the file too
      else if (v != null && !v.trim().isEmpty()) comments.add("LYRICS=" + v.replace("\r\n", "\n").trim());
    }
    if (cover != null) {   // v347: Ogg keeps pictures as METADATA_BLOCK_PICTURE (a FLAC picture block, base64); the old front cover goes, the new one comes first
      for (int i = comments.size() - 1; i >= 0; i--) { String c = comments.get(i), u = c.toUpperCase(java.util.Locale.ROOT);
        if (u.startsWith("COVERART=") || u.startsWith("COVERARTMIME=")) comments.remove(i);
        else if (u.startsWith("METADATA_BLOCK_PICTURE=")) { byte[] b = b64dec(c.substring(c.indexOf('=') + 1)); if (b == null || isFrontPic(b)) comments.remove(i); } }
      if (cover.data.length > 0) comments.add(0, "METADATA_BLOCK_PICTURE=" + b64enc(flacPictureBody(cover)));
    }
    // v345 repair on every write: a file with a DATE but no YEAR gets YEAR too (otherwise Android, and the apps that ask it, see no year)
    String date = null; boolean hasYear = false;
    for (String c : comments) { String u = c.toUpperCase(java.util.Locale.ROOT); if (u.startsWith("YEAR=") && c.length() > 5) hasYear = true; if (u.startsWith("DATE=") && date == null) date = c.substring(5).trim(); }
    if (!hasYear && date != null) { java.util.regex.Matcher m = java.util.regex.Pattern.compile("^(\\d{4})").matcher(date); if (m.find()) comments.add("YEAR=" + m.group(1)); }
  }
  private static void writeBlock(OutputStream out, int type, byte[] body, boolean last) throws IOException {
    if (body.length > 0xFFFFFF) throw new Unsupported("a FLAC block is too big");
    out.write((last ? 0x80 : 0) | (type & 0x7F)); out.write((body.length >> 16) & 0xFF); out.write((body.length >> 8) & 0xFF); out.write(body.length & 0xFF); out.write(body);
  }
  private static int le32(byte[] b, int p) { return (b[p] & 0xFF) | ((b[p + 1] & 0xFF) << 8) | ((b[p + 2] & 0xFF) << 16) | ((b[p + 3] & 0xFF) << 24); }
  /** -> { vendor } and fills `comments`; null when the block is broken (then it is rebuilt from scratch). */
  private static String[] readVorbis(byte[] b, List<String> comments) {
    try {
      int p = 0, vl = le32(b, p); p += 4; if (vl < 0 || p + vl > b.length) return null;
      String vendor = new String(b, p, vl, StandardCharsets.UTF_8); p += vl;
      int n = le32(b, p); p += 4; if (n < 0 || n > 100000) return null;
      for (int i = 0; i < n; i++) { int l = le32(b, p); p += 4; if (l < 0 || p + l > b.length) return null; comments.add(new String(b, p, l, StandardCharsets.UTF_8)); p += l; }
      return new String[] { vendor };
    } catch (RuntimeException e) { comments.clear(); return null; }
  }
  private static byte[] writeVorbis(String vendor, List<String> comments) {
    ByteArrayOutputStream o = new ByteArrayOutputStream();
    byte[] v = vendor.getBytes(StandardCharsets.UTF_8); le32w(o, v.length); o.write(v, 0, v.length);
    le32w(o, comments.size());
    for (String c : comments) { byte[] x = c.getBytes(StandardCharsets.UTF_8); le32w(o, x.length); o.write(x, 0, x.length); }
    return o.toByteArray();
  }
  private static void le32w(ByteArrayOutputStream o, int v) { o.write(v & 0xFF); o.write((v >> 8) & 0xFF); o.write((v >> 16) & 0xFF); o.write((v >> 24) & 0xFF); }

  /* ---------------- MP3: rebuild the ID3v2 tag at the start, keep every other frame (pictures, lyrics ...) and the audio ---------------- */
  private static boolean mp3(DataInputStream in, OutputStream out, Map<String, String> tags, Pic cover) throws IOException {
    in.mark(16);
    byte[] h = new byte[10]; int got = readUpTo(in, h);
    int major = 3; LinkedHashMap<String, List<byte[]>> frames = new LinkedHashMap<>(); byte[] rest = null; long oldLen = 0;
    if (got == 10 && h[0] == 'I' && h[1] == 'D' && h[2] == '3') {
      major = h[3]; int flags = h[5] & 0xFF;
      int size = syncsafe(h, 6);
      if (major != 3 && major != 4) throw new Unsupported("this MP3 has an old ID3v2." + major + " tag");
      if ((flags & 0x80) != 0 || (flags & 0x40) != 0) throw new Unsupported("this MP3 tag uses a layout the app can not change safely");
      byte[] tag = new byte[size]; in.readFully(tag); oldLen = 10L + size;
      if ((flags & 0x10) != 0) { byte[] foot = new byte[10]; in.readFully(foot); oldLen += 10; }
      int p = 0;
      while (p + 10 <= tag.length && tag[p] != 0) {
        String id = new String(tag, p, 4, StandardCharsets.ISO_8859_1);
        int fs = major == 4 ? syncsafe(tag, p + 4) : ((tag[p + 4] & 0xFF) << 24) | ((tag[p + 5] & 0xFF) << 16) | ((tag[p + 6] & 0xFF) << 8) | (tag[p + 7] & 0xFF);
        if (fs < 0 || p + 10 + fs > tag.length || !id.matches("[A-Z0-9]{4}")) break;
        byte[] raw = new byte[10 + fs]; System.arraycopy(tag, p, raw, 0, raw.length);
        List<byte[]> l = frames.get(id); if (l == null) frames.put(id, l = new ArrayList<>()); l.add(raw);
        p += 10 + fs;
      }
    } else if (got > 0) { rest = new byte[got]; System.arraycopy(h, 0, rest, 0, got); }
    String[][] map = { { "title", "TIT2" }, { "artist", "TPE1" }, { "album", "TALB" }, { "albumArtist", "TPE2" }, { "genre", "TCON" }, { "year", major == 4 ? "TDRC" : "TYER" }, { "track", "TRCK" },
      { "composer", "TCOM" }, { "lyricist", "TEXT" }, { "disc", "TPOS" }, { "label", "TPUB" } };   // v345: + composer, lyricist, disc; v347: + label
    for (String[] m : map) {
      if (!tags.containsKey(m[0])) continue;
      frames.remove(m[1]); if (m[0].equals("year")) { frames.remove("TYER"); frames.remove("TDRC"); }
      String v = tags.get(m[0]); if (v == null || v.trim().isEmpty()) continue;
      List<byte[]> l = new ArrayList<>(); l.add(textFrame(m[1], v.trim(), major)); frames.put(m[1], l);
    }
    if (cover != null) {   // v347: APIC: the old front cover (type 3, or 0 "other") goes, the new one comes first
      List<byte[]> ap = frames.get("APIC"); if (ap != null) { for (int i = ap.size() - 1; i >= 0; i--) if (apicType(ap.get(i)) == 3 || apicType(ap.get(i)) == 0) ap.remove(i); if (ap.isEmpty()) frames.remove("APIC"); }
      if (cover.data.length > 0) { List<byte[]> old = frames.get("APIC"); List<byte[]> n = new ArrayList<>(); n.add(apicFrame(cover, major)); if (old != null) n.addAll(old); frames.put("APIC", n); }
    }
    if (tags.containsKey("comment")) {   // v345: the main comment (COMM with no description); iTunes' own COMM frames (iTunNORM ...) stay
      List<byte[]> cm = frames.get("COMM"); if (cm != null) { for (int i = cm.size() - 1; i >= 0; i--) if (commDesc(cm.get(i)).isEmpty()) cm.remove(i);   /* v347: no removeIf (Android 7+); the app runs on Android 5.1 */ if (cm.isEmpty()) frames.remove("COMM"); }
      String v = tags.get("comment"); if (v != null && !v.trim().isEmpty()) { List<byte[]> old = frames.get("COMM"); List<byte[]> n = new ArrayList<>(); n.add(langFrame("COMM", v.trim(), major)); if (old != null) n.addAll(old); frames.put("COMM", n); }
    }
    // v345: Android's own reader skips the ID3v2.4 year frame (TDRC) and reads only TYER, so apps that ask Android (Musicolet ...) showed no year.
    // Every write keeps a TYER with the year (4 digits) next to TDRC.
    if (major == 4 && frames.containsKey("TDRC") && !frames.containsKey("TYER")) {
      String y = frameText(frames.get("TDRC").get(0), major); java.util.regex.Matcher ym = java.util.regex.Pattern.compile("^(\\d{4})").matcher(y == null ? "" : y.trim());
      if (ym.find()) { List<byte[]> l = new ArrayList<>(); l.add(textFrame("TYER", ym.group(1), major)); frames.put("TYER", l); }
    }
    if (tags.containsKey("lyrics")) {   // v326: embedded lyrics = one USLT frame; old USLT / SYLT and TXXX "LYRICS ..." frames go
      frames.remove("USLT"); frames.remove("SYLT");
      List<byte[]> tx = frames.get("TXXX"); if (tx != null) { for (int i = tx.size() - 1; i >= 0; i--) if (isLyricTxxx(txxxDesc(tx.get(i)))) tx.remove(i);   /* v347: no removeIf (Android 7+) */ if (tx.isEmpty()) frames.remove("TXXX"); }
      String v = tags.get("lyrics"); boolean none = EMPTY_LYRICS.equals(v);   // v382: none = an empty USLT frame (empty lyrics saved on purpose)
      if (none || (v != null && !v.trim().isEmpty())) { List<byte[]> l = new ArrayList<>(); l.add(usltFrame(none ? "" : v.replace("\r\n", "\n").trim(), major)); frames.put("USLT", l); }
    }
    ByteArrayOutputStream body = new ByteArrayOutputStream();
    for (List<byte[]> l : frames.values()) for (byte[] f : l) body.write(f, 0, f.length);
    boolean moved = 10L + body.size() > oldLen || oldLen - 10 > 0x0FFFFFFF;
    int pad = moved ? 2048 : (int) (oldLen - 10 - body.size());   // v339: fitted into the old tag's space when it can be (the audio stays where it was); else 2 KB of padding for later edits
    body.write(new byte[pad], 0, pad);
    byte[] b = body.toByteArray();
    out.write(new byte[] { 'I', 'D', '3', (byte) major, 0, 0 });
    out.write(syncsafeBytes(b.length)); out.write(b);
    if (rest != null) out.write(rest);
    copy(in, out);
    return moved;
  }
  /** v339: a TXXX frame that holds lyrics: "LYRICS", "UNSYNCEDLYRICS" ..., and "USLT" / "SYLT" (ffmpeg writes lyrics to MP3 as TXXX "USLT") */
  static boolean isLyricTxxx(String d) { String u = d == null ? "" : d.trim().toUpperCase(java.util.Locale.ROOT); return isLyricKey(u) || u.equals("USLT") || u.equals("SYLT"); }
  static boolean isLyricKey(String k) { String u = k == null ? "" : k.toUpperCase(java.util.Locale.ROOT); return u.contains("LYRIC") && !u.contains("LYRICIST"); }
  /** the description of a TXXX frame (raw = 10-byte header + body) */
  static String txxxDesc(byte[] raw) {
    try { int enc = raw[10] & 0xFF, p = 11, e = p;
      if (enc == 1 || enc == 2) { while (e + 1 < raw.length && !(raw[e] == 0 && raw[e + 1] == 0)) e += 2; return new String(raw, p, e - p, enc == 1 ? StandardCharsets.UTF_16 : StandardCharsets.UTF_16BE); }
      while (e < raw.length && raw[e] != 0) e++; return new String(raw, p, e - p, enc == 3 ? StandardCharsets.UTF_8 : StandardCharsets.ISO_8859_1);
    } catch (RuntimeException x) { return ""; }
  }
  /** v345: a COMM / USLT style frame: encoding, language "eng", empty description, the text */
  static byte[] langFrame(String id, String v, int major) { byte[] f = usltFrame(v, major); byte[] idb = id.getBytes(StandardCharsets.ISO_8859_1); System.arraycopy(idb, 0, f, 0, 4); return f; }
  /** v345: the description of a COMM frame ("" = the main comment) */
  static String commDesc(byte[] raw) {
    try { int enc = raw[10] & 0xFF, p = 14, e = p;
      if (enc == 1 || enc == 2) { while (e + 1 < raw.length && !(raw[e] == 0 && raw[e + 1] == 0)) e += 2; String s = new String(raw, p, e - p, enc == 1 ? StandardCharsets.UTF_16 : StandardCharsets.UTF_16BE); return s.replace("\uFEFF", "").trim(); }
      while (e < raw.length && raw[e] != 0) e++; return new String(raw, p, e - p, enc == 3 ? StandardCharsets.UTF_8 : StandardCharsets.ISO_8859_1).trim();
    } catch (RuntimeException x) { return "?"; }
  }
  /** v345: the text of a COMM frame after its description */
  static String commText(byte[] raw) {
    try { int enc = raw[10] & 0xFF, p = 14;
      if (enc == 1 || enc == 2) { while (p + 1 < raw.length && !(raw[p] == 0 && raw[p + 1] == 0)) p += 2; p += 2; return new String(raw, p, raw.length - p, enc == 1 ? StandardCharsets.UTF_16 : StandardCharsets.UTF_16BE).replace("\u0000", "").replace("\uFEFF", ""); }
      while (p < raw.length && raw[p] != 0) p++; p++; return new String(raw, p, raw.length - p, enc == 3 ? StandardCharsets.UTF_8 : StandardCharsets.ISO_8859_1).replace("\u0000", "");
    } catch (RuntimeException x) { return ""; }
  }
  /** v345: the text of a text frame (raw = 10-byte header + body) */
  static String frameText(byte[] raw, int major) {
    try { int e = raw[10] & 0xFF, n = raw.length - 11;
      if (e == 1) { int s = 11; java.nio.charset.Charset cs = StandardCharsets.UTF_16LE; if (n >= 2 && (raw[11] & 0xFF) == 0xFE && (raw[12] & 0xFF) == 0xFF) cs = StandardCharsets.UTF_16BE; if (n >= 2 && ((raw[11] & 0xFF) == 0xFF || (raw[11] & 0xFF) == 0xFE)) { s = 13; n -= 2; } return new String(raw, s, Math.max(0, n), cs).replace("\u0000", ""); }
      if (e == 2) return new String(raw, 11, n, StandardCharsets.UTF_16BE).replace("\u0000", "");
      return new String(raw, 11, n, e == 3 ? StandardCharsets.UTF_8 : StandardCharsets.ISO_8859_1).replace("\u0000", "");
    } catch (RuntimeException x) { return ""; }
  }
  /** USLT: encoding, language "eng", empty description, the lyrics. v2.4 = UTF-8, v2.3 = UTF-16 with BOM. */
  static byte[] usltFrame(String v, int major) {
    ByteArrayOutputStream b = new ByteArrayOutputStream();
    if (major == 4) { b.write(3); b.write('e'); b.write('n'); b.write('g'); b.write(0); byte[] t = v.getBytes(StandardCharsets.UTF_8); b.write(t, 0, t.length); }
    else { b.write(1); b.write('e'); b.write('n'); b.write('g'); b.write(0xFF); b.write(0xFE); b.write(0); b.write(0); b.write(0xFF); b.write(0xFE); byte[] t = v.getBytes(StandardCharsets.UTF_16LE); b.write(t, 0, t.length); }
    byte[] body = b.toByteArray(); int n = body.length; byte[] f = new byte[10 + n];
    f[0] = 'U'; f[1] = 'S'; f[2] = 'L'; f[3] = 'T';
    byte[] sz = major == 4 ? syncsafeBytes(n) : new byte[] { (byte) (n >>> 24), (byte) (n >>> 16), (byte) (n >>> 8), (byte) n };
    System.arraycopy(sz, 0, f, 4, 4); System.arraycopy(body, 0, f, 10, n);
    return f;
  }
  private static byte[] textFrame(String id, String v, int major) {
    byte[] txt; byte enc;
    if (major == 4) { enc = 3; txt = v.getBytes(StandardCharsets.UTF_8); }
    else { enc = 1; byte[] u = v.getBytes(StandardCharsets.UTF_16LE); txt = new byte[u.length + 2]; txt[0] = (byte) 0xFF; txt[1] = (byte) 0xFE; System.arraycopy(u, 0, txt, 2, u.length); }
    int n = txt.length + 1; byte[] f = new byte[10 + n];
    byte[] idb = id.getBytes(StandardCharsets.ISO_8859_1); System.arraycopy(idb, 0, f, 0, 4);
    byte[] sz = major == 4 ? syncsafeBytes(n) : new byte[] { (byte) (n >>> 24), (byte) (n >>> 16), (byte) (n >>> 8), (byte) n };
    System.arraycopy(sz, 0, f, 4, 4); f[10] = enc; System.arraycopy(txt, 0, f, 11, txt.length);
    return f;
  }
  private static int syncsafe(byte[] b, int p) { return ((b[p] & 0x7F) << 21) | ((b[p + 1] & 0x7F) << 14) | ((b[p + 2] & 0x7F) << 7) | (b[p + 3] & 0x7F); }
  private static byte[] syncsafeBytes(int v) { return new byte[] { (byte) ((v >> 21) & 0x7F), (byte) ((v >> 14) & 0x7F), (byte) ((v >> 7) & 0x7F), (byte) (v & 0x7F) }; }
  private static int readUpTo(InputStream in, byte[] b) throws IOException { int n = 0; while (n < b.length) { int r = in.read(b, n, b.length - n); if (r < 0) break; n += r; } return n; }
  private static void copy(InputStream in, OutputStream out) throws IOException { byte[] buf = new byte[65536]; int n; while ((n = in.read(buf)) > 0) out.write(buf, 0, n); }

  /* ---------------- v339 MP4 / M4A (AAC and ALAC): the iTunes items in moov > udta > meta > ilst ----------------
   * The audio (mdat) is copied byte for byte. When moov is BEFORE the audio, its new size is taken from a "free" box right after it (iTunes leaves one),
   * or an old moov that got smaller leaves a "free" box, so the audio does not move. Only when it can not fit, the chunk offsets (stco / co64) are moved
   * by the same amount and 2 KB of "free" is left for later edits. Fragmented MP4 (moof) is refused. */
  private static final java.nio.charset.Charset L1 = StandardCharsets.ISO_8859_1;
  private static final String[][] MP4KEYS = { { "title", "\u00A9nam" }, { "artist", "\u00A9ART" }, { "album", "\u00A9alb" }, { "albumArtist", "aART" }, { "genre", "\u00A9gen" }, { "year", "\u00A9day" },
    { "composer", "\u00A9wrt" }, { "comment", "\u00A9cmt" } };   // v345: + composer, comment (disc = "disk", lyricist = the iTunes "LYRICIST" item)
  private static final class Box { String type; int start, hl, end; }
  private static long u32(byte[] b, int p) { return ((b[p] & 0xFFL) << 24) | ((b[p + 1] & 0xFFL) << 16) | ((b[p + 2] & 0xFFL) << 8) | (b[p + 3] & 0xFFL); }
  private static long u64(byte[] b, int p) { return (u32(b, p) << 32) | u32(b, p + 4); }
  private static void put32(byte[] b, int p, long v) { b[p] = (byte) (v >>> 24); b[p + 1] = (byte) (v >>> 16); b[p + 2] = (byte) (v >>> 8); b[p + 3] = (byte) v; }
  /** the boxes in b[from, to); a tail of fewer than 8 bytes (QuickTime ends udta with 4 zero bytes) is returned as a box with type null */
  private static List<Box> boxes(byte[] b, int from, int to) throws Unsupported {
    List<Box> l = new ArrayList<>(); int p = from;
    while (p + 8 <= to) {
      long sz = u32(b, p); int hl = 8;
      if (sz == 1) { if (p + 16 > to) throw new Unsupported("broken MP4 box"); sz = u64(b, p + 8); hl = 16; } else if (sz == 0) sz = to - p;
      if (sz < hl || p + sz > to) throw new Unsupported("broken MP4 box");
      Box x = new Box(); x.type = new String(b, p + 4, 4, L1); x.start = p; x.hl = hl; x.end = (int) (p + sz); l.add(x); p = x.end;
    }
    if (p < to) { Box t = new Box(); t.start = p; t.end = to; l.add(t); }
    return l;
  }
  private static Box find(List<Box> l, String type) { for (Box x : l) if (type.equals(x.type)) return x; return null; }
  private static byte[] box(String type, byte[]... parts) {
    int n = 8; for (byte[] q : parts) n += q.length;
    byte[] o = new byte[n]; put32(o, 0, n); System.arraycopy(type.getBytes(L1), 0, o, 4, 4); int p = 8;
    for (byte[] q : parts) { System.arraycopy(q, 0, o, p, q.length); p += q.length; }
    return o;
  }
  private static byte[] slice(byte[] b, int from, int to) { byte[] o = new byte[to - from]; System.arraycopy(b, from, o, 0, o.length); return o; }
  private static byte[] textItem(String type, String v) { return box(type, box("data", new byte[] { 0, 0, 0, 1, 0, 0, 0, 0 }, v.getBytes(StandardCharsets.UTF_8))); }
  /** the name of a freeform "----" item (mean / name / data), or "" */
  private static String freeName(byte[] b, Box it) throws Unsupported {
    for (Box c : boxes(b, it.start + it.hl, it.end)) if ("name".equals(c.type) && c.end - c.start > c.hl + 4) return new String(b, c.start + c.hl + 4, c.end - c.start - c.hl - 4, StandardCharsets.UTF_8);
    return "";
  }
  /** the new ilst. add = false only removes (an extra, older ilst somewhere else in the file must not keep stale lyrics) */
  private static byte[] newIlst(byte[] b, Box ilst, Map<String, String> tags, boolean add, Pic cover) throws Unsupported {
    ByteArrayOutputStream o = new ByteArrayOutputStream(); int[] trkTotal = { 0 };
    java.util.Set<String> drop = new java.util.HashSet<>();
    for (String[] k : MP4KEYS) if (tags.containsKey(k[0])) drop.add(k[1]);
    if (tags.containsKey("genre")) drop.add("gnre");
    if (tags.containsKey("track")) drop.add("trkn");
    if (tags.containsKey("disc")) drop.add("disk");   // v345
    if (cover != null) drop.add("covr");   // v347
    if (tags.containsKey("lyrics")) drop.add("\u00A9lyr");
    if (ilst != null) for (Box it : boxes(b, ilst.start + ilst.hl, ilst.end)) {
      if (it.type == null) continue;
      if ("trkn".equals(it.type) && drop.contains("trkn")) { for (Box d : boxes(b, it.start + it.hl, it.end)) if ("data".equals(d.type) && d.end - d.start >= d.hl + 8 + 6) trkTotal[0] = ((b[d.start + d.hl + 12] & 0xFF) << 8) | (b[d.start + d.hl + 13] & 0xFF); continue; }
      if (drop.contains(it.type)) continue;
      if ("----".equals(it.type) && tags.containsKey("lyrics") && isLyricKey(freeName(b, it))) continue;
      if ("----".equals(it.type) && tags.containsKey("lyricist") && freeName(b, it).trim().equalsIgnoreCase("LYRICIST")) continue;   // v345
      if ("----".equals(it.type) && tags.containsKey("label") && freeName(b, it).trim().matches("(?i)LABEL|PUBLISHER|ORGANIZATION")) continue;   // v347
      o.write(b, it.start, it.end - it.start);
    }
    if (add) {
      for (String[] k : MP4KEYS) { String v = tags.get(k[0]); if (v != null && !v.trim().isEmpty()) { byte[] i = textItem(k[1], v.trim()); o.write(i, 0, i.length); } }
      String tr = tags.get("track"); int n = 0; if (tr != null) { java.util.regex.Matcher m = java.util.regex.Pattern.compile("^\\s*(\\d{1,5})(?:\\s*/\\s*(\\d{1,5}))?").matcher(tr); if (m.find()) { n = Integer.parseInt(m.group(1)); if (m.group(2) != null) trkTotal[0] = Integer.parseInt(m.group(2)); } }
      if (n > 0 && n < 65536) { byte[] i = box("trkn", box("data", new byte[] { 0, 0, 0, 0, 0, 0, 0, 0 }, new byte[] { 0, 0, (byte) (n >> 8), (byte) n, (byte) (trkTotal[0] >> 8), (byte) trkTotal[0], 0, 0 })); o.write(i, 0, i.length); }
      String ly = tags.get("lyrics"); if (EMPTY_LYRICS.equals(ly)) { byte[] i = textItem("\u00A9lyr", ""); o.write(i, 0, i.length); }   // v382: empty lyrics item
      else if (ly != null && !ly.trim().isEmpty()) { byte[] i = textItem("\u00A9lyr", ly.replace("\r\n", "\n").trim()); o.write(i, 0, i.length); }
      String dc = tags.get("disc"); int dn = 0, dt = 0; if (dc != null) { java.util.regex.Matcher m = java.util.regex.Pattern.compile("^\\s*(\\d{1,5})(?:\\s*/\\s*(\\d{1,5}))?").matcher(dc); if (m.find()) { dn = Integer.parseInt(m.group(1)); if (m.group(2) != null) dt = Integer.parseInt(m.group(2)); } }
      if (dn > 0 && dn < 65536) { byte[] i = box("disk", box("data", new byte[] { 0, 0, 0, 0, 0, 0, 0, 0 }, new byte[] { 0, 0, (byte) (dn >> 8), (byte) dn, (byte) (dt >> 8), (byte) dt })); o.write(i, 0, i.length); }
      String lc = tags.get("lyricist"); if (lc != null && !lc.trim().isEmpty()) { byte[] i = freeItem("LYRICIST", lc.trim()); o.write(i, 0, i.length); }
      String lb = tags.get("label"); if (lb != null && !lb.trim().isEmpty()) { byte[] i = freeItem("LABEL", lb.trim()); o.write(i, 0, i.length); }   // v347
      if (cover != null && cover.data.length > 0) { byte[] i = box("covr", box("data", new byte[] { 0, 0, 0, (byte) ("image/png".equals(imageMime(cover.data)) ? 14 : 13), 0, 0, 0, 0 }, cover.data)); o.write(i, 0, i.length); }   // v347
    }
    return box("ilst", o.toByteArray());
  }
  private static byte[] newMeta(byte[] b, Box meta, Map<String, String> tags, boolean add, Pic cover) throws Unsupported {
    if (meta == null) {
      byte[] hdlr = box("hdlr", new byte[] { 0, 0, 0, 0, 0, 0, 0, 0, 'm', 'd', 'i', 'r', 'a', 'p', 'p', 'l', 0, 0, 0, 0, 0, 0, 0, 0, 0 });
      return box("meta", new byte[] { 0, 0, 0, 0 }, hdlr, newIlst(b, null, tags, add, cover));
    }
    int off = meta.start + meta.hl; boolean full = meta.end - off >= 4 && u32(b, off) == 0;   // ISO "full box" (version + flags) or the older QuickTime layout
    ByteArrayOutputStream o = new ByteArrayOutputStream(); if (full) o.write(b, off, 4);
    boolean had = false;
    for (Box c : boxes(b, off + (full ? 4 : 0), meta.end)) {
      if ("ilst".equals(c.type)) { byte[] i = newIlst(b, c, tags, add, cover); o.write(i, 0, i.length); had = true; }
      else o.write(b, c.start, c.end - c.start);
    }
    if (!had && add) { byte[] i = newIlst(b, null, tags, true, cover); o.write(i, 0, i.length); }
    return box("meta", o.toByteArray());
  }
  /** the new moov content (after its 8-byte header) */
  private static byte[] newMoov(byte[] b, Map<String, String> tags, Pic cover) throws Unsupported {
    List<Box> kids = boxes(b, 0, b.length);
    if (find(kids, "mvex") != null) throw new Unsupported("this MP4 is fragmented; the app can not change it safely");
    ByteArrayOutputStream o = new ByteArrayOutputStream(); boolean hadUdta = false;
    for (Box c : kids) {
      if ("udta".equals(c.type) && !hadUdta) {
        hadUdta = true; ByteArrayOutputStream u = new ByteArrayOutputStream(); boolean hadMeta = false;
        for (Box d : boxes(b, c.start + c.hl, c.end)) {
          if ("meta".equals(d.type) && !hadMeta) { byte[] m = newMeta(b, d, tags, true, cover); u.write(m, 0, m.length); hadMeta = true; }
          else u.write(b, d.start, d.end - d.start);
        }
        if (!hadMeta) { byte[] m = newMeta(b, null, tags, true, cover); u.write(m, 0, m.length); }
        byte[] ub = box("udta", u.toByteArray()); o.write(ub, 0, ub.length);
      } else if ("meta".equals(c.type)) { byte[] m = newMeta(b, c, tags, false, cover); o.write(m, 0, m.length); }   // a meta right in moov: only cleaned (no stale lyrics)
      else o.write(b, c.start, c.end - c.start);
    }
    if (!hadUdta) { byte[] ub = box("udta", newMeta(b, null, tags, true, cover)); o.write(ub, 0, ub.length); }
    return o.toByteArray();
  }
  /** moves every chunk offset (stco / co64) at or after `from` by `shift`; returns how many were moved */
  private static int shiftOffsets(byte[] b, int s, int e, long from, long shift) throws Unsupported {
    int n = 0;
    for (Box c : boxes(b, s, e)) {
      if (c.type == null) continue;
      if (c.type.equals("trak") || c.type.equals("mdia") || c.type.equals("minf") || c.type.equals("stbl") || c.type.equals("edts")) n += shiftOffsets(b, c.start + c.hl, c.end, from, shift);
      else if (c.type.equals("stco") || c.type.equals("co64")) {
        boolean w = c.type.equals("co64"); int p = c.start + c.hl + 4; long cnt = u32(b, p); p += 4;
        if (p + cnt * (w ? 8 : 4) > c.end) throw new Unsupported("broken MP4 chunk table");
        for (long i = 0; i < cnt; i++, p += w ? 8 : 4) {
          long v = w ? u64(b, p) : u32(b, p); if (v < from) continue;
          long nv = v + shift; if (!w && (nv < 0 || nv > 0xFFFFFFFFL)) throw new Unsupported("the MP4 is too big to change");
          if (w) { put32(b, p, nv >>> 32); put32(b, p + 4, nv); } else put32(b, p, nv); n++;
        }
      }
    }
    return n;
  }
  private static final class Hdr { byte[] raw; String type; long size; int hl; }
  private static Hdr readHdr(DataInputStream in) throws IOException {
    byte[] h = new byte[8]; int g = readUpTo(in, h); if (g == 0) return null; if (g < 8) throw new Unsupported("broken MP4 file end");
    Hdr r = new Hdr(); r.type = new String(h, 4, 4, L1); r.size = u32(h, 0); r.hl = 8; r.raw = h;
    if (r.size == 1) { byte[] h2 = new byte[16]; System.arraycopy(h, 0, h2, 0, 8); in.readFully(h2, 8, 8); r.size = u64(h2, 8); r.hl = 16; r.raw = h2; }
    else if (r.size != 0 && r.size < 8) throw new Unsupported("broken MP4 box");
    return r;
  }
  private static void copyN(InputStream in, OutputStream out, long n) throws IOException {
    byte[] buf = new byte[65536];
    while (n > 0) { int r = in.read(buf, 0, (int) Math.min(buf.length, n)); if (r < 0) throw new EOFException(); out.write(buf, 0, r); n -= r; }
  }
  private static void skipN(InputStream in, long n) throws IOException { byte[] buf = new byte[65536]; while (n > 0) { int r = in.read(buf, 0, (int) Math.min(buf.length, n)); if (r < 0) throw new EOFException(); n -= r; } }
  private static boolean mp4(DataInputStream in, OutputStream out, Map<String, String> tags, Pic cover) throws IOException {
    long pos = 0; boolean moved = false, sawMoov = false; Hdr pending = null; int guard = 0;
    while (true) {
      if (++guard > 100000) throw new Unsupported("too many MP4 boxes");
      Hdr h = pending != null ? pending : readHdr(in); pending = null;
      if (h == null) break;
      if (pos == 0 && !"ftyp".equals(h.type)) throw new Unsupported("this is not an MP4 / M4A file");
      if ("moof".equals(h.type)) throw new Unsupported("this MP4 is fragmented; the app can not change it safely");
      if ("moov".equals(h.type) && !sawMoov) {
        sawMoov = true;
        if (h.size == 0 || h.size - h.hl > 64L << 20) throw new Unsupported("the MP4 header is too big");
        byte[] body = new byte[(int) (h.size - h.hl)]; in.readFully(body);
        byte[] nb = newMoov(body, tags, cover);
        long freeLen = 0; Hdr nx = readHdr(in);
        if (nx != null && ("free".equals(nx.type) || "skip".equals(nx.type)) && nx.size > 0 && nx.size < (64L << 20)) { freeLen = nx.size; skipN(in, nx.size - nx.hl); } else pending = nx;
        long oldRegion = h.size + freeLen, newMoovLen = 8L + nb.length, spare = oldRegion - newMoovLen, newFree;
        if (spare == 0 || spare >= 8) newFree = spare; else newFree = 2048;   // fits (the rest becomes "free") / does not fit: 2 KB for later edits
        long shift = newMoovLen + newFree - oldRegion;
        if (shift != 0) moved = shiftOffsets(nb, 0, nb.length, pos + h.size, shift) > 0;   // only offsets AFTER the old moov move (audio before moov stays)
        out.write(box("moov", nb));
        if (newFree > 0) { byte[] f = new byte[(int) newFree]; put32(f, 0, newFree); f[4] = 'f'; f[5] = 'r'; f[6] = 'e'; f[7] = 'e'; out.write(f); }
        pos += oldRegion;
        continue;
      }
      out.write(h.raw);
      if (h.size == 0) { copy(in, out); break; }
      copyN(in, out, h.size - h.hl); pos += h.size;
    }
    if (!sawMoov) throw new Unsupported("this MP4 has no header (moov)");
    return moved;
  }

  /* ---------------- v339 Ogg (Opus and Vorbis): the comment header packet ----------------
   * The first page (identification header) and every audio page are copied byte for byte. The comment packet (and Vorbis' setup packet) are laid
   * out on new pages; zero padding after the comments (allowed by both formats, as other taggers do) makes the new header pages exactly as long and as
   * many as the old ones, so the audio does not move. When it can not fit, the later pages of the stream are renumbered and their checksums redone. */
  private static final int[] CRC = new int[256];
  static { for (int i = 0; i < 256; i++) { int r = i << 24; for (int j = 0; j < 8; j++) r = (r & 0x80000000) != 0 ? (r << 1) ^ 0x04C11DB7 : r << 1; CRC[i] = r; } }
  private static void oggCrc(byte[] pg) {
    pg[22] = pg[23] = pg[24] = pg[25] = 0; int c = 0;
    for (byte v : pg) c = (c << 8) ^ CRC[((c >>> 24) ^ (v & 0xFF)) & 0xFF];
    pg[22] = (byte) c; pg[23] = (byte) (c >>> 8); pg[24] = (byte) (c >>> 16); pg[25] = (byte) (c >>> 24);
  }
  private static final class Page { byte[] raw; int serial, segs, flags; long seq; }
  private static Page readPage(DataInputStream in) throws IOException {
    byte[] h = new byte[27]; int n = readUpTo(in, h); if (n == 0) return null; if (n < 27) throw new Unsupported("broken Ogg file end");
    if (h[0] != 'O' || h[1] != 'g' || h[2] != 'g' || h[3] != 'S') throw new Unsupported("broken Ogg page");
    int segs = h[26] & 0xFF; byte[] lt = new byte[segs]; in.readFully(lt); int body = 0; for (byte v : lt) body += v & 0xFF;
    Page p = new Page(); p.raw = new byte[27 + segs + body]; System.arraycopy(h, 0, p.raw, 0, 27); System.arraycopy(lt, 0, p.raw, 27, segs); in.readFully(p.raw, 27 + segs, body);
    p.flags = h[5] & 0xFF; p.serial = le32(h, 14); p.seq = le32(h, 18) & 0xFFFFFFFFL; p.segs = segs;
    return p;
  }
  /** pages for these packets: serial, first sequence number; greedy (255 segments a page) */
  private static List<byte[]> paginate(List<byte[]> pk, int serial, long seq) {
    List<byte[]> pages = new ArrayList<>(); ByteArrayOutputStream body = new ByteArrayOutputStream(); ByteArrayOutputStream lace = new ByteArrayOutputStream();
    boolean cont = false, ended = false; long[] sq = { seq };
    for (int k = 0; k < pk.size(); k++) {
      byte[] p = pk.get(k); int pos = 0;
      while (true) {
        int take = Math.min(255, p.length - pos); lace.write(take); body.write(p, pos, take); pos += take;
        boolean end = take < 255; if (end) ended = true;
        if (lace.size() == 255) { pages.add(page(serial, sq[0]++, cont, ended, lace.toByteArray(), body.toByteArray())); lace.reset(); body.reset(); cont = !end; ended = false; }
        if (end) break;
      }
    }
    if (lace.size() > 0) pages.add(page(serial, sq[0]++, cont, ended, lace.toByteArray(), body.toByteArray()));
    return pages;
  }
  private static byte[] page(int serial, long seq, boolean cont, boolean ended, byte[] lace, byte[] body) {
    byte[] pg = new byte[27 + lace.length + body.length];
    pg[0] = 'O'; pg[1] = 'g'; pg[2] = 'g'; pg[3] = 'S'; pg[4] = 0; pg[5] = (byte) (cont ? 1 : 0);
    for (int i = 0; i < 8; i++) pg[6 + i] = (byte) (ended ? 0 : 0xFF);   // header pages: granule 0, or -1 when no packet ends on the page
    for (int i = 0; i < 4; i++) { pg[14 + i] = (byte) (serial >>> (8 * i)); pg[18 + i] = (byte) (seq >>> (8 * i)); }
    pg[26] = (byte) lace.length; System.arraycopy(lace, 0, pg, 27, lace.length); System.arraycopy(body, 0, pg, 27 + lace.length, body.length);
    oggCrc(pg); return pg;
  }
  /** bytes and pages paginate() would make for packets of these lengths */
  private static long[] pageSize(long[] lens) { long segs = 0, sum = 0; for (long l : lens) { segs += l / 255 + 1; sum += l; } long pages = (segs + 254) / 255; return new long[] { sum + segs + 27 * pages, pages }; }
  private static final class OggHead { Page first; List<Page> pages = new ArrayList<>(); List<byte[]> packets = new ArrayList<>(); boolean opus; }
  private static OggHead oggHead(DataInputStream in) throws IOException {
    OggHead r = new OggHead(); r.first = readPage(in);
    if (r.first == null || (r.first.flags & 0x02) == 0) throw new Unsupported("this is not an Ogg file");
    byte[] f = r.first.raw; int b0 = 27 + r.first.segs;
    if (r.first.segs == 0 || (f[27 + r.first.segs - 1] & 0xFF) == 255) throw new Unsupported("broken Ogg first page");
    for (int i = 27; i < 27 + r.first.segs - 1; i++) if ((f[i] & 0xFF) < 255) throw new Unsupported("broken Ogg first page");
    String id = new String(f, b0, Math.min(8, f.length - b0), L1);
    if (id.startsWith("OpusHead")) r.opus = true;
    else if (f.length - b0 >= 7 && f[b0] == 1 && new String(f, b0 + 1, 6, L1).equals("vorbis")) r.opus = false;
    else throw new Unsupported("only Opus and Vorbis Ogg files can be changed");
    int need = r.opus ? 1 : 2; ByteArrayOutputStream cur = new ByteArrayOutputStream();
    while (r.packets.size() < need) {
      Page p = readPage(in); if (p == null) throw new Unsupported("the Ogg file ends in its header");
      if (p.serial != r.first.serial) throw new Unsupported("this Ogg file has more than one stream");
      r.pages.add(p); int off = 27 + p.segs;
      for (int i = 0; i < p.segs; i++) {
        int l = p.raw[27 + i] & 0xFF; cur.write(p.raw, off, l); off += l;
        if (l < 255) { r.packets.add(cur.toByteArray()); cur.reset(); if (r.packets.size() == need && i != p.segs - 1) throw new Unsupported("audio starts on a header page"); }
      }
      if (r.pages.size() > 10000) throw new Unsupported("the Ogg header is too big");
    }
    return r;
  }
  private static boolean ogg(DataInputStream in, OutputStream out, Map<String, String> tags, Pic cover) throws IOException {
    OggHead h = oggHead(in);
    byte[] cp = h.packets.get(0); int pre = h.opus ? 8 : 7;
    if (cp.length < pre || !(h.opus ? new String(cp, 0, 8, L1).equals("OpusTags") : cp[0] == 3 && new String(cp, 1, 6, L1).equals("vorbis"))) throw new Unsupported("broken Ogg comment header");
    List<String> comments = new ArrayList<>(); String[] v = readVorbis(slice(cp, pre, cp.length), comments);
    if (v == null) throw new Unsupported("broken Ogg comment header");
    applyVorbis(comments, tags, cover);
    byte[] vc = writeVorbis(v[0], comments);
    long oldBytes = 0; for (Page p : h.pages) oldBytes += p.raw.length; long oldPages = h.pages.size();
    long base = pre + vc.length + (h.opus ? 0 : 1); long setup = h.opus ? -1 : h.packets.get(1).length;
    long pad = -1;
    for (long q = 0; q <= Math.min(oldBytes, 16L << 20); q++) {
      long[] s = pageSize(h.opus ? new long[] { base + q } : new long[] { base + q, setup });
      if (s[0] == oldBytes && s[1] == oldPages) { pad = q; break; }
      if (s[0] > oldBytes) break;
    }
    boolean moved = pad < 0; if (moved) pad = 1024;   // does not fit: 1 KB for later edits
    ByteArrayOutputStream np = new ByteArrayOutputStream(); np.write(cp, 0, pre); np.write(vc, 0, vc.length); if (!h.opus) np.write(1); np.write(new byte[(int) pad], 0, (int) pad);
    List<byte[]> pk = new ArrayList<>(); pk.add(np.toByteArray()); if (!h.opus) pk.add(h.packets.get(1));
    List<byte[]> pages = paginate(pk, h.first.serial, h.first.seq + 1);
    out.write(h.first.raw); for (byte[] pg : pages) out.write(pg);
    long dseq = pages.size() - oldPages;
    if (dseq == 0) { copy(in, out); return moved; }
    for (Page p; (p = readPage(in)) != null; ) {   // the audio pages: new sequence numbers + checksum (other streams chained after it are copied as they are)
      if (p.serial == h.first.serial) { long s = p.seq + dseq; for (int i = 0; i < 4; i++) p.raw[18 + i] = (byte) (s >>> (8 * i)); oggCrc(p.raw); }
      out.write(p.raw);
    }
    return moved;
  }

  /* ---------------- reading back (tests, and the app checks the result before replacing the song) ---------------- */
  /** FLAC / Ogg -> the Vorbis comments as "KEY=value" lines; MP4 -> the same names (TITLE=, LYRICS= ...); MP3 -> "ID=text" for the text frames. */
  static List<String> read(InputStream in0, String kind) throws IOException {
    DataInputStream in = new DataInputStream(in0); List<String> outl = new ArrayList<>();
    if ("wav".equals(kind)) {   // v357: the ID3 tag's lines (TIT2=, USLT= ...); the LIST INFO items only for what the ID3 tag does not have
      byte[][] c = wavTagChunks(in);
      if (c[0] != null && c[0].length >= 10 && c[0][0] == 'I' && c[0][1] == 'D' && c[0][2] == '3') outl.addAll(read(new ByteArrayInputStream(c[0]), "mp3"));
      if (c[1] != null) for (int p = 4; p + 8 <= c[1].length; ) {
        String id = new String(c[1], p, 4, StandardCharsets.ISO_8859_1); long n = le32(c[1], p + 4) & 0xFFFFFFFFL; if (p + 8 + n > c[1].length) break;
        String v = new String(c[1], p + 8, (int) n, StandardCharsets.UTF_8).replace("\u0000", "").trim();
        for (String[] m : INFO_ID3) if (m[0].equals(id) && !v.isEmpty()) { boolean has = false; for (String l : outl) if (l.startsWith(m[1] + "=")) has = true; if (!has) outl.add(m[1] + "=" + v); }
        p += 8 + (int) n + (int) (n & 1);
      }
      return outl;
    }
    if ("ogg".equals(kind)) {   // v339: the Vorbis comments of an Opus / Vorbis file
      OggHead h = oggHead(in); byte[] cp = h.packets.get(0); readVorbis(slice(cp, h.opus ? 8 : 7, cp.length), outl); return outl;
    }
    if ("mp4".equals(kind)) {   // v339: the iTunes items, named like Vorbis comments (TITLE=, LYRICS=, TRACKNUMBER= ...); freeform items by their own name
      for (Hdr h; (h = readHdr(in)) != null; ) {
        if (h.size == 0) break;
        if (!"moov".equals(h.type)) { skipN(in, h.size - h.hl); continue; }
        byte[] b = new byte[(int) (h.size - h.hl)]; in.readFully(b);
        Box udta = find(boxes(b, 0, b.length), "udta"); if (udta == null) break;
        Box meta = find(boxes(b, udta.start + udta.hl, udta.end), "meta"); if (meta == null) break;
        int off = meta.start + meta.hl; boolean full = u32(b, off) == 0;
        Box ilst = find(boxes(b, off + (full ? 4 : 0), meta.end), "ilst"); if (ilst == null) break;
        for (Box it : boxes(b, ilst.start + ilst.hl, ilst.end)) {
          if (it.type == null) continue;
          String name = null; for (String[] k : MP4KEYS) if (k[1].equals(it.type)) for (String[] w : VORBIS) if (w[0].equals(k[0])) name = w[1];
          if ("\u00A9lyr".equals(it.type)) name = "LYRICS"; if ("----".equals(it.type)) name = freeName(b, it).toUpperCase(java.util.Locale.ROOT);
          for (Box d : boxes(b, it.start + it.hl, it.end)) {
            if (!"data".equals(d.type) || d.end - d.start < d.hl + 8) continue;
            int s = d.start + d.hl + 8, n = d.end - s;
            if ("trkn".equals(it.type) && n >= 4) outl.add("TRACKNUMBER=" + (((b[s + 2] & 0xFF) << 8) | (b[s + 3] & 0xFF)));
            else if ("disk".equals(it.type) && n >= 4) outl.add("DISCNUMBER=" + (((b[s + 2] & 0xFF) << 8) | (b[s + 3] & 0xFF)));   // v345
            else if (name != null) outl.add(name + "=" + new String(b, s, n, StandardCharsets.UTF_8));
          }
        }
        break;
      }
      return outl;
    }
    if ("flac".equals(kind)) {
      byte[] m = new byte[4]; in.readFully(m); boolean last = false;
      while (!last) { int hh = in.readUnsignedByte(); last = (hh & 0x80) != 0; int len = (in.readUnsignedByte() << 16) | (in.readUnsignedByte() << 8) | in.readUnsignedByte(); byte[] b = new byte[len]; in.readFully(b); if ((hh & 0x7F) == 4) readVorbis(b, outl); }
      return outl;
    }
    byte[] h = new byte[10]; in.readFully(h); if (h[0] != 'I') return outl; int major = h[3]; byte[] tag = new byte[syncsafe(h, 6)]; in.readFully(tag);
    int p = 0;
    while (p + 10 <= tag.length && tag[p] != 0) {
      String id = new String(tag, p, 4, StandardCharsets.ISO_8859_1); int fs = major == 4 ? syncsafe(tag, p + 4) : ((tag[p + 4] & 0xFF) << 24) | ((tag[p + 5] & 0xFF) << 16) | ((tag[p + 6] & 0xFF) << 8) | (tag[p + 7] & 0xFF);
      if (fs <= 0 || p + 10 + fs > tag.length) break;
      if (id.startsWith("T")) { int e = tag[p + 10]; String v;
        if (e == 1) v = new String(tag, p + 13, fs - 3, StandardCharsets.UTF_16LE); else if (e == 3) v = new String(tag, p + 11, fs - 1, StandardCharsets.UTF_8); else v = new String(tag, p + 11, fs - 1, StandardCharsets.ISO_8859_1);
        outl.add(id + "=" + v.replace("\u0000", "")); }
      else if (id.equals("COMM")) { byte[] raw = new byte[10 + fs]; System.arraycopy(tag, p, raw, 0, raw.length); outl.add(commDesc(raw).isEmpty() ? "COMM=" + commText(raw) : id + "=<" + fs + " bytes>"); }   // v345: the main comment's text
      else outl.add(id + "=<" + fs + " bytes>");
      p += 10 + fs;
    }
    return outl;
  }

  /* ---------------- v357: WAV (owner: "tags and covers for ALL music formats") ----------------
     A WAV file is a RIFF list of chunks ("fmt ", "data", ...). Its tags live in an "id3 " chunk (an ordinary ID3v2 tag: the same frames, cover and lyrics as MP3;
     foobar2000, Mp3tag, MusicBee and ffmpeg read it) and in a "LIST" "INFO" chunk (Windows and many players read that one). The new ID3 tag is made by the MP3 code
     and goes in a chunk at the END of the file, so the music ("data") never moves when the old tag was after it (the usual place). The RIFF size in the
     header (bytes 4-7) can only be known when the whole file is written: the caller sets it with fixRiffSize() on the written file. */
  private static final String[][] INFO = { { "title", "INAM" }, { "artist", "IART" }, { "album", "IPRD" }, { "genre", "IGNR" }, { "year", "ICRD" }, { "track", "ITRK" }, { "comment", "ICMT" } };
  private static final String[][] INFO_ID3 = { { "INAM", "TIT2" }, { "IART", "TPE1" }, { "IPRD", "TALB" }, { "IGNR", "TCON" }, { "ICRD", "TYER" }, { "ITRK", "TRCK" }, { "IPRT", "TRCK" }, { "ICMT", "COMM" } };
  private static void le32out(OutputStream o, long v) throws IOException { o.write((int) (v & 0xFF)); o.write((int) ((v >> 8) & 0xFF)); o.write((int) ((v >> 16) & 0xFF)); o.write((int) ((v >> 24) & 0xFF)); }
  private static void chunk(OutputStream out, String id, byte[] body) throws IOException {
    out.write(id.getBytes(StandardCharsets.ISO_8859_1)); le32out(out, body.length); out.write(body); if ((body.length & 1) != 0) out.write(0);
  }
  /** skip n bytes fast (a file stream seeks), never past the end */
  private static void skipFast(InputStream in, long n) throws IOException {
    while (n > 0) { long k = in.skip(n); if (k > 0) { n -= k; continue; } if (in.read() < 0) throw new EOFException(); n--; }
  }
  private static boolean isWavHead(byte[] h) { return h.length >= 12 && h[0] == 'R' && h[1] == 'I' && h[2] == 'F' && h[3] == 'F' && h[8] == 'W' && h[9] == 'A' && h[10] == 'V' && h[11] == 'E'; }
  /** the LIST INFO body ("INFO" + sub chunks) with the sent tags changed; every other INFO item (software, copyright ...) is kept */
  private static byte[] newInfo(byte[] old, Map<String, String> tags) throws IOException {
    ByteArrayOutputStream o = new ByteArrayOutputStream(); o.write(new byte[] { 'I', 'N', 'F', 'O' });
    java.util.Set<String> drop = new java.util.HashSet<>();
    for (String[] m : INFO) if (tags.containsKey(m[0])) { drop.add(m[1]); if (m[0].equals("track")) drop.add("IPRT"); }
    if (old != null) for (int p = 4; p + 8 <= old.length; ) {
      String id = new String(old, p, 4, StandardCharsets.ISO_8859_1); long n = le32(old, p + 4) & 0xFFFFFFFFL;
      if (p + 8 + n > old.length) break;
      if (!drop.contains(id)) chunk(o, id, slice(old, p + 8, p + 8 + (int) n));
      p += 8 + (int) n + (int) (n & 1);
    }
    for (String[] m : INFO) {
      if (!tags.containsKey(m[0])) continue; String v = tags.get(m[0]); if (v == null || v.trim().isEmpty()) continue;
      byte[] t = v.trim().getBytes(StandardCharsets.UTF_8); byte[] z = new byte[t.length + 1]; System.arraycopy(t, 0, z, 0, t.length); chunk(o, m[1], z);   // INFO text ends with a zero byte
    }
    return o.toByteArray();
  }
  private static boolean wav(DataInputStream in, OutputStream out, Map<String, String> tags, Pic cover) throws IOException {
    byte[] h = new byte[12]; in.readFully(h);
    if (!isWavHead(h)) throw new Unsupported("this WAV file has a layout the app can not change safely");
    out.write(h);   // bytes 4-7 (the RIFF size) are set by fixRiffSize() once the whole file is written
    boolean info = false; for (String[] m : INFO) if (tags.containsKey(m[0])) info = true;
    byte[] oldId3 = null; boolean seenData = false, moved = false, infoDone = false; byte[] ch = new byte[8];
    while (true) {
      int got = readUpTo(in, ch); if (got == 0) break;
      if (got < 8) { out.write(ch, 0, got); copy(in, out); break; }   // a few stray bytes at the end are kept as they are
      String id = new String(ch, 0, 4, StandardCharsets.ISO_8859_1); long size = le32(ch, 4) & 0xFFFFFFFFL;
      boolean id3 = id.equals("id3 ") || id.equals("ID3 ");
      if (id.equals("data") && (size == 0xFFFFFFFFL || size == 0)) throw new Unsupported("this WAV file was saved while it was still recording (no length), so the app does not change it");
      if (id3 || id.equals("LIST")) {
        if (size > (64L << 20)) throw new Unsupported("this WAV file has a very large tag the app does not change");
        byte[] body = new byte[(int) size]; in.readFully(body); if ((size & 1) != 0 && in.read() < 0) { /* the last pad byte is missing: fine */ }
        if (id3) { oldId3 = body; if (!seenData) moved = true; continue; }   // the old ID3 tag goes; the new one is written at the end
        boolean isInfo = body.length >= 4 && body[0] == 'I' && body[1] == 'N' && body[2] == 'F' && body[3] == 'O';
        if (isInfo && info && !infoDone) { byte[] nb = newInfo(body, tags); infoDone = true; if (!seenData && nb.length + (nb.length & 1) != size + (size & 1)) moved = true; if (nb.length > 4) chunk(out, "LIST", nb); else if (!seenData) moved = true; continue; }
        chunk(out, "LIST", body); continue;
      }
      if (id.equals("data")) seenData = true;
      out.write(ch); copyN(in, out, size);
      if ((size & 1) != 0) { int pb = in.read(); out.write(pb < 0 ? 0 : pb); }
    }
    if (info && !infoDone) { byte[] nb = newInfo(null, tags); if (nb.length > 4) chunk(out, "LIST", nb); }
    ByteArrayOutputStream t = new ByteArrayOutputStream();
    mp3(new DataInputStream(new ByteArrayInputStream(oldId3 == null ? new byte[0] : oldId3)), t, tags, cover);   // the same ID3 code as MP3 (fits into the old tag's space when it can)
    chunk(out, "id3 ", t.toByteArray());
    return moved;
  }
  /** v357: set the RIFF size (bytes 4-7) of a WAV file the app has just written */
  static void fixRiffSize(java.io.File f) throws IOException {
    try (java.io.RandomAccessFile r = new java.io.RandomAccessFile(f, "rw")) {
      long n = r.length() - 8; if (n < 4 || n > 0xFFFFFFFFL) throw new Unsupported("this WAV file is too large for a WAV header (4 GB)");
      byte[] h = new byte[12]; r.readFully(h); if (!isWavHead(h)) throw new Unsupported("not a WAV file");
      r.seek(4); r.write(new byte[] { (byte) n, (byte) (n >> 8), (byte) (n >> 16), (byte) (n >> 24) });
    }
  }
  /** v357: the chunks of a WAV file the tags live in: [0] = the "id3 " chunk (or null), [1] = the LIST INFO body (or null). The music is skipped, not read. */
  static byte[][] wavTagChunks(InputStream in0) throws IOException {
    DataInputStream in = new DataInputStream(in0); byte[] h = new byte[12]; byte[][] r = new byte[2][];
    if (readUpTo(in, h) < 12 || !isWavHead(h)) return r;
    byte[] ch = new byte[8];
    while (readUpTo(in, ch) == 8) {
      String id = new String(ch, 0, 4, StandardCharsets.ISO_8859_1); long size = le32(ch, 4) & 0xFFFFFFFFL, pad = size & 1;
      if ((id.equals("id3 ") || id.equals("ID3 ") || id.equals("LIST")) && size <= (64L << 20)) {
        byte[] b = new byte[(int) size]; if (readUpTo(in, b) < size) break; skipFast(in, Math.min(pad, 1)); 
        if (!id.equals("LIST")) { if (r[0] == null) r[0] = b; } else if (b.length >= 4 && b[0] == 'I' && b[1] == 'N' && b[2] == 'F' && b[3] == 'O' && r[1] == null) r[1] = b;
      } else { try { skipFast(in, size + pad); } catch (EOFException e) { break; } }
    }
    return r;
  }
  /** v357: the lyrics in a WAV file's ID3 tag (USLT, or a TXXX "LYRICS" frame), or null */
  static String wavLyrics(InputStream in) throws IOException {
    byte[] t = wavTagChunks(in)[0]; if (t == null || t.length < 10 || t[0] != 'I' || t[1] != 'D' || t[2] != '3') return null;
    int major = t[3]; int end = Math.min(t.length, 10 + syncsafe(t, 6)); String tx = null;
    for (int p = 10; p + 10 <= end && t[p] != 0; ) {
      String id = new String(t, p, 4, StandardCharsets.ISO_8859_1); int fs = major == 4 ? syncsafe(t, p + 4) : (int) u32(t, p + 4);
      if (fs <= 0 || p + 10 + fs > end) break;
      byte[] raw = slice(t, p, p + 10 + fs);
      if (id.equals("USLT")) return commText(raw);   // USLT has the same layout as COMM (encoding, language, description, text)
      if (id.equals("TXXX") && tx == null && isLyricTxxx(txxxDesc(raw))) { String v = frameText(raw, major); int z = v == null ? -1 : v.indexOf('\u0000'); tx = z >= 0 ? v.substring(z + 1) : v; }
      p += 10 + fs;
    }
    return tx;
  }
  /* ---------------- v347: the cover picture INSIDE the file ---------------- */
  static final class Pic { String mime = ""; byte[] data = new byte[0]; int type = 3; Pic() { } Pic(byte[] d) { data = d == null ? new byte[0] : d; mime = imageMime(data); } }
  static String imageMime(byte[] d) {
    if (d.length > 8 && (d[0] & 0xFF) == 0x89 && d[1] == 'P' && d[2] == 'N' && d[3] == 'G') return "image/png";
    if (d.length > 3 && (d[0] & 0xFF) == 0xFF && (d[1] & 0xFF) == 0xD8) return "image/jpeg";
    return "";
  }
  /** width, height, bits per pixel of a PNG / JPEG ({0,0,0} when not found) */
  static int[] imageSize(byte[] d) {
    try {
      if ("image/png".equals(imageMime(d)) && d.length > 26) { int ct = d[25] & 0xFF, ch = ct == 2 ? 3 : ct == 4 ? 2 : ct == 6 ? 4 : 1; return new int[] { (int) u32(d, 16), (int) u32(d, 20), (d[24] & 0xFF) * ch }; }
      if ("image/jpeg".equals(imageMime(d))) {
        int p = 2;
        while (p + 9 < d.length) {
          if ((d[p] & 0xFF) != 0xFF) { p++; continue; }
          int m = d[p + 1] & 0xFF; if (m == 0xFF) { p++; continue; }
          if (m == 0xD8 || (m >= 0xD0 && m <= 0xD7) || m == 0x01) { p += 2; continue; }
          int len = ((d[p + 2] & 0xFF) << 8) | (d[p + 3] & 0xFF);
          if (m >= 0xC0 && m <= 0xCF && m != 0xC4 && m != 0xC8 && m != 0xCC) return new int[] { ((d[p + 7] & 0xFF) << 8) | (d[p + 8] & 0xFF), ((d[p + 5] & 0xFF) << 8) | (d[p + 6] & 0xFF), (d[p + 4] & 0xFF) * (d[p + 9] & 0xFF) };
          p += 2 + len;
        }
      }
    } catch (RuntimeException ignored) { }
    return new int[] { 0, 0, 0 };
  }
  /** a FLAC PICTURE block body (also what Ogg keeps, base64, in METADATA_BLOCK_PICTURE) */
  static byte[] flacPictureBody(Pic p) {
    byte[] mime = imageMime(p.data).getBytes(StandardCharsets.ISO_8859_1); int[] s = imageSize(p.data);
    ByteArrayOutputStream o = new ByteArrayOutputStream(); java.io.DataOutputStream w = new java.io.DataOutputStream(o);
    try { w.writeInt(3); w.writeInt(mime.length); w.write(mime); w.writeInt(0); w.writeInt(s[0]); w.writeInt(s[1]); w.writeInt(s[2]); w.writeInt(0); w.writeInt(p.data.length); w.write(p.data); } catch (IOException ignored) { }
    return o.toByteArray();
  }
  /** a picture block body that is the FRONT cover (type 3), or "other" (0) which many taggers use for the cover */
  static boolean isFrontPic(byte[] body) { if (body == null || body.length < 4) return true; int t = (int) u32(body, 0); return t == 3 || t == 0; }
  static Pic parsePictureBody(byte[] b) {
    try { Pic p = new Pic(); p.type = (int) u32(b, 0); int ml = (int) u32(b, 4); p.mime = new String(b, 8, ml, StandardCharsets.ISO_8859_1); int q = 8 + ml; int dl = (int) u32(b, q); q += 4 + dl + 16; int n = (int) u32(b, q); q += 4; p.data = slice(b, q, q + n); return p; }
    catch (RuntimeException e) { return null; }
  }
  /** APIC: encoding 0, mime, picture type 3 (front cover), empty description, the picture */
  static byte[] apicFrame(Pic p, int major) {
    byte[] mime = imageMime(p.data).getBytes(StandardCharsets.ISO_8859_1); int n = 1 + mime.length + 1 + 1 + 1 + p.data.length;
    byte[] f = new byte[10 + n]; f[0] = 'A'; f[1] = 'P'; f[2] = 'I'; f[3] = 'C';
    byte[] sz = major == 4 ? syncsafeBytes(n) : new byte[] { (byte) (n >>> 24), (byte) (n >>> 16), (byte) (n >>> 8), (byte) n }; System.arraycopy(sz, 0, f, 4, 4);
    int q = 10; f[q++] = 0; System.arraycopy(mime, 0, f, q, mime.length); q += mime.length; f[q++] = 0; f[q++] = 3; f[q++] = 0; System.arraycopy(p.data, 0, f, q, p.data.length);
    return f;
  }
  /** the picture type of an APIC frame (raw = header + body); -1 when broken */
  static int apicType(byte[] raw) { try { int q = 11; while (raw[q] != 0) q++; return raw[q + 1] & 0xFF; } catch (RuntimeException e) { return -1; } }
  static Pic apicPic(byte[] raw) {
    try { int enc = raw[10] & 0xFF, q = 11; int s = q; while (raw[q] != 0) q++; Pic p = new Pic(); p.mime = new String(raw, s, q - s, StandardCharsets.ISO_8859_1); q++; p.type = raw[q++] & 0xFF;
      if (enc == 1 || enc == 2) { while (!(raw[q] == 0 && raw[q + 1] == 0)) q += 2; q += 2; } else { while (raw[q] != 0) q++; q++; }
      p.data = slice(raw, q, raw.length); return p; } catch (RuntimeException e) { return null; }
  }
  static byte[] freeItem(String name, String v) { return box("----", box("mean", new byte[] { 0, 0, 0, 0 }, "com.apple.iTunes".getBytes(L1)), box("name", new byte[] { 0, 0, 0, 0 }, name.getBytes(L1)), box("data", new byte[] { 0, 0, 0, 1, 0, 0, 0, 0 }, v.getBytes(StandardCharsets.UTF_8))); }
  /** the front cover inside the file (type 3 first), or null */
  static Pic readCover(InputStream in0, String kind) throws IOException {
    DataInputStream in = new DataInputStream(in0); List<Pic> all = new ArrayList<>();
    if ("flac".equals(kind)) {
      byte[] m = new byte[4]; in.readFully(m); boolean last = false; int guard = 0;
      while (!last && ++guard < 4096) { int h = in.readUnsignedByte(); last = (h & 0x80) != 0; int len = (in.readUnsignedByte() << 16) | (in.readUnsignedByte() << 8) | in.readUnsignedByte(); byte[] b = new byte[len]; in.readFully(b); if ((h & 0x7F) == 6) { Pic p = parsePictureBody(b); if (p != null) all.add(p); } }
    } else if ("ogg".equals(kind)) {
      OggHead h = oggHead(in); byte[] cp = h.packets.get(0); List<String> cs = new ArrayList<>(); readVorbis(slice(cp, h.opus ? 8 : 7, cp.length), cs);
      for (String c : cs) if (c.toUpperCase(java.util.Locale.ROOT).startsWith("METADATA_BLOCK_PICTURE=")) { byte[] b = b64dec(c.substring(c.indexOf('=') + 1)); Pic p = b == null ? null : parsePictureBody(b); if (p != null) all.add(p); }
    } else if ("wav".equals(kind)) {   // v357: the APIC frames of the WAV's ID3 tag
      byte[] t = wavTagChunks(in)[0]; return t == null || t.length < 10 ? null : readCover(new ByteArrayInputStream(t), "mp3");
    } else if ("mp3".equals(kind)) {
      byte[] hd = new byte[10]; if (readUpTo(in, hd) < 10 || hd[0] != 'I' || hd[1] != 'D' || hd[2] != '3') return null;
      int major = hd[3]; byte[] tag = new byte[syncsafe(hd, 6)]; in.readFully(tag); int p = 0;
      while (p + 10 <= tag.length && tag[p] != 0) { String id = new String(tag, p, 4, StandardCharsets.ISO_8859_1); int fs = major == 4 ? syncsafe(tag, p + 4) : (int) u32(tag, p + 4); if (fs <= 0 || p + 10 + fs > tag.length) break; if (id.equals("APIC")) { Pic pc = apicPic(slice(tag, p, p + 10 + fs)); if (pc != null) all.add(pc); } p += 10 + fs; }
    } else if ("mp4".equals(kind)) {
      for (Hdr h; (h = readHdr(in)) != null; ) {
        if (h.size == 0) break; if (!"moov".equals(h.type)) { skipN(in, h.size - h.hl); continue; }
        byte[] b = new byte[(int) (h.size - h.hl)]; in.readFully(b);
        Box udta = find(boxes(b, 0, b.length), "udta"); if (udta == null) break; Box meta = find(boxes(b, udta.start + udta.hl, udta.end), "meta"); if (meta == null) break;
        int off = meta.start + meta.hl; Box ilst = find(boxes(b, off + (u32(b, off) == 0 ? 4 : 0), meta.end), "ilst"); if (ilst == null) break;
        for (Box it : boxes(b, ilst.start + ilst.hl, ilst.end)) if ("covr".equals(it.type)) for (Box d : boxes(b, it.start + it.hl, it.end)) if ("data".equals(d.type) && d.end - d.start > d.hl + 8) { Pic pc = new Pic(slice(b, d.start + d.hl + 8, d.end)); all.add(pc); }
        break;
      }
    }
    for (Pic p : all) if (p.type == 3) return p;
    return all.isEmpty() ? null : all.get(0);
  }
  private static final char[] B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".toCharArray();
  /** base64 (java.util.Base64 is Android 8+, the app runs on 5.1) */
  static String b64enc(byte[] d) {
    StringBuilder s = new StringBuilder((d.length + 2) / 3 * 4);
    for (int i = 0; i < d.length; i += 3) { int n = (d[i] & 0xFF) << 16 | (i + 1 < d.length ? (d[i + 1] & 0xFF) << 8 : 0) | (i + 2 < d.length ? d[i + 2] & 0xFF : 0);
      s.append(B64[n >>> 18 & 63]).append(B64[n >>> 12 & 63]).append(i + 1 < d.length ? B64[n >>> 6 & 63] : '=').append(i + 2 < d.length ? B64[n & 63] : '='); }
    return s.toString();
  }
  static byte[] b64dec(String s) {
    int[] v = new int[128]; java.util.Arrays.fill(v, -1); for (int i = 0; i < 64; i++) v[B64[i]] = i; v['-'] = 62; v['_'] = 63;
    ByteArrayOutputStream o = new ByteArrayOutputStream(); int acc = 0, bits = 0;
    for (int i = 0; i < s.length(); i++) { char c = s.charAt(i); if (c == '=') break; if (c >= 128 || v[c] < 0) { if (Character.isWhitespace(c)) continue; return null; } acc = acc << 6 | v[c]; bits += 6; if (bits >= 8) { bits -= 8; o.write(acc >>> bits & 0xFF); } }
    return o.toByteArray();
  }

  /* ---------------- v346 (owner review: "check the audio is unchanged before replacing the song, at runtime") ---------------- */
  /** SHA-256 of a whole stream, as hex */
  static String sha256(InputStream in) throws IOException {
    java.security.MessageDigest md; try { md = java.security.MessageDigest.getInstance("SHA-256"); } catch (java.security.NoSuchAlgorithmException e) { throw new IOException(e); }
    byte[] buf = new byte[65536]; for (int n; (n = in.read(buf)) > 0; ) md.update(buf, 0, n);
    return hex(md.digest());
  }
  private static String hex(byte[] d) { StringBuilder s = new StringBuilder(); for (byte b : d) s.append(String.format("%02x", b & 0xFF)); return s.toString(); }
  /** SHA-256 of ONLY the music in the file, not the tags: FLAC after its metadata blocks, MP3 / raw AAC after the ID3v2 tag, MP4 the "mdat" boxes,
   *  Ogg every audio page (its data, lacing, position and stream number; not the page number / checksum, which a re-paged header may renumber).
   *  The same before and after a tag write = the audio was not touched. */
  static String audioDigest(InputStream in0, String kind) throws IOException {
    java.security.MessageDigest md; try { md = java.security.MessageDigest.getInstance("SHA-256"); } catch (java.security.NoSuchAlgorithmException e) { throw new IOException(e); }
    DataInputStream in = new DataInputStream(in0); byte[] buf = new byte[65536];
    if ("flac".equals(kind)) {
      byte[] m = new byte[4]; in.readFully(m); boolean last = false; int guard = 0;
      while (!last) { if (++guard > 4096) throw new Unsupported("too many FLAC blocks"); int h = in.readUnsignedByte(); last = (h & 0x80) != 0; int len = (in.readUnsignedByte() << 16) | (in.readUnsignedByte() << 8) | in.readUnsignedByte(); skipN(in, len); }
      for (int n; (n = in.read(buf)) > 0; ) md.update(buf, 0, n);
    } else if ("mp3".equals(kind)) {
      in.mark(16); byte[] h = new byte[10]; int got = readUpTo(in, h);
      if (got == 10 && h[0] == 'I' && h[1] == 'D' && h[2] == '3') { skipN(in, syncsafe(h, 6) + ((h[5] & 0x10) != 0 ? 10 : 0)); } else md.update(h, 0, got);
      for (int n; (n = in.read(buf)) > 0; ) md.update(buf, 0, n);
    } else if ("mp4".equals(kind)) {
      for (Hdr h; (h = readHdr(in)) != null; ) {
        boolean audio = "mdat".equals(h.type);
        if (h.size == 0) { if (audio) for (int n; (n = in.read(buf)) > 0; ) md.update(buf, 0, n); break; }
        long left = h.size - h.hl;
        while (left > 0) { int n = in.read(buf, 0, (int) Math.min(buf.length, left)); if (n < 0) throw new EOFException(); if (audio) md.update(buf, 0, n); left -= n; }
      }
    } else if ("ogg".equals(kind)) {
      OggHead hd = oggHead(in);
      for (Page p; (p = readPage(in)) != null; ) { md.update(p.raw, 0, 18); md.update(p.raw, 26, p.raw.length - 26); }
    } else if ("wav".equals(kind)) {   // v357: the "fmt " and "data" chunks (the sound and how to play it), wherever they are in the file
      byte[] h = new byte[12]; if (readUpTo(in, h) < 12 || !isWavHead(h)) throw new Unsupported("not a WAV file");
      byte[] ch = new byte[8]; boolean any = false;
      while (readUpTo(in, ch) == 8) {
        String id = new String(ch, 0, 4, StandardCharsets.ISO_8859_1); long left = le32(ch, 4) & 0xFFFFFFFFL, pad = left & 1; boolean audio = id.equals("data") || id.equals("fmt ");
        if (audio) { any = true; md.update(ch, 0, 4); while (left > 0) { int n = in.read(buf, 0, (int) Math.min(buf.length, left)); if (n < 0) throw new EOFException(); md.update(buf, 0, n); left -= n; } if (pad > 0) in.read(); }
        else { try { skipFast(in, left + pad); } catch (EOFException e) { break; } }
      }
      if (!any) throw new Unsupported("this WAV file has no sound");
    } else throw new Unsupported("unknown kind");
    return hex(md.digest());
  }

  /** v345: the tags the app edits, as the file has them now (from read()): title, artist, album, albumArtist, genre, year, track, composer, lyricist, disc, comment */
  static Map<String, String> fields(List<String> lines, String kind) {
    Map<String, String> o = new LinkedHashMap<>(); boolean id3 = "mp3".equals(kind) || "wav".equals(kind);   // v357: WAV tags are ID3 frames too
    String[][] m = id3 ? new String[][] { { "TIT2", "title" }, { "TPE1", "artist" }, { "TALB", "album" }, { "TPE2", "albumArtist" }, { "TCON", "genre" }, { "TDRC", "year" }, { "TYER", "year" }, { "TRCK", "track" }, { "TCOM", "composer" }, { "TEXT", "lyricist" }, { "TPOS", "disc" }, { "COMM", "comment" }, { "TPUB", "label" } }
      : new String[][] { { "TITLE", "title" }, { "ARTIST", "artist" }, { "ALBUM", "album" }, { "ALBUMARTIST", "albumArtist" }, { "ALBUM ARTIST", "albumArtist" }, { "GENRE", "genre" }, { "DATE", "year" }, { "YEAR", "year" }, { "TRACKNUMBER", "track" }, { "COMPOSER", "composer" }, { "LYRICIST", "lyricist" }, { "DISCNUMBER", "disc" }, { "COMMENT", "comment" }, { "DESCRIPTION", "comment" }, { "LABEL", "label" }, { "ORGANIZATION", "label" }, { "PUBLISHER", "label" } };
    for (String[] k : m) {
      List<String> vals = new ArrayList<>();
      for (String l : lines) { int eq = l.indexOf('='); if (eq <= 0 || !l.substring(0, eq).equalsIgnoreCase(k[0])) continue; String v = l.substring(eq + 1).trim(); if (!v.isEmpty() && !(v.startsWith("<") && v.endsWith(" bytes>")) && !vals.contains(v)) vals.add(v); }
      if (vals.isEmpty() || o.containsKey(k[1])) continue;
      StringBuilder sj = new StringBuilder(); for (String v : vals) { if (sj.length() > 0) sj.append("; "); sj.append(v); } o.put(k[1], sj.toString());   /* v347: no String.join (Android 8+) */   // a Vorbis field given more than once (two ARTIST comments) shows as one line
    }
    return o;
  }
  @SuppressWarnings("unused") private static void eof() throws EOFException { throw new EOFException(); }
}
