"""AI-sandbox only. v324: compiles native-android/TagWriter.java (pure java.io, no Android) and RUNS it on made-up FLAC and MP3 files:
the new tags are read back, the other tags, the picture block / APIC frame and every audio byte must be unchanged. Run: python3 tests/java-probe-tagwriter.py"""
import pathlib, subprocess, sys, tempfile
ROOT = pathlib.Path(__file__).resolve().parent.parent
tmp = pathlib.Path(tempfile.mkdtemp()); src = tmp / 'src' / 'com' / 'liquid' / 'flacplayer'; src.mkdir(parents=True)
(src / 'TagWriter.java').write_text((ROOT / 'native-android' / 'TagWriter.java').read_text(encoding='utf-8'))
(src / 'Harness.java').write_text(r'''package com.liquid.flacplayer;
import java.io.*; import java.util.*; import java.nio.charset.StandardCharsets;
public class Harness {
  static int fails = 0; static void check(boolean ok, String what) { System.out.println((ok ? "ok   " : "FAIL ") + what); if (!ok) fails++; }
  static byte[] le(int v) { return new byte[] { (byte) v, (byte) (v >> 8), (byte) (v >> 16), (byte) (v >> 24) }; }
  static byte[] block(int type, boolean last, byte[] b) { ByteArrayOutputStream o = new ByteArrayOutputStream(); o.write((last ? 0x80 : 0) | type); o.write(b.length >> 16); o.write(b.length >> 8); o.write(b.length); o.write(b, 0, b.length); return o.toByteArray(); }
  static byte[] vc(String vendor, String... c) throws IOException { ByteArrayOutputStream o = new ByteArrayOutputStream(); byte[] v = vendor.getBytes(StandardCharsets.UTF_8); o.write(le(v.length)); o.write(v); o.write(le(c.length)); for (String x : c) { byte[] b = x.getBytes(StandardCharsets.UTF_8); o.write(le(b.length)); o.write(b); } return o.toByteArray(); }
  static byte[] cat(byte[]... a) throws IOException { ByteArrayOutputStream o = new ByteArrayOutputStream(); for (byte[] b : a) o.write(b); return o.toByteArray(); }
  static boolean endsWith(byte[] a, byte[] tail) { if (tail.length > a.length) return false; for (int i = 0; i < tail.length; i++) if (a[a.length - tail.length + i] != tail[i]) return false; return true; }
  static boolean contains(byte[] a, byte[] x) { outer: for (int i = 0; i + x.length <= a.length; i++) { for (int j = 0; j < x.length; j++) if (a[i + j] != x[j]) continue outer; return true; } return false; }
  public static void main(String[] a) throws Exception {
    byte[] audio = new byte[50000]; new Random(3).nextBytes(audio); audio[0] = (byte) 0xFF; audio[1] = (byte) 0xF8;
    byte[] pic = new byte[3000]; new Random(9).nextBytes(pic);
    byte[] flac = cat("fLaC".getBytes(), block(0, false, new byte[34]), block(4, false, vc("ref libFLAC", "TITLE=Old", "ARTIST=A1", "ARTIST=A2", "LYRICS=la la", "REPLAYGAIN_TRACK_GAIN=-6.2 dB", "YEAR=1999")), block(6, false, pic), block(1, true, new byte[100]), audio);
    Map<String, String> t = new LinkedHashMap<>(); t.put("title", "New Title é"); t.put("artist", "Ava Moon"); t.put("year", "2021"); t.put("genre", "");
    ByteArrayOutputStream o = new ByteArrayOutputStream(); TagWriter.rewrite(new ByteArrayInputStream(flac), o, "flac", t); byte[] nf = o.toByteArray();
    List<String> c = TagWriter.read(new ByteArrayInputStream(nf), "flac"); System.out.println("  flac comments " + c);
    check(c.contains("TITLE=New Title é") && !c.contains("TITLE=Old"), "FLAC title replaced (UTF-8)");
    check(c.contains("ARTIST=Ava Moon") && !c.contains("ARTIST=A1") && !c.contains("ARTIST=A2"), "FLAC every old ARTIST replaced");
    check(c.contains("DATE=2021") && !c.contains("YEAR=1999"), "FLAC year -> DATE, old YEAR gone");
    check(c.contains("LYRICS=la la") && c.contains("REPLAYGAIN_TRACK_GAIN=-6.2 dB"), "FLAC other comments kept (lyrics, ReplayGain)");
    check(endsWith(nf, audio), "FLAC audio unchanged, byte for byte");
    check(contains(nf, pic), "FLAC picture block kept");
    check(nf[4] == 0 && (nf[4] & 0x80) == 0, "FLAC STREAMINFO still first");
    o = new ByteArrayOutputStream(); TagWriter.rewrite(new ByteArrayInputStream(nf), o, "flac", Collections.singletonMap("album", "X")); byte[] nf2 = o.toByteArray();
    check(TagWriter.read(new ByteArrayInputStream(nf2), "flac").contains("ALBUM=X") && endsWith(nf2, audio), "FLAC can be edited again");
    boolean threw = false; try { TagWriter.rewrite(new ByteArrayInputStream("RIFFxxxx".getBytes()), new ByteArrayOutputStream(), "flac", t); } catch (TagWriter.Unsupported e) { threw = true; } check(threw, "not a FLAC file -> clear error");
    // MP3 with an ID3v2.3 tag: TIT2 + APIC + USLT
    ByteArrayOutputStream tag = new ByteArrayOutputStream();
    tag.write(frame3("TIT2", cat(new byte[] { 0 }, "Old".getBytes())));
    tag.write(frame3("APIC", pic)); tag.write(frame3("USLT", cat(new byte[] { 0 }, "eng".getBytes(), new byte[] { 0 }, "words".getBytes())));
    tag.write(new byte[500]);
    byte[] tb = tag.toByteArray(); byte[] mp3audio = new byte[40000]; new Random(5).nextBytes(mp3audio); mp3audio[0] = (byte) 0xFF; mp3audio[1] = (byte) 0xFB;
    byte[] mp3 = cat(new byte[] { 'I', 'D', '3', 3, 0, 0 }, ss(tb.length), tb, mp3audio);
    o = new ByteArrayOutputStream(); TagWriter.rewrite(new ByteArrayInputStream(mp3), o, "mp3", t); byte[] nm = o.toByteArray();
    List<String> f = TagWriter.read(new ByteArrayInputStream(nm), "mp3"); System.out.println("  mp3 frames " + f);
    check(f.contains("TIT2=New Title é") && f.contains("TPE1=Ava Moon") && f.contains("TYER=2021"), "MP3 v2.3 text frames written (UTF-16)");
    check(f.stream().anyMatch(x -> x.startsWith("APIC=")) && f.stream().anyMatch(x -> x.startsWith("USLT=")), "MP3 cover (APIC) and lyrics (USLT) kept");
    check(f.stream().filter(x -> x.startsWith("TIT2=")).count() == 1, "MP3 only one title");
    check(endsWith(nm, mp3audio), "MP3 audio unchanged, byte for byte");
    // MP3 with no tag at all
    o = new ByteArrayOutputStream(); TagWriter.rewrite(new ByteArrayInputStream(mp3audio), o, "mp3", t); byte[] nn = o.toByteArray();
    check(TagWriter.read(new ByteArrayInputStream(nn), "mp3").contains("TIT2=New Title é") && endsWith(nn, mp3audio), "MP3 without a tag gets one, audio kept");
    // v2.4
    byte[] tb4 = cat(frame4("TIT2", cat(new byte[] { 3 }, "Old".getBytes())), frame4("TDRC", cat(new byte[] { 3 }, "1990".getBytes())), new byte[100]);
    byte[] mp34 = cat(new byte[] { 'I', 'D', '3', 4, 0, 0 }, ss(tb4.length), tb4, mp3audio);
    o = new ByteArrayOutputStream(); TagWriter.rewrite(new ByteArrayInputStream(mp34), o, "mp3", t); byte[] n4 = o.toByteArray();
    List<String> f4 = TagWriter.read(new ByteArrayInputStream(n4), "mp3"); System.out.println("  mp3 v2.4 frames " + f4);
    check(f4.contains("TIT2=New Title é") && f4.contains("TDRC=2021") && !f4.contains("TDRC=1990") && endsWith(n4, mp3audio), "MP3 v2.4 (UTF-8, TDRC) works");
    threw = false; try { TagWriter.rewrite(new ByteArrayInputStream(cat(new byte[] { 'I', 'D', '3', 2, 0, 0 }, ss(10), new byte[10], mp3audio)), new ByteArrayOutputStream(), "mp3", t); } catch (TagWriter.Unsupported e) { threw = true; } check(threw, "old ID3v2.2 -> clear error, file untouched");
    // v326: embedded lyrics (owner: save edited lyrics INTO the song, like Musicolet)
    String lyr = "[ar:X]\n[00:09.21]v1: <00:09.214>hey <00:09.500>you\n[00:12.00]second é line";
    o = new ByteArrayOutputStream(); TagWriter.rewrite(new ByteArrayInputStream(nf), o, "flac", Collections.singletonMap("lyrics", lyr)); byte[] fl = o.toByteArray(); List<String> fc = TagWriter.read(new ByteArrayInputStream(fl), "flac");
    check(fc.contains("LYRICS=" + lyr) && fc.stream().filter(s -> s.toUpperCase().contains("LYRIC") && !s.toUpperCase().startsWith("LYRICIST")).count() == 1, "FLAC lyrics written: one LYRICS comment, old one gone");
    check(fc.contains("TITLE=New Title é") && endsWith(fl, audio) && contains(fl, pic), "FLAC lyrics write keeps title, audio and picture");
    o = new ByteArrayOutputStream(); TagWriter.rewrite(new ByteArrayInputStream(nm), o, "mp3", Collections.singletonMap("lyrics", lyr)); byte[] ml = o.toByteArray(); List<String> mc = TagWriter.read(new ByteArrayInputStream(ml), "mp3");
    check(mc.stream().filter(s -> s.startsWith("USLT=")).count() == 1 && mc.contains("TIT2=New Title é") && mc.stream().anyMatch(s -> s.startsWith("APIC=")) && endsWith(ml, mp3audio), "MP3 v2.3: one new USLT, title / cover / audio kept");
    check(new String(ml, java.nio.charset.StandardCharsets.UTF_16LE).contains("second é line") || containsU16(ml, "second é line"), "MP3 v2.3 USLT holds the text (UTF-16)");
    o = new ByteArrayOutputStream(); TagWriter.rewrite(new ByteArrayInputStream(n4), o, "mp3", Collections.singletonMap("lyrics", lyr)); byte[] m4 = o.toByteArray();
    check(contains(m4, ("USLT").getBytes()) && contains(m4, lyr.getBytes(java.nio.charset.StandardCharsets.UTF_8)) && endsWith(m4, mp3audio), "MP3 v2.4 USLT holds the text (UTF-8)");
    o = new ByteArrayOutputStream(); TagWriter.rewrite(new ByteArrayInputStream(fl), o, "flac", Collections.singletonMap("lyrics", "")); check(TagWriter.read(new ByteArrayInputStream(o.toByteArray()), "flac").stream().noneMatch(s -> s.startsWith("LYRICS=")), "empty lyrics remove them");
    check(TagWriter.isLyricKey("UNSYNCEDLYRICS") && TagWriter.isLyricKey("SYNCED LYRICS") && !TagWriter.isLyricKey("LYRICIST"), "lyrics keys found, LYRICIST kept");
    if (fails > 0) { System.out.println(fails + " FAILED"); System.exit(1); } System.out.println("TAGWRITER OK");
  }
  static boolean containsU16(byte[] h, String s) { try { return contains(h, s.getBytes("UTF-16LE")); } catch (Exception e) { return false; } }
  static byte[] ss(int v) { return new byte[] { (byte) ((v >> 21) & 0x7F), (byte) ((v >> 14) & 0x7F), (byte) ((v >> 7) & 0x7F), (byte) (v & 0x7F) }; }
  static byte[] frame3(String id, byte[] b) throws IOException { return cat(id.getBytes(), new byte[] { (byte) (b.length >>> 24), (byte) (b.length >>> 16), (byte) (b.length >>> 8), (byte) b.length, 0, 0 }, b); }
  static byte[] frame4(String id, byte[] b) throws IOException { return cat(id.getBytes(), ss(b.length), new byte[] { 0, 0 }, b); }
}''')
(tmp / 'out').mkdir()
r = subprocess.run(['java', '--module', 'jdk.compiler/com.sun.tools.javac.Main', '-proc:none', '-encoding', 'UTF-8', '-d', str(tmp / 'out')] + [str(p) for p in (tmp / 'src').rglob('*.java')], capture_output=True, text=True)
if r.returncode: print(r.stdout + r.stderr); print('JAVA PROBE FAILED (compile)'); sys.exit(1)
r = subprocess.run(['java', '-Dfile.encoding=UTF-8', '-cp', str(tmp / 'out'), 'com.liquid.flacplayer.Harness'], capture_output=True, text=True); print(r.stdout + r.stderr)
sys.exit(r.returncode)
