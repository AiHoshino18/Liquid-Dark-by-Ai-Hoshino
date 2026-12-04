"""AI-sandbox only. v330: SIMULATES the real PlaybackService crossfade engine (xfStudy / xfStep / warm helper / xfBegin / xfKill) on a virtual clock:
fake players whose position moves with time, a real Handler queue with delays, the real AudioEdges plans. EdgeScanner is replaced by a stand-in that
hands over chosen "listening" results (the real decoding is checked by java-probe-audioedges.py). Proves the timing: the helper is buffered silently
before the blend, the blend starts at the planned moment, the next song starts at its music, nothing is created when the next song is the album's
next track, a seek drops the buffered helper, and with no listening result the plain timing is used without waiting.
Run: python3 tests/java-probe-crossfade-sim.py"""
import json, pathlib, subprocess, sys, tempfile
ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent)); import java_stubs_v324
s = (ROOT / 'tests' / 'java-probe-earphones.py').read_text(encoding='utf-8')
i = s.index("STUBS = json.loads(r'''") + len("STUBS = json.loads(r'''"); STUBS = json.loads(s[i:s.index("''')", i)]); java_stubs_v324.add(STUBS)
del STUBS['Harness.java']
STUBS['android/os/SystemClock.java'] = 'package android.os; public class SystemClock { public static long now = 1000; public static long elapsedRealtime(){return now;} }'
STUBS['android/os/Handler.java'] = '''package android.os; import java.util.*;
public class Handler { static final List<Object[]> q = new ArrayList<>(); public Handler(Looper l){}
  public boolean post(Runnable r){ q.add(new Object[]{r, SystemClock.now}); return true; } public boolean postDelayed(Runnable r,long d){ q.add(new Object[]{r, SystemClock.now + d}); return true; }
  public void removeCallbacks(Runnable r){ q.removeIf(o -> o[0] == r); }
  public static void runDue(){ for (int guard = 0; guard < 1000; guard++) { Object[] due = null; for (Object[] o : q) if ((long) o[1] <= SystemClock.now && (due == null || (long) o[1] < (long) due[1])) due = o; if (due == null) return; q.remove(due); ((Runnable) due[0]).run(); } }
  public static void runAll(){ runDue(); } }'''
STUBS['android/net/Uri.java'] = 'package android.net; public class Uri { String s = ""; public static Uri fromFile(java.io.File f){return null;} public static Uri parse(String s){Uri u = new Uri(); u.s = s; return u;} public static String decode(String s){return s;} public String getScheme(){return null;} public String getPath(){return null;} public String toString(){return s;} }'
STUBS['org/json/JSONObject.java'] = '''package org.json; import java.util.*; public class JSONObject { final Map<String,Object> m = new HashMap<>(); public JSONObject(){} public JSONObject(String s) throws JSONException {}
  public JSONObject put(String k,Object v) throws JSONException {m.put(k,v); return this;} public JSONObject put(String k,long v) throws JSONException {m.put(k,v); return this;} public JSONObject put(String k,int v) throws JSONException {m.put(k,v); return this;}
  public String optString(String k){return m.containsKey(k) ? String.valueOf(m.get(k)) : "";} public String optString(String k,String d){return m.containsKey(k) ? String.valueOf(m.get(k)) : d;}
  public int optInt(String k,int d){return m.get(k) instanceof Number ? ((Number) m.get(k)).intValue() : d;} public long optLong(String k,long d){return m.get(k) instanceof Number ? ((Number) m.get(k)).longValue() : d;}
  public double optDouble(String k,double d){return m.get(k) instanceof Number ? ((Number) m.get(k)).doubleValue() : d;} public boolean optBoolean(String k,boolean d){return m.get(k) instanceof Boolean ? (Boolean) m.get(k) : d;}
  public JSONArray optJSONArray(String k){return null;} public JSONObject optJSONObject(String k){return null;} public JSONArray getJSONArray(String k) throws JSONException {return null;} public String toString(){return m.toString();} }'''
