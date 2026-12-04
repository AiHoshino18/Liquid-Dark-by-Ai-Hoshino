"""AI-sandbox only. v330: runs the REAL native-android/AudioEdges.java (the "listening" part of the smart crossfade) on audio:
songs are made in Java (music-like noise with a beat, fades, silences), and, when ffmpeg is here, also passed through real MP3 and FLAC
encoders and decoders, so the judgement is checked on decoded music the way the phone gets it.
Run: python3 tests/java-probe-audioedges.py"""
import pathlib, subprocess, sys, tempfile, shutil, struct, random, math
ROOT = pathlib.Path(__file__).resolve().parent.parent
tmp = pathlib.Path(tempfile.mkdtemp()); src = tmp / 'src' / 'com' / 'liquid' / 'flacplayer'; src.mkdir(parents=True)
(src / 'AudioEdges.java').write_text((ROOT / 'native-android' / 'AudioEdges.java').read_text(encoding='utf-8'), encoding='utf-8')
RATE = 44100
def music(sec, amp=0.35, seed=1):
    r = random.Random(seed); out = []
    b = 0.0
    for i in range(int(sec * RATE)):
        b = 0.97 * b + 0.03 * (r.random() * 2 - 1)          # pinkish noise
        beat = 0.55 + 0.45 * abs(math.sin(math.pi * 2 * i / RATE))   # 2 beats a second
        out.append(amp * beat * (b * 6 + 0.25 * math.sin(2 * math.pi * 220 * i / RATE)))
    return out
def silence(sec): return [0.0] * int(sec * RATE)
def fade(x, a, b):   # linear gain a..b over x
    n = len(x); return [v * (a + (b - a) * i / max(1, n - 1)) for i, v in enumerate(x)]
def fadeout_db(x, db=60):   # an exponential fade like a studio fade-out, down by `db`
    n = len(x); return [v * 10 ** (-db * i / max(1, n - 1) / 20) for i, v in enumerate(x)]
SONGS = {
  'fadeout_silence': music(20) + fadeout_db(music(6, seed=2)) + silence(6),
  'abrupt': music(30),
  'lead_silence': silence(3) + music(15),
  'soft_intro': fade(music(7, seed=3), 0.01, 1) + music(8, seed=4),
  'quiet_end': music(30, amp=0.02) + silence(2),
  'break_then_end': music(20) + silence(1) + music(6, seed=5),
}
for k, v in SONGS.items():
    pcm = b''.join(struct.pack('<hh', s, s) for s in (max(-32768, min(32767, int(x * 32767))) for x in v))
    (tmp / (k + '.wav.pcm')).write_bytes(pcm)
    if shutil.which('ffmpeg'):
        for ext, args in (('mp3', ['-c:a', 'libmp3lame', '-b:a', '192k']), ('flac', ['-c:a', 'flac'])):
            subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 's16le', '-ar', str(RATE), '-ac', '2', '-i', str(tmp / (k + '.wav.pcm'))] + args + [str(tmp / (k + '.' + ext))], check=True)
            subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', str(tmp / (k + '.' + ext)), '-f', 's16le', '-ac', '2', '-ar', str(RATE), str(tmp / (k + '.' + ext + '.pcm'))], check=True)
