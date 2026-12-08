"""AI-sandbox only (needs javac, node and ffmpeg with flite). v402 Perfect sync: runs the REAL native-android/VocalOnsets.java on songs with a
voice at known word times (tests/vocal_songs.py: spoken / sung-like words over kick, snare, hats, bass and pads, through real MP3 and FLAC
encoders + decoders), then the REAL src/lrc.js voiceWords() lines the words up, and the error of every word's fade-in start against the moment
the voice really says it is measured, next to the old estimate (fillWords). Run: python3 tests/java-probe-vocal.py [--quiet]"""
import pathlib, subprocess, sys, tempfile, json, shutil
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
try:
    import numpy, vocal_songs
except ImportError:
    print('SKIP: this probe needs numpy; OK (skipped)'); sys.exit(0)
ROOT = pathlib.Path(__file__).resolve().parent.parent
fails = []
def check(ok, msg):
    print(('PASS ' if ok else 'FAIL ') + msg)
    if not ok: fails.append(msg)
def has_flite():
    try: return 'flite' in subprocess.run(['ffmpeg', '-hide_banner', '-filters'], capture_output=True, text=True, timeout=30).stdout
    except Exception: return False
if not (shutil.which('javac') and shutil.which('node') and shutil.which('ffmpeg') and has_flite()):
    print('SKIP: this probe needs javac, node and ffmpeg built with flite (the voice); OK (skipped)'); sys.exit(0)
tmp = pathlib.Path(tempfile.mkdtemp()); songs_dir = pathlib.Path('/tmp/vsongs')
songs = vocal_songs.make(songs_dir)
src = tmp / 'src' / 'com' / 'liquid' / 'flacplayer'; src.mkdir(parents=True)
(src / 'VocalOnsets.java').write_text((ROOT / 'native-android' / 'VocalOnsets.java').read_text(encoding='utf-8'), encoding='utf-8')
(src / 'Main.java').write_text(r'''
package com.liquid.flacplayer; import java.nio.*; import java.nio.file.*;
public class Main { public static void main(String[] a) throws Exception {
  for (int k = 0; k < a.length; k += 2) {
    byte[] b = Files.readAllBytes(Paths.get(a[k])); ShortBuffer sb = ByteBuffer.wrap(b).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer(); short[] s = new short[sb.remaining()]; sb.get(s);
    VocalOnsets.Analyzer an = new VocalOnsets.Analyzer(44100);   // fed exactly like the phone's decoder loop: the middle of the stereo picture
    for (int i = 0; i + 1 < s.length; i += 2) an.add((s[i] + s[i + 1]) / 2.0 / 32768.0);
    Files.write(Paths.get(a[k + 1]), an.result());
  } } }''', encoding='utf-8')
subprocess.run(['javac', '-d', str(tmp / 'cls')] + [str(p) for p in src.glob('*.java')], check=True)
args = []; jobs = []
for s in songs:
    for kind in ('wav', 'mp3', 'flac'):
        pcm = songs_dir / f"{s['name']}.{kind}.pcm"; out = tmp / f"{s['name']}.{kind}.env"; args += [str(pcm), str(out)]; jobs.append((s, kind, out))
subprocess.run(['java', '-cp', str(tmp / 'cls'), 'com.liquid.flacplayer.Main'] + args, check=True)
spec = [{'name': s['name'], 'kind': kind, 'env': str(out), 'lines': s['lines'], 'words': s['words']} for s, kind, out in jobs]
(tmp / 'spec.json').write_text(json.dumps(spec))
js = r'''
import { readFileSync } from 'node:fs';
import { fillWords, voiceWords } from '%s';
const spec = JSON.parse(readFileSync(process.argv[2], 'utf8')); const res = [];
for (const s of spec) {
  const b = readFileSync(s.env), n = b.length >> 1, env = { hop: .01, on: new Uint8Array(b.subarray(0, n)), lv: new Uint8Array(b.subarray(n)) };
  const est = fillWords(s.lines, 100), vw = voiceWords(est, env), errE = [], errV = [];
  s.words.forEach((ws, li) => ws.forEach(([t], k) => { errE.push(est[li].words[k].t - t); errV.push(vw[li].words[k].t - t); }));
  res.push({ name: s.name, kind: s.kind, errE, errV, voiced: vw.filter(l => l.voiced).length, lines: vw.length });
}
console.log(JSON.stringify(res));''' % (ROOT / 'src' / 'lrc.js').as_uri()
(tmp / 'eval.mjs').write_text(js)
res = json.loads(subprocess.run(['node', str(tmp / 'eval.mjs'), str(tmp / 'spec.json')], check=True, capture_output=True, text=True).stdout)
import statistics as st
def stats(e):
    a = sorted(abs(x) for x in e); return {'med': st.median(a), 'p90': a[int(.9 * (len(a) - 1))], 'in80': sum(x <= .08 for x in a) / len(a), 'in150': sum(x <= .15 for x in a) / len(a)}
allE, allV = [], []
for kind in ('wav', 'mp3', 'flac'):
    E = [x for r in res if r['kind'] == kind for x in r['errE']]; V = [x for r in res if r['kind'] == kind for x in r['errV']]; allE += E; allV += V
    se, sv = stats(E), stats(V)
    print(f"{kind}: {len(V)} words | old estimate: median {se['med']*1000:.0f} ms, 90% within {se['p90']*1000:.0f} ms, {se['in80']*100:.0f}% within 80 ms | "
          f"Perfect sync: median {sv['med']*1000:.0f} ms, 90% within {sv['p90']*1000:.0f} ms, {sv['in80']*100:.0f}% within 80 ms, {sv['in150']*100:.0f}% within 150 ms")
if '--quiet' not in sys.argv:
    for r in res:
        if r['kind'] == 'mp3': print(r['name'], 'old', f"{stats(r['errE'])['med']*1000:.0f}", 'sync', f"{stats(r['errV'])['med']*1000:.0f}", 'ms median;', r['voiced'], '/', r['lines'], 'lines listened')
se, sv = stats(allE), stats(allV)
check(sv['med'] <= .04, f"Perfect sync: half the words start within {sv['med']*1000:.0f} ms of the voice (guard: 40 ms)")
check(sv['in80'] >= .66, f"Perfect sync: {sv['in80']*100:.0f}% of words within 80 ms (guard: 66%)")
check(sv['in150'] >= .78, f"Perfect sync: {sv['in150']*100:.0f}% of words within 150 ms (guard: 78%)")
check(sv['med'] < se['med'] / 4, f"Perfect sync is far closer than the old estimate (median {sv['med']*1000:.0f} ms vs {se['med']*1000:.0f} ms)")
bias = st.median(allV); check(abs(bias) <= .03, f"no steady lag or lead: the typical word is {bias*1000:+.0f} ms from the voice (a few misplaced words do not count)")
shutil.rmtree(tmp, ignore_errors=True)
print('ALL PASS: OK' if not fails else f'{len(fails)} FAILED'); sys.exit(1 if fails else 0)