STUBS['androidx/media3/common/PlaybackParameters.java'] = 'package androidx.media3.common; public final class PlaybackParameters { public final float speed, pitch; public PlaybackParameters(float s,float p){ speed = s; pitch = p; } }'
STUBS['androidx/media3/common/Metadata.java'] = 'package androidx.media3.common; public final class Metadata { public interface Entry {} final java.util.List<Entry> l = new java.util.ArrayList<>(); public Metadata(){} public Metadata(String... texts){ for (String t : texts) l.add(new Entry(){ public String toString(){ return t; } }); } public int length(){return l.size();} public Entry get(int i){return l.get(i);} }'
mi = STUBS['androidx/media3/common/MediaItem.java']
STUBS['androidx/media3/common/MediaItem.java'] = mi.replace('public static class LocalConfiguration { public final android.net.Uri uri=null; } public final String mediaId=""; public final LocalConfiguration localConfiguration=null; public final MediaMetadata mediaMetadata=null; ',
  'public static class LocalConfiguration { public final android.net.Uri uri; LocalConfiguration(android.net.Uri u){uri=u;} } public final String mediaId; public final LocalConfiguration localConfiguration; public final MediaMetadata mediaMetadata; '
  'public MediaItem(){ mediaId=""; localConfiguration=null; mediaMetadata=null; } public MediaItem(String uri, MediaMetadata md){ mediaId=uri; localConfiguration=new LocalConfiguration(android.net.Uri.parse(uri)); mediaMetadata=md; } ')
assert mi != STUBS['androidx/media3/common/MediaItem.java']
md = STUBS['androidx/media3/common/MediaMetadata.java']
STUBS['androidx/media3/common/MediaMetadata.java'] = md.replace('MediaMetadata(){title=artist=albumTitle=albumArtist=null;trackNumber=null;artworkUri=null;}', 'MediaMetadata(){title=artist=albumTitle=albumArtist=null;trackNumber=null;artworkUri=null;} public MediaMetadata(String album, Integer no){title=artist=albumArtist=null; albumTitle=album; trackNumber=no; artworkUri=null;}')
assert md != STUBS['androidx/media3/common/MediaMetadata.java']
ex = STUBS['androidx/media3/exoplayer/ExoPlayer.java']
STUBS['androidx/media3/exoplayer/ExoPlayer.java'] = ex.replace('public ExoPlayer build(){return fake;}', 'public static java.util.function.Supplier<ExoPlayer> more; static int n; public ExoPlayer build(){ return n++ == 0 || more == null ? fake : more.get(); }')
assert ex != STUBS['androidx/media3/exoplayer/ExoPlayer.java']
EDGE = '''package com.liquid.flacplayer; import java.util.*;
final class EdgeScanner { interface Done<T> { void got(T r); } static final Map<String, AudioEdges.Tail> T = new HashMap<>(); static final Map<String, AudioEdges.Head> H = new HashMap<>(); static final List<String> asked = new ArrayList<>();
  EdgeScanner(android.content.Context c) {} void tail(String u, Done<AudioEdges.Tail> d) { asked.add("t:" + u); d.got(T.get(u)); } void head(String u, Done<AudioEdges.Head> d) { asked.add("h:" + u); d.got(H.get(u)); } void shutdown() {} }'''