kinds = ['wav'] + (['mp3', 'flac'] if shutil.which('ffmpeg') else [])
(src / 'Main.java').write_text(r'''
package com.liquid.flacplayer; import java.nio.*; import java.nio.file.*;
public class Main {
  static int fails = 0; static void check(boolean ok, String m) { System.out.println((ok ? "PASS " : "FAIL ") + m); if (!ok) fails++; }
  static float[] env(String f, boolean tail, boolean head) throws Exception {
    byte[] b = Files.readAllBytes(Paths.get(f)); ShortBuffer sb = ByteBuffer.wrap(b).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer(); short[] s = new short[sb.remaining()]; sb.get(s);
    int frames = s.length / 2, from = 0, to = frames;
    if (tail) from = Math.max(0, frames - (int) (AudioEdges.TAIL_SCAN_MS * 44100 / 1000)); if (head) to = Math.min(frames, (int) (AudioEdges.HEAD_SCAN_MS * 44100 / 1000));
    // the streaming Meter, exactly as the phone's decoder loop feeds it
    AudioEdges.Meter m = new AudioEdges.Meter(44100); for (int i = from; i < to; i++) m.add((s[2 * i] + s[2 * i + 1]) / 2.0 / 32768.0); return m.result();
  }
  static long durMs(String f) throws Exception { return Files.size(Paths.get(f)) / 4 * 1000 / 44100; }
  public static void main(String[] a) throws Exception {
    String dir = a[0];
    for (int k = 1; k < a.length; k++) { String x = a[k], p = dir + "/";
      AudioEdges.Tail t = AudioEdges.tail(env(p + "fadeout_silence." + x + ".pcm", true, false));
      check(t.ok && t.silenceMs >= 5700 && t.silenceMs <= 9200, x + ": the 6 s of silence after the music (plus the last, inaudible 35+ dB-down bit of the fade) count as not-music (" + t + ")");
      check(t.natural && t.fadeMs >= 2500 && t.fadeMs <= 7000, x + ": the song's own fade-out found (" + t + ")");
      t = AudioEdges.tail(env(p + "abrupt." + x + ".pcm", true, false));
      check(t.ok && t.silenceMs <= 300 && !t.natural, x + ": a loud ending: no silence, no fade (" + t + ")");
      t = AudioEdges.tail(env(p + "quiet_end." + x + ".pcm", true, false));
      check(t.ok && Math.abs(t.silenceMs - 2000) <= 500 && !t.natural, x + ": a QUIET song's end is judged by its own loudness (" + t + ")");
      t = AudioEdges.tail(env(p + "break_then_end." + x + ".pcm", true, false));
      check(t.ok && t.silenceMs <= 300, x + ": a 1 s break before the end is not the end (" + t + ")");
      AudioEdges.Head h = AudioEdges.head(env(p + "lead_silence." + x + ".pcm", false, true));
      check(h.ok && Math.abs(h.startMs - 2940) <= 250 && !h.soft, x + ": 3 s of silence before the music is skipped (" + h + ")");
      h = AudioEdges.head(env(p + "soft_intro." + x + ".pcm", false, true));
      check(h.ok && h.startMs <= 1200 && h.soft, x + ": a soft intro is kept and not faded in again (" + h + ")");
      h = AudioEdges.head(env(p + "abrupt." + x + ".pcm", false, true));
      check(h.ok && h.startMs <= 100 && !h.soft, x + ": a song that starts at once starts at 0 (" + h + ")");
      long d = durMs(p + "fadeout_silence." + x + ".pcm");
      AudioEdges.Plan pl = AudioEdges.plan(AudioEdges.tail(env(p + "fadeout_silence." + x + ".pcm", true, false)), AudioEdges.head(env(p + "lead_silence." + x + ".pcm", false, true)), d, 6000, false);
      AudioEdges.Tail tt = AudioEdges.tail(env(p + "fadeout_silence." + x + ".pcm", true, false));
      check(pl.blend && pl.startAt + pl.lengthMs == d - tt.silenceMs && pl.startAt + pl.lengthMs < d - 5700, x + ": the blend ends where the music ends, not at the file's end (" + pl + ", dur " + d + ")");
      check(!pl.fadeOut && pl.fadeIn && Math.abs(pl.nextStart - 2940) <= 250, x + ": its own fade is used; the next song starts at its music (" + pl + ")");
    }
    AudioEdges.Tail loud = new AudioEdges.Tail(); loud.ok = true; AudioEdges.Head h0 = new AudioEdges.Head(); h0.ok = true;
    AudioEdges.Plan p = AudioEdges.plan(loud, h0, 200_000, 8000, false);
    check(p.blend && p.startAt == 192_000 && p.lengthMs == 8000 && p.fadeOut && p.fadeIn && p.nextStart == 0, "loud ending: the full crossfade length, both sides faded (" + p + ")");
    check(!AudioEdges.plan(loud, h0, 200_000, 8000, true).blend, "the next track of the same album plays straight on (no blend), like Apple Music");
    p = AudioEdges.plan(null, null, 200_000, 5000, false);
    check(p.blend && p.startAt == 195_000 && p.fadeOut && p.fadeIn, "not studied yet (or a file the phone can not decode): the plain timing, never a wait (" + p + ")");
    check(AudioEdges.plan(null, null, 6000, 5000, false).lengthMs <= 3000, "a very short song is never mostly blended");
    check(!AudioEdges.plan(null, null, 200_000, 0, false).blend, "crossfade off: no blend");
    float[] g0 = AudioEdges.gains(p, 0), g5 = AudioEdges.gains(p, .5), g1 = AudioEdges.gains(p, 1);
    check(g0[0] == 1f && g0[1] == 0f && Math.abs(g5[0] * g5[0] + g5[1] * g5[1] - 1) < 1e-4 && g1[0] < 1e-6 && g1[1] == 1f, "equal-power curve: no dip or bump in the middle");
    AudioEdges.Plan self = new AudioEdges.Plan(); self.fadeOut = false; self.fadeIn = false;
    check(AudioEdges.gains(self, .5)[0] == 1f && AudioEdges.gains(self, 1)[0] == 0f && AudioEdges.gains(self, .5)[1] == 1f, "a self-fading song stays at full (closed only at the very end); a soft intro is not faded in");
    if (fails > 0) { System.out.println(fails + " FAILED"); System.exit(1); }
    System.out.println("AUDIOEDGES OK");
  }
}''', encoding='utf-8')
(tmp / 'out').mkdir()
J = ['java', '--module', 'jdk.compiler/com.sun.tools.javac.Main', '-proc:none', '-encoding', 'UTF-8', '-Xlint:-options', '-d', str(tmp / 'out')]
r = subprocess.run(J + [str(p) for p in (tmp / 'src').rglob('*.java')], capture_output=True, text=True)
if r.returncode: print(r.stdout + r.stderr); print('AUDIOEDGES PROBE FAILED (compile)'); sys.exit(1)
r = subprocess.run(['java', '-cp', str(tmp / 'out'), 'com.liquid.flacplayer.Main', str(tmp)] + kinds, capture_output=True, text=True)
print('\n'.join(l for l in (r.stdout + r.stderr).splitlines() if not l.startswith('Picked up')))
if r.returncode or 'AUDIOEDGES OK' not in r.stdout: print('AUDIOEDGES PROBE FAILED'); sys.exit(1)