HARNESS = r'''package com.liquid.flacplayer; import androidx.media3.common.*; import androidx.media3.exoplayer.ExoPlayer; import java.util.*; import android.os.*;
public class Sim {
  static class Fake implements ExoPlayer {
    final String name; List<MediaItem> items = new ArrayList<>(); List<Long> durs = new ArrayList<>(); int cur = 0; long pos = 0; boolean pwr = false, prepared = false, released = false; float vol = 1; List<Player.Listener> ls = new ArrayList<>(); List<String> log = new ArrayList<>();
    Fake(String n) { name = n; }
    void ev(String s) { log.add(SystemClock.now + ":" + s); }
    public int getAudioSessionId(){return 1;} public void seekToDefaultPosition(int i){}
    public void play(){ pwr = true; ev("play"); } public void pause(){ pwr = false; ev("pause"); } public void prepare(){ prepared = true; ev("prepare"); }
    public boolean isPlaying(){ return pwr && prepared && !released; } public boolean getPlayWhenReady(){ return pwr; } public void setPlayWhenReady(boolean b){ pwr = b; }
    public int getPlaybackState(){ return 3; } public int getMediaItemCount(){ return items.size(); } public int getCurrentMediaItemIndex(){ return cur; }
    public MediaItem getMediaItemAt(int i){ return items.get(i); } public MediaItem getCurrentMediaItem(){ return items.isEmpty() ? null : items.get(cur); }
    public long getCurrentPosition(){ return pos; } public long getDuration(){ return durs.isEmpty() ? C.TIME_UNSET : durs.get(cur); }
    public int getRepeatMode(){ return 0; } public void setRepeatMode(int m){} public void setShuffleModeEnabled(boolean b){}
    public void setMediaItems(List<MediaItem> l,int i,long p){ items = new ArrayList<>(l); cur = i; pos = p; }
    public void setMediaItem(MediaItem m, long p){ items = new ArrayList<>(List.of(m)); durs = new ArrayList<>(List.of(999_999L)); cur = 0; pos = p; ev("setMediaItem@" + p); }
    public void seekToNextMediaItem(){ seekTo(cur + 1, 0); } public void seekToPreviousMediaItem(){} public void seekToPrevious(){} public void seekForward(){} public void seekBack(){}
    public void seekTo(long p){ pos = p; ev("seek@" + p); for (Player.Listener l : new ArrayList<>(ls)) l.onPositionDiscontinuity(null, null, Player.DISCONTINUITY_REASON_SEEK); }
    public void seekTo(int i, long p){ boolean t = i != cur; cur = i; pos = p; ev("seekTo(" + i + "," + p + ")"); if (t) for (Player.Listener l : new ArrayList<>(ls)) l.onMediaItemTransition(items.get(i), 2); }
    public int getNextMediaItemIndex(){ return cur + 1 < items.size() ? cur + 1 : -1; } public boolean hasNextMediaItem(){ return cur + 1 < items.size(); }
    float speed = 1, pitch = 1; boolean skip = false; float minVol = 9, maxVol = -1;
    public void setPlaybackParameters(PlaybackParameters p){ speed = p.speed; pitch = p.pitch; } public void setSkipSilenceEnabled(boolean b){ skip = b; }
    public void setVolume(float v){ vol = v; minVol = Math.min(minVol, v); maxVol = Math.max(maxVol, v); } public void setPauseAtEndOfMediaItems(boolean b){} public MediaMetadata getMediaMetadata(){ MediaItem m = getCurrentMediaItem(); return m == null ? null : m.mediaMetadata; }
    public void addListener(Player.Listener l){ ls.add(l); } public void release(){ released = true; ev("release"); }
  }
  static int fails = 0; static void check(boolean ok, String m) { System.out.println((ok ? "PASS " : "FAIL ") + m); if (!ok) fails++; }
  static List<Fake> helpers = new ArrayList<>();
  static void run(Fake main, long ms) { for (long t = 0; t < ms; t += 10) { SystemClock.now += 10; if (main.isPlaying()) { main.pos += 10; if (main.pos >= main.getDuration() && main.hasNextMediaItem()) { main.cur++; main.pos = 0; main.ev("auto-next"); for (Player.Listener l : new ArrayList<>(main.ls)) l.onMediaItemTransition(main.items.get(main.cur), 1); } } for (Fake h : helpers) if (h.isPlaying()) h.pos += 10; Handler.runDue(); } }
  static AudioEdges.Tail tail(long silence, long fade) { AudioEdges.Tail t = new AudioEdges.Tail(); t.ok = true; t.silenceMs = silence; t.fadeMs = fade; t.natural = fade > 0; return t; }
  static AudioEdges.Head head(long start, boolean soft) { AudioEdges.Head h = new AudioEdges.Head(); h.ok = true; h.startMs = start; h.soft = soft; return h; }
  static String at(Fake f, String what) { for (String s : f.log) if (s.endsWith(":" + what) || s.contains(":" + what)) return s; return null; }
  static long when(String s) { return s == null ? -1 : Long.parseLong(s.substring(0, s.indexOf(':'))); }
  static Fake setup(Fake main, long durA, String albA, Integer noA, String albB, Integer noB) throws Exception { return setup(main, "content://a", "content://b", durA, albA, noA, albB, noB); }
  static Fake setup(Fake main, String ua, String ub, long durA, String albA, Integer noA, String albB, Integer noB) throws Exception {
    main.items = new ArrayList<>(List.of(new MediaItem(ua, new MediaMetadata(albA, noA)), new MediaItem(ub, new MediaMetadata(albB, noB))));
    main.durs = new ArrayList<>(List.of(durA, 180_000L)); main.cur = 0; main.pos = 0; main.pwr = true; main.prepared = true; main.log.clear(); helpers.clear();
    for (Player.Listener l : new ArrayList<>(main.ls)) { l.onMediaItemTransition(main.items.get(0), 1); l.onIsPlayingChanged(true); }
    return main;
  }
  public static void main(String[] a) throws Exception {
    Fake main = new Fake("main"); ExoPlayer.Builder.fake = main; ExoPlayer.Builder.more = () -> { Fake h = new Fake("helper" + helpers.size()); helpers.add(h); return h; };
    android.content.Context.dir = java.nio.file.Files.createTempDirectory("lf").toFile();
    PlaybackService svc = new PlaybackService(); svc.onCreate(); Handler.runDue();
    org.json.JSONObject fx = new org.json.JSONObject(); fx.put("crossfadeMs", 8000L); fx.put("rgMode", "off"); fx.put("speed", 1.0); fx.put("pitch", 1.0); fx.put("cast", false);
    PlaybackService.setFx(fx); Handler.runDue();

    // 1) smart: song A has 6 s of silence after its music and a 4 s fade-out of its own; song B's music starts after 2 s
    EdgeScanner.T.put("content://a", tail(6000, 4000)); EdgeScanner.H.put("content://b", head(2000, false));
    setup(main, 200_000L, "X", 1, "Y", 1); run(main, 3000);
    check(EdgeScanner.asked.contains("t:content://a") && EdgeScanner.asked.contains("h:content://b"), "a few seconds after the song starts, its end and the next song's start are studied " + EdgeScanner.asked);
    main.pos = 180_000; run(main, 3000);
    check(helpers.isEmpty(), "no helper player 7 s before the blend (nothing loads early)");
    run(main, 6000);   // pos ~189 s: blend planned at 194000 - 4000 = 190000
    check(helpers.size() == 1 && at(helpers.get(0), "setMediaItem@190000") != null && !helpers.get(0).pwr && helpers.get(0).vol == 0f, "~1-6 s before the blend the helper is buffered at the blend point, paused and silent " + (helpers.isEmpty() ? "" : helpers.get(0).log));
    long warmAt = helpers.isEmpty() ? -1 : when(at(helpers.get(0), "prepare"));
    for (int g = 0; g < 400 && at(main, "seekTo(") == null; g++) run(main, 10);
    String sw = at(main, "seekTo(1,2000)");
    check(sw != null, "the main player jumps to the next song AT ITS MUSIC (2.0 s in, the silence skipped) " + main.log);
    long blendT = when(sw), startPos = 190_000;
    check(sw != null && Math.abs((blendT - warmAt) - 0) >= 1000, "the helper was ready more than a second before the blend (buffered " + (blendT - warmAt) + " ms ahead)");
    check(helpers.size() == 1 && helpers.get(0).pwr && helpers.get(0).log.stream().noneMatch(x -> x.contains("setMediaItem@") && !x.contains("@190000")), "the SAME buffered helper plays on (no second load at the blend) " + (helpers.isEmpty() ? "" : helpers.get(0).log));
    check(main.vol < 0.05f && helpers.get(0).vol > 0.99f, "the next song starts silent and fades in; song A at full (B " + main.vol + ", A " + helpers.get(0).vol + ")");
    run(main, 2000);
    check(helpers.get(0).vol > 0.99f && main.vol > 0.6f && main.vol < 0.8f, "half way: song A stays at full (its OWN fade-out does the fading), song B rises (A " + helpers.get(0).vol + ", B " + main.vol + ")");
    run(main, 2500);
    check(helpers.get(0).released && main.vol == 1f, "after 4 s (the length of A's own fade, not the 8 s setting) the helper is gone, song B at full");
    check(main.pos == 2000 + (SystemClock.now - blendT), "song B played on from its music start (" + main.pos + " ms)");

    // 2) the next song is the album's next track: no blend, no helper, normal gapless end
    EdgeScanner.T.put("content://a", tail(0, 0));
    setup(main, 200_000L, "Album", 3, "Album", 4); run(main, 3000); main.pos = 185_000; run(main, 14_500);
    check(helpers.isEmpty() && at(main, "seekTo(") == null, "album's next track: no helper, no jump, it plays straight on (gapless)");

    // 3) nothing studied (the phone could not decode the file): the plain timing, no waiting
    EdgeScanner.T.clear(); EdgeScanner.H.clear();
    setup(main, "content://c", "content://d", 200_000L, "P", 1, "Q", 1); run(main, 3000); main.pos = 185_000;
    for (int g = 0; g < 1500 && at(main, "seekTo(") == null; g++) run(main, 10);
    String s3 = at(main, "seekTo(1,0)"); long t3 = when(s3);
    check(s3 != null && helpers.size() == 1 && at(helpers.get(0), "seek@") != null && Math.abs(Long.parseLong(at(helpers.get(0), "seek@").replaceAll(".*@", "")) - 192_000) <= 30, "no study: the blend starts 8 s before the file's end, the next song at 0 " + main.log + " " + (helpers.isEmpty() ? "" : helpers.get(0).log));
    run(main, 9000);
    check(helpers.size() == 1 && helpers.get(0).released && main.vol == 1f, "the plain blend still ends cleanly (8 s)");

    // 4) a seek while the helper is buffered: the helper is dropped (it would be at the wrong place)
    EdgeScanner.T.put("content://e", tail(0, 0)); EdgeScanner.H.put("content://f", head(0, false));
    setup(main, "content://e", "content://f", 200_000L, "P", 1, "Q", 1); run(main, 3000); main.pos = 189_000; run(main, 300);
    check(helpers.size() == 1 && !helpers.get(0).released, "helper buffered");
    main.seekTo(60_000L); Handler.runDue(); run(main, 50);
    check(helpers.get(0).released, "the person seeks back: the buffered helper is released at once");
    // 5) EVERY combination of the four sound switches (crossfade, volume levelling, speed & pitch, skip silence), with the values the
    //    real app sends (src/extras.js fxFor, run by node: a switch that is off sends its neutral value even when its slider was moved)
    List<String> combos = java.nio.file.Files.readAllLines(java.nio.file.Paths.get(a[0]));
    int n = 0;
    for (String line : combos) {
      String[] c = line.split(","); String tag = c[0]; long xf = Long.parseLong(c[1]); String rg = c[2]; double pre = Double.parseDouble(c[3]); double sp = Double.parseDouble(c[4]), pi = Double.parseDouble(c[5]); boolean sk = Boolean.parseBoolean(c[6]);
      org.json.JSONObject f = new org.json.JSONObject(); f.put("crossfadeMs", xf); f.put("rgMode", rg); f.put("rgPreDb", pre); f.put("speed", sp); f.put("pitch", pi); f.put("skipSilence", sk); f.put("cast", false);
      PlaybackService.setFx(f); Handler.runDue();
      String ua = "content://combo" + n + "a", ub = "content://combo" + n + "b"; n++;
      EdgeScanner.asked.clear(); EdgeScanner.T.put(ua, tail(0, 0)); EdgeScanner.H.put(ub, head(0, false));
      setup(main, ua, ub, 60_000L, "A" + n, 1, "B" + n, 1); main.minVol = 9; main.maxVol = -1;
      for (Player.Listener l : new ArrayList<>(main.ls)) l.onMetadata(new Metadata("TXXX: description=REPLAYGAIN_TRACK_GAIN: values=[-6.00 dB]", "TXXX: description=REPLAYGAIN_ALBUM_GAIN: values=[-3.00 dB]"));
      run(main, 3000); float volA = main.vol; main.pos = 40_000; run(main, 30_000);   // through the end of song A and into song B
      boolean xfOn = xf > 0, rgOn = !"off".equals(rg), spOn = sp != 1 || pi != 1;
      check(main.speed == (float) sp && main.pitch == (float) pi && (!spOn ? main.speed == 1f && main.pitch == 1f : true), tag + ": speed " + main.speed + " / pitch " + main.pitch + (spOn ? "" : " (off = normal 1x)"));
      check(main.skip == sk, tag + ": skip silence " + (sk ? "on" : "off = normal"));
      if (!xfOn) {
        check(helpers.isEmpty() && EdgeScanner.asked.isEmpty() && at(main, "seekTo(") == null && at(main, "auto-next") != null, tag + ": crossfade off = no helper, no listening, the song simply ends and the next one starts on its own " + main.log);
        float want = rgOn ? (float) Math.min(1, Math.pow(10, (("album".equals(rg) ? -3 : -6) + pre) / 20)) : 1f;
        check(Math.abs(volA - want) < 0.01 && (rgOn || main.minVol >= 0.999f), tag + ": volume of the song " + volA + (rgOn ? " (levelled by its ReplayGain, want " + want + ")" : " = full, never changed (min " + main.minVol + ")"));
      } else {
        check(helpers.size() == 1 && helpers.get(0).released && at(main, "seekTo(1,") != null && main.vol > 0.0f, tag + ": crossfade on = one buffered helper, blended, released " + main.log);
        check(helpers.get(0).speed == (float) sp && helpers.get(0).skip == sk, tag + ": the fading-out song keeps the same speed / skip silence");
      }
    }
    check(n == 16, "all 16 combinations were played (" + n + ")");
    // 6) turning crossfade OFF in the middle of a blend: the old song stops at once, the new one is at full volume
    org.json.JSONObject on = new org.json.JSONObject(); on.put("crossfadeMs", 8000L); on.put("rgMode", "off"); on.put("speed", 1.0); on.put("pitch", 1.0); on.put("cast", false); PlaybackService.setFx(on); Handler.runDue();
    EdgeScanner.T.put("content://mid-a", tail(0, 0)); EdgeScanner.H.put("content://mid-b", head(0, false));
    setup(main, "content://mid-a", "content://mid-b", 60_000L, "M", 1, "N", 1); run(main, 3000); main.pos = 50_000;
    for (int g = 0; g < 1500 && at(main, "seekTo(") == null; g++) run(main, 10);
    run(main, 2000);
    check(helpers.size() == 1 && !helpers.get(0).released && main.vol < 1f, "blend running");
    org.json.JSONObject off = new org.json.JSONObject(); off.put("crossfadeMs", 0L); off.put("rgMode", "off"); off.put("speed", 1.0); off.put("pitch", 1.0); off.put("cast", false); PlaybackService.setFx(off); Handler.runDue();
    check(helpers.get(0).released && main.vol == 1f, "crossfade turned off half way: the old song stops at once, the new one at full volume");
    setup(main, "content://off-a", "content://off-b", 60_000L, "O", 1, "P", 1); main.minVol = 9; run(main, 3000); main.pos = 50_000; run(main, 15_000);
    check(helpers.isEmpty() && at(main, "auto-next") != null && at(main, "seekTo(") == null && main.minVol >= 0.999f, "and afterwards songs play normally again (no blend, full volume) " + main.log + " helpers " + helpers.size() + " min " + main.minVol);
    if (fails > 0) { System.out.println(fails + " FAILED"); System.exit(1); }
    System.out.println("CROSSFADE SIM OK");
  }
}'''
tmp = pathlib.Path(tempfile.mkdtemp())
for rel, src in STUBS.items():
    f = tmp / 'src' / rel; f.parent.mkdir(parents=True, exist_ok=True); f.write_text(src)
pk = tmp / 'src' / 'com' / 'liquid' / 'flacplayer'; pk.mkdir(parents=True, exist_ok=True)
(pk / 'PlaybackService.java').write_text((ROOT / 'native-android' / 'PlaybackService.java').read_text(encoding='utf-8'))
for f in java_stubs_v324.REAL:
    if f != 'EdgeScanner.java': (pk / f).write_text((ROOT / 'native-android' / f).read_text(encoding='utf-8'))
(pk / 'EdgeScanner.java').write_text(EDGE)
(pk / 'ListenTracker.java').write_text('package com.liquid.flacplayer; class ListenTracker { static void attach(android.content.Context c, androidx.media3.common.Player p) {} static void detach() {} }')
(pk / 'Sim.java').write_text(HARNESS)
(tmp / 'out').mkdir()
r = subprocess.run(['java', '--module', 'jdk.compiler/com.sun.tools.javac.Main', '-proc:none', '-Xlint:-options', '-d', str(tmp / 'out')] + [str(p) for p in (tmp / 'src').rglob('*.java')], capture_output=True, text=True)
if r.returncode: print(r.stdout + r.stderr); print('CROSSFADE SIM FAILED (compile)'); sys.exit(1)
# the 16 combinations, made by the app's own fxFor (src/extras.js) with every slider moved away from normal
node = subprocess.run(['node', '-e', '''import('./src/extras.js').then(E => { const out = [];
  for (let m = 0; m < 16; m++) { const s = { xfOn: !!(m & 1), xfSec: 8, rgMode: (m & 2) ? 'track' : 'off', rgPre: 3, spdOn: !!(m & 4), speed: 1.5, pitch: 0.8, skipSil: !!(m & 8) };
    const f = E.fxFor(s), tag = ['crossfade', 'levelling', 'speed', 'skip-silence'].map((n, i) => n + (m & (1 << i) ? ' ON' : ' off')).join(' + ');
    out.push([tag, f.crossfadeMs, f.rgMode, f.rgPreDb, f.speed, f.pitch, f.skipSilence].join(',')); } console.log(out.join('\\n')); })'''], cwd=str(ROOT), capture_output=True, text=True)
if node.returncode: print(node.stderr); print('CROSSFADE SIM FAILED (node)'); sys.exit(1)
(tmp / 'combos.txt').write_text(node.stdout.strip() + '\n')
r = subprocess.run(['java', '-cp', str(tmp / 'out'), 'com.liquid.flacplayer.Sim', str(tmp / 'combos.txt')], capture_output=True, text=True)
print('\n'.join(l for l in (r.stdout + r.stderr).splitlines() if not l.startswith('Picked up')))
if r.returncode or 'CROSSFADE SIM OK' not in r.stdout: print('CROSSFADE SIM FAILED'); sys.exit(1)
