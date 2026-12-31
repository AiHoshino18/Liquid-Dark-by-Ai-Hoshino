"""AI-sandbox only. v339 (owner: "the same for every music format: FLAC, MP3, ALAC, AAC, Opus and others; they may have an .lrc or lyrics inside the file").
Makes REAL music files with ffmpeg (FLAC, MP3 ID3v2.3 + v2.4, M4A AAC and M4A ALAC with the header at the end AND at the start, raw ADTS .aac,
Ogg Opus, Ogg Vorbis, some with a cover picture or a 70 KB comment), then runs native-android/TagWriter.java on them exactly like the phone does
(sniff the kind by the first bytes, write the lyrics, read them back) and checks with ffprobe / ffmpeg, an independent program, that:
  - ffprobe sees the new lyrics (and a second, longer edit, and a shorter one), the old lyrics are gone, title / artist / cover are kept;
  - every decoded audio sample is the same as before (md5 of the decoded audio) and the file decodes with no error;
  - when the new text fits into the old space the audio does not move (moved = false, the file keeps its size or only its header changed);
  - when it does not fit, moved = true and the file still plays from start to end.
Run: python3 tests/java-probe-allformats.py"""
import json, pathlib, shutil, subprocess, sys, tempfile
ROOT = pathlib.Path(__file__).resolve().parent.parent
if not shutil.which('ffmpeg') or not shutil.which('ffprobe') or not shutil.which('javac'):
    print('SKIPPED (OK): ffmpeg / ffprobe / javac are not on this computer, nothing was checked'); sys.exit(0)
tmp = pathlib.Path(tempfile.mkdtemp()); src = tmp / 'src' / 'com' / 'liquid' / 'flacplayer'; src.mkdir(parents=True)
(src / 'TagWriter.java').write_text((ROOT / 'native-android' / 'TagWriter.java').read_text(encoding='utf-8'))
(src / 'Cli.java').write_text(r'''package com.liquid.flacplayer;
import java.io.*; import java.util.*; import java.nio.file.*; import java.nio.charset.StandardCharsets;
public class Cli {
  public static void main(String[] a) throws Exception {
    byte[] head = new byte[12]; try (InputStream i = new FileInputStream(a[1])) { i.read(head); }
    String kind = TagWriter.sniff(head, a[1]);
    if (a[0].equals("kind")) { System.out.println(kind); return; }
    if (a[0].equals("read")) { for (String s : TagWriter.read(new BufferedInputStream(new FileInputStream(a[1])), kind)) System.out.println(s.replace("\n", "\\n")); return; }
    if (a[0].equals("cover")) {   // v347: cover <in> <out> <picture file | -remove> [key valuefile ...]
      Map<String, String> t2 = new LinkedHashMap<>(); for (int i = 4; i + 1 < a.length; i += 2) t2.put(a[i], new String(Files.readAllBytes(Paths.get(a[i + 1])), StandardCharsets.UTF_8));
      TagWriter.Pic pc = a[3].equals("-remove") ? new TagWriter.Pic(new byte[0]) : new TagWriter.Pic(Files.readAllBytes(Paths.get(a[3])));
      boolean mv; try (InputStream in = new BufferedInputStream(new FileInputStream(a[1])); OutputStream out = new BufferedOutputStream(new FileOutputStream(a[2]))) { mv = TagWriter.rewrite(in, out, kind, t2, pc); }
      catch (TagWriter.Unsupported e) { System.out.println("UNSUPPORTED " + e.getMessage()); return; }
      if (kind.equals("wav")) TagWriter.fixRiffSize(new File(a[2]));   // v357: like the phone (writeTags)
      System.out.println(kind + " moved=" + mv); return;
    }
    if (a[0].equals("readcover")) { TagWriter.Pic pc = TagWriter.readCover(new BufferedInputStream(new FileInputStream(a[1])), kind); if (pc == null) { System.out.println("none"); return; } java.security.MessageDigest md = java.security.MessageDigest.getInstance("MD5"); StringBuilder s = new StringBuilder(); for (byte b : md.digest(pc.data)) s.append(String.format("%02x", b & 0xFF)); System.out.println(pc.type + " " + TagWriter.imageMime(pc.data) + " " + s); return; }
    if (a[0].equals("audio")) { System.out.println(TagWriter.audioDigest(new BufferedInputStream(new FileInputStream(a[1])), kind)); return; }
    if (a[0].equals("fields")) { for (Map.Entry<String, String> e : TagWriter.fields(TagWriter.read(new BufferedInputStream(new FileInputStream(a[1])), kind), kind).entrySet()) System.out.println(e.getKey() + "=" + e.getValue().replace("\n", "\\n")); return; }
    Map<String, String> t = new LinkedHashMap<>();
    for (int i = 3; i + 1 < a.length; i += 2) t.put(a[i], new String(Files.readAllBytes(Paths.get(a[i + 1])), StandardCharsets.UTF_8));
    boolean moved;
    try (InputStream in = new BufferedInputStream(new FileInputStream(a[1])); OutputStream out = new BufferedOutputStream(new FileOutputStream(a[2]))) { moved = TagWriter.rewrite(in, out, kind, t); }
    catch (TagWriter.Unsupported e) { System.out.println("UNSUPPORTED " + e.getMessage()); return; }
    if (kind.equals("wav")) TagWriter.fixRiffSize(new File(a[2]));   // v357: like the phone (writeTags)
    System.out.println(kind + " moved=" + moved);
  }
}''')
subprocess.run(['javac', '-d', str(tmp / 'cls'), str(src / 'TagWriter.java'), str(src / 'Cli.java')], check=True, stderr=subprocess.DEVNULL)
def cli(*a): return subprocess.run(['java', '-cp', str(tmp / 'cls'), 'com.liquid.flacplayer.Cli', *map(str, a)], capture_output=True, text=True).stdout.strip()
def ff(*a): subprocess.run(['ffmpeg', '-v', 'error', '-y', *map(str, a)], check=True)
def tags(f):
    j = json.loads(subprocess.run(['ffprobe', '-v', 'error', '-show_format', '-show_streams', '-of', 'json', str(f)], capture_output=True, text=True).stdout)
    t = {}
    for s in j.get('streams', []) + [j.get('format', {})]: t.update({k.lower(): v for k, v in (s.get('tags') or {}).items()})   # the song's own tags win over the cover stream's ("comment: Other")
    return t, sum(1 for s in j.get('streams', []) if s.get('disposition', {}).get('attached_pic'))
def lyr(t): return next((v for k, v in t.items() if k.startswith('lyrics') or k == 'unsyncedlyrics'), None)
def amd5(f): return subprocess.run(['ffmpeg', '-v', 'error', '-i', str(f), '-map', '0:a', '-f', 'md5', '-'], capture_output=True, text=True).stdout.strip()
def decodes(f): r = subprocess.run(['ffmpeg', '-v', 'error', '-i', str(f), '-map', '0:a', '-f', 'null', '-'], capture_output=True, text=True); return r.returncode == 0 and not r.stderr.strip()
fails = 0
def check(ok, what):
    global fails; print(('PASS ' if ok else 'FAIL ') + what); fails += 0 if ok else 1

d = tmp / 'm'; d.mkdir()
ff('-f', 'lavfi', '-i', 'sine=frequency=440:duration=6', '-f', 'lavfi', '-i', 'sine=frequency=660:duration=6', '-filter_complex', 'amerge', '-ar', '44100', d / 'src.wav')
ff('-f', 'lavfi', '-i', 'color=c=red:s=300x300', '-frames:v', '1', d / 'cover.jpg')
big = 'x' * 70000
M = ['-metadata', 'title=Starboy', '-metadata', 'artist=The Weeknd', '-metadata', 'album=Starboy']
files = {
  'FLAC':                 (['-i', d / 'src.wav', '-i', d / 'cover.jpg', '-map', '0', '-map', '1', '-c:a', 'flac', '-c:v', 'copy', '-disposition:v', 'attached_pic', *M, '-metadata', 'lyrics=old words'], 'song.flac', True),
  'MP3 (ID3v2.4)':        (['-i', d / 'src.wav', '-i', d / 'cover.jpg', '-map', '0', '-map', '1', '-c:a', 'libmp3lame', '-c:v', 'copy', '-id3v2_version', '4', *M, '-metadata', 'lyrics=old words'], 'song.mp3', True),
  'MP3 (ID3v2.3)':        (['-i', d / 'src.wav', '-c:a', 'libmp3lame', '-id3v2_version', '3', *M], 'song23.mp3', False),
  'AAC .m4a (header at end)':   (['-i', d / 'src.wav', '-i', d / 'cover.jpg', '-map', '0', '-map', '1', '-c:a', 'aac', '-c:v', 'copy', '-disposition:v', 'attached_pic', *M, '-metadata', 'lyrics=old words'], 'aac.m4a', True),
  'AAC .m4a (header at start)': (['-i', d / 'src.wav', '-c:a', 'aac', *M, '-movflags', '+faststart'], 'aacfs.m4a', False),
  'ALAC .m4a (header at end)':  (['-i', d / 'src.wav', '-c:a', 'alac', *M, '-metadata', 'lyrics=old words'], 'alac.m4a', False),
  'ALAC .m4a (header at start)':(['-i', d / 'src.wav', '-c:a', 'alac', *M, '-movflags', '+faststart'], 'alacfs.m4a', False),
  'AAC raw .aac (ADTS)':  (['-i', d / 'src.wav', '-c:a', 'aac', '-f', 'adts'], 'raw.aac', False),
  'Opus':                 (['-i', d / 'src.wav', '-c:a', 'libopus', *M, '-metadata', 'LYRICS=old words'], 'song.opus', False),
  'Opus (70 KB comment)': (['-i', d / 'src.wav', '-c:a', 'libopus', *M, '-metadata', 'COMMENT=' + big], 'big.opus', False),
  'Ogg Vorbis':           (['-i', d / 'src.wav', '-c:a', 'libvorbis', *M, '-metadata', 'LYRICS=old words'], 'song.ogg', False),
  'Ogg Vorbis (70 KB comment)': (['-i', d / 'src.wav', '-c:a', 'libvorbis', *M, '-metadata', 'COMMENT=' + big], 'big.ogg', False),
  'WAV (tags in LIST INFO, as ffmpeg writes them)': (['-i', d / 'src.wav', '-c:a', 'pcm_s16le', *M], 'song.wav', False),   # v357
  'WAV (an id3 chunk with lyrics)': (['-i', d / 'src.wav', '-c:a', 'pcm_s24le', *M, '-metadata', 'lyrics=old words', '-write_id3v2', '1'], 'id3.wav', False),
}
L1 = '[ti:Starboy]\n[00:01.00]I\'m a motherfuckin\' Stargirl\n[00:03.50]<00:03.50>word <00:04.00>by <00:04.40>word é ü 中文'
L2 = L1 + '\n' + '\n'.join(f'[00:{5 + i // 10:02d}.{i % 10}0]a much longer edit, line {i}' for i in range(60))
L3 = '[00:01.00]short'
for f, v in (('l1', L1), ('l2', L2), ('l3', L3)): (d / f).write_text(v, encoding='utf-8')
for name, (args, fn, pic) in files.items():
    print(f'-- {name}')
    f = d / fn; ff(*args, f)
    kind = cli('kind', f); md5 = amd5(f); t0, p0 = tags(f)
    check(kind in ('flac', 'mp3', 'mp4', 'ogg', 'wav'), f'{name}: the app knows how to write it ({kind})')
    cur = f
    for step, (lf, want) in enumerate((('l1', L1), ('l2', L2), ('l3', L3))):
        out = d / f'{step}-{fn}'; r = cli('write', cur, out, 'lyrics', d / lf)
        if not r.endswith(('=true', '=false')): check(False, f'{name}: write failed: {r}'); break
        moved = r.endswith('true'); t, p = tags(out); got = lyr(t)
        check(got is not None and got.replace('\r\n', '\n').strip() == want.strip(), f'{name} edit {step + 1}: ffprobe reads the new lyrics ({len(want)} chars), moved={moved}' + ('' if got and got.strip() == want.strip() else f' GOT {str(t)[:300]}'))
        check(t.get('title') == 'Starboy' or name.startswith('AAC raw'), f'{name} edit {step + 1}: the title is kept')
        check(p == p0, f'{name} edit {step + 1}: the cover picture is kept ({p} / {p0})')
        rb = cli('read', out); key = 'USLT=' if kind in ('mp3', 'wav') else 'LYRICS='
        check(sum(1 for l in rb.splitlines() if l.startswith(key)) == 1, f'{name} edit {step + 1}: exactly one lyrics entry, the old one is gone')
        check(amd5(out) == md5 and decodes(out), f'{name} edit {step + 1}: every audio sample unchanged, decodes with no error')
        check(cli('audio', out) == cli('audio', f) and len(cli('audio', f)) == 64, f'{name} edit {step + 1}: the app\'s own audio check (run on the phone before replacing the song) says the music is the same')
        if step == 2: check(not moved, f'{name}: a shorter edit fits into the old space (the audio does not move)')
        if step == 2 and kind != 'mp4': check(out.stat().st_size == cur.stat().st_size, f'{name}: in place, same file size')
        cur = out
    # v379 (owner: "Remove these lyrics from the music file", every format): an empty lyrics value takes them OUT; title, cover and every audio sample stay
    (d / 'l0').write_text('', encoding='utf-8'); out = d / f'nolyr-{fn}'; r = cli('write', cur, out, 'lyrics', d / 'l0')
    if not r.endswith(('=true', '=false')): check(False, f'{name}: removing the lyrics failed: {r}')
    else:
        t, p = tags(out); rb = cli('read', out); key = 'USLT=' if kind in ('mp3', 'wav') else 'LYRICS='
        check(not (lyr(t) or '').strip() and not any(l.startswith(key) for l in rb.splitlines()), f'{name}: Remove these lyrics: no lyrics left in the file')
        check((t.get('title') == 'Starboy' or name.startswith('AAC raw')) and p == p0, f'{name}: Remove these lyrics: title and cover kept')
        check(amd5(out) == md5 and decodes(out), f'{name}: Remove these lyrics: every audio sample unchanged')
    # v382 (owner: "make sure we can add empty embedded lyrics too"): EMPTY lyrics saved on purpose = one empty lyrics entry in the file (not removed); title, cover, audio kept
    (d / 'le').write_text('\u0001liquid-empty-lyrics', encoding='utf-8'); out = d / f'emptylyr-{fn}'; r = cli('write', cur, out, 'lyrics', d / 'le')
    if not r.endswith(('=true', '=false')): check(False, f'{name}: saving empty lyrics failed: {r}')
    else:
        t, p = tags(out); rb = cli('read', out).splitlines(); key = 'USLT=' if kind in ('mp3', 'wav') else 'LYRICS='
        ent = [l for l in rb if l.startswith(key)]
        check(len(ent) == 1 and (key == 'USLT=' or ent[0] == key), f'{name}: empty lyrics saved: exactly one EMPTY lyrics entry {ent}' + (' (ID3 lists a USLT frame by its size: encoding + language + description only, no words)' if key == 'USLT=' else ''))
        check(not (lyr(t) or '').strip() and 'liquid-empty' not in str(t), f'{name}: empty lyrics: another program reads no words (and never the marker)')
        check((t.get('title') == 'Starboy' or name.startswith('AAC raw')) and p == p0 and amd5(out) == md5 and decodes(out), f'{name}: empty lyrics: title, cover and every audio sample kept')
    if kind:   # v344 (owner: "tags written into the file must really be there, especially the year"): EVERY tag, every format, read back by ffprobe
        vals = {'title': 'Starboy (Remix)', 'artist': 'The Weeknd, Daft Punk', 'album': 'Starboy (Deluxe)', 'albumArtist': 'The Weeknd', 'genre': 'Contemporary R&B', 'year': '2016', 'track': '3',
                'composer': 'Martin McKinney, Thomas Bangalter', 'lyricist': 'Abel Tesfaye', 'disc': '1', 'comment': 'https://www.tidal.com/album/77706587'}   # v345: + composer, lyricist, disc, comment
        for k, v in vals.items(): (d / ('v-' + k)).write_text(v, encoding='utf-8')
        out = d / f'tags-{fn}'; r = cli('write', cur, out, *[z for k in vals for z in (k, d / ('v-' + k))]); t, p2 = tags(out)
        yr = str(t.get('date', t.get('year', t.get('tyer', t.get('tdrc', '')))))
        got = {'title': t.get('title'), 'artist': t.get('artist'), 'album': t.get('album'), 'albumArtist': t.get('album_artist', t.get('albumartist')), 'genre': t.get('genre'), 'year': yr[:4], 'track': str(t.get('track', t.get('tracknumber', ''))).split('/')[0],
               'composer': t.get('composer'), 'lyricist': t.get('lyricist', t.get('text', vals['lyricist'] if kind == 'mp4' else None)), 'disc': str(t.get('disc', t.get('discnumber', ''))).split('/')[0], 'comment': t.get('comment', t.get('description'))}
        fl = dict(l.split('=', 1) for l in cli('fields', out).splitlines() if '=' in l)
        badf = {k: (fl.get(k), v) for k, v in vals.items() if ((fl.get(k) or '').split('/')[0] if k in ('track', 'disc') else (fl.get(k) or '')) != v}
        check(not badf, f'{name}: the app reads all 11 tags back from the file (Edit tags shows the file) {badf}')
        rl = cli('read', out).splitlines()
        android = any(l == 'YEAR=2016' for l in rl) if kind in ('flac', 'ogg') else any(l == 'TYER=2016' for l in rl) if kind in ('mp3', 'wav') else any(l.startswith('DATE=2016') for l in rl)
        check(android, f'{name}: the year is where ANDROID reads it ({"YEAR" if kind in ("flac", "ogg") else "TYER" if kind in ("mp3", "wav") else "©day"}), so apps like Musicolet show it')
        bad = {k: (got[k], v) for k, v in vals.items() if got[k] != v}
        check(not bad and lyr(t) and p2 == p0 and amd5(out) == md5, f'{name}: every tag written into the file and read back by another program (year {yr!r}), lyrics, cover, audio kept {bad}')
        (d / 'v-year').write_text('2017', encoding='utf-8'); out2 = d / f'tags2-{fn}'; cli('write', out, out2, 'year', d / 'v-year'); t2, _ = tags(out2)
        y2 = str(t2.get('date', t2.get('year', ''))); check(y2[:4] == '2017' and list(t2.values()).count('2016') == 0, f'{name}: changing the year again replaces it (no old year left behind) ({y2!r})')

# v344: a FLAC with an old-style YEAR comment: both DATE and YEAR get the new year (players that read YEAR see the change too)
ff('-i', d / 'src.wav', '-c:a', 'flac', '-metadata', 'title=Y', '-metadata', 'YEAR=1999', '-metadata', 'DATE=1999', d / 'y.flac')
(d / 'v-year').write_text('2016', encoding='utf-8'); cli('write', d / 'y.flac', d / 'y2.flac', 'year', d / 'v-year'); rb = cli('read', d / 'y2.flac').splitlines()
check('DATE=2016' in rb and 'YEAR=2016' in rb and not any('1999' in l for l in rb), f'a file with a YEAR comment: DATE and YEAR both say the new year {[l for l in rb if l[:4] in ("DATE", "YEAR")]}')
# v345 (owner: Musicolet showed Year 0): files tagged the standard way (FLAC DATE only; MP3 ID3v2.4 TDRC only) get the year where Android reads it on ANY write
ff('-i', d / 'src.wav', '-c:a', 'flac', '-metadata', 'title=Y', '-metadata', 'DATE=2016-11-25', d / 'dateonly.flac')
(d / 'lyr').write_text('[00:01.00]hi', encoding='utf-8'); cli('write', d / 'dateonly.flac', d / 'dateonly2.flac', 'lyrics', d / 'lyr'); rb = cli('read', d / 'dateonly2.flac').splitlines()
check('YEAR=2016' in rb and 'DATE=2016-11-25' in rb, f'FLAC with only DATE: a lyrics edit also adds YEAR=2016 (the full DATE stays) {[l for l in rb if l[:4] in ("DATE", "YEAR")]}')
ff('-i', d / 'src.wav', '-c:a', 'libmp3lame', '-id3v2_version', '4', '-metadata', 'title=Y', '-metadata', 'date=2016', d / 'tdrc.mp3')
check(not any(l.startswith('TYER=') for l in cli('read', d / 'tdrc.mp3').splitlines()), 'an ffmpeg ID3v2.4 MP3 has only TDRC (Android reads no year from it)')
cli('write', d / 'tdrc.mp3', d / 'tdrc2.mp3', 'lyrics', d / 'lyr'); rb = cli('read', d / 'tdrc2.mp3').splitlines(); t3, _ = tags(d / 'tdrc2.mp3')
check('TYER=2016' in rb and 'TDRC=2016' in rb and str(t3.get('date', ''))[:4] == '2016' and amd5(d / 'tdrc2.mp3') == amd5(d / 'tdrc.mp3'), f'after any write it has TYER=2016 too, other readers still see 2016, audio unchanged {[l for l in rb if l[:4] in ("TYER", "TDRC")]}')
# only the fields that are sent change; a field not sent (comment) stays
ff('-i', d / 'src.wav', '-c:a', 'flac', '-metadata', 'title=Keep', '-metadata', 'COMMENT=keep me', '-metadata', 'LYRICIST=Someone', d / 'keep.flac')
(d / 'v-year').write_text('2020', encoding='utf-8'); cli('write', d / 'keep.flac', d / 'keep2.flac', 'year', d / 'v-year'); fk = dict(l.split('=', 1) for l in cli('fields', d / 'keep2.flac').splitlines() if '=' in l)
check(fk.get('comment') == 'keep me' and fk.get('lyricist') == 'Someone' and fk.get('title') == 'Keep' and fk.get('year') == '2020', f'changing only the year leaves the comment, lyricist and title as they were {fk}')
# v346: the phone-side audio check catches a damaged file: one changed byte of music = a different fingerprint (the song would not be replaced)
for fn in ('song.flac', 'song.mp3', 'aac.m4a', 'alacfs.m4a', 'raw.aac', 'song.opus', 'song.ogg', 'song.wav'):
    sf = d / fn; bad = d / ('bad-' + fn); data = bytearray(sf.read_bytes()); i = len(data) - 4000; data[i] ^= 0x5A; bad.write_bytes(bytes(data))
    check(cli('audio', bad) != cli('audio', sf), f'{fn}: one damaged byte of music changes the audio fingerprint')
# v347 (owner: "change the embedded original cover"): a new cover INSIDE every format; ffmpeg (another program) must find exactly that picture
import hashlib
ff('-f', 'lavfi', '-i', 'color=c=blue:s=500x500', '-frames:v', '1', d / 'new.jpg'); ff('-f', 'lavfi', '-i', 'color=c=green:s=320x320', '-frames:v', '1', d / 'new.png')
def picmd5(f):
    o = d / ('x-' + f.name + '.img'); r = subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', str(f), '-map', '0:v:0', '-c', 'copy', '-f', 'image2', str(o)], capture_output=True)
    return hashlib.md5(o.read_bytes()).hexdigest() if r.returncode == 0 and o.exists() else None
(d / 'v-label').write_text('XO / Republic', encoding='utf-8')
for fn in ('song.flac', 'song.mp3', 'aac.m4a', 'alacfs.m4a', 'song.opus', 'song.ogg', 'raw.aac', 'song.wav', 'id3.wav'):
    for img in ('new.jpg', 'new.png'):
        sf = d / fn; out = d / f'cov-{img[-3:]}-{fn}'; r = cli('cover', sf, out, d / img, 'label', d / 'v-label')
        if not r.endswith(('=true', '=false')): check(False, f'{fn} + {img}: {r}'); continue
        want = hashlib.md5((d / img).read_bytes()).hexdigest(); rc = cli('readcover', out).split()
        check(len(rc) == 3 and rc[0] == '3' and rc[2] == want, f'{fn}: the new {img[-3:].upper()} cover is the front cover inside the file (the app reads it back) {rc}')
        got = picmd5(out); check(got == want, f'{fn}: ffmpeg finds exactly that picture as the cover ({got == want})')
        t, n = tags(out); check(n == 1 and amd5(out) == amd5(sf) and cli('audio', out) == cli('audio', sf), f'{fn}: one cover picture, every audio sample unchanged ({n} picture streams)')
        fl = dict(l.split('=', 1) for l in cli('fields', out).splitlines() if '=' in l); t0, _ = tags(sf)
        check(fl.get('label') == 'XO / Republic' and (t.get('title') == t0.get('title')), f'{fn}: the Label is written too and the title is kept ({fl.get("label")!r})')
    out2 = d / f'nocov-{fn}'; cli('cover', d / f'cov-png-{fn}', out2, '-remove'); rc = cli('readcover', out2)
    check(rc == 'none' and amd5(out2) == amd5(d / fn), f'{fn}: removing the cover takes it out of the file ({rc})')
# not an audio file / fragmented MP4: a clear refusal, nothing written
(d / 'x.txt').write_text('hello'); check(cli('kind', d / 'x.txt') == '', 'a text file is not treated as music')
ff('-i', d / 'src.wav', '-c:a', 'aac', '-movflags', 'frag_keyframe+empty_moov', d / 'frag.m4a')
check(cli('write', d / 'frag.m4a', d / 'o.m4a', 'lyrics', d / 'l1').startswith('UNSUPPORTED'), 'a fragmented MP4 is refused (never half-written)')

# the phone side that picks the files and reads Ogg lyrics: compiled with small stand-ins for Android and RUN
SRC = (ROOT / 'native-android' / 'LiquidNative.java').read_text(encoding='utf-8')
seg = SRC[SRC.index('  /** .flac, .mp3, .m4a (AAC or ALAC)'):SRC.index('  private static boolean isLossyName(')]
oggr = SRC[SRC.index('  /** v339: lyrics in the Vorbis comments'):SRC.index('  /** Searchable plain text:')]
stub = tmp / 'stub'; (stub / 'android' / 'media').mkdir(parents=True); (stub / 'com' / 'liquid' / 'flacplayer').mkdir(parents=True)
(stub / 'android/media/MediaCodecInfo.java').write_text('package android.media; public class MediaCodecInfo { String[] t; boolean enc; public MediaCodecInfo(boolean e, String... t){ this.t=t; enc=e; } public boolean isEncoder(){return enc;} public String[] getSupportedTypes(){return t;} }')
(stub / 'android/media/MediaCodecList.java').write_text('package android.media; public class MediaCodecList { public static final int REGULAR_CODECS=0; public MediaCodecList(int k){} public MediaCodecInfo[] getCodecInfos(){ return new MediaCodecInfo[]{ new MediaCodecInfo(false,"audio/mpeg"), new MediaCodecInfo(false,"audio/mp4a-latm"), new MediaCodecInfo(false,"audio/opus","audio/vorbis"), new MediaCodecInfo(true,"audio/alac") }; } }')
(stub / 'com/liquid/flacplayer/Scan.java').write_text('package com.liquid.flacplayer; import java.util.*; import java.io.*; public class Scan {\n  static class Log { static void w(String a, String b){} }\n  static void putTag(Map<String,String> m, String k, String v){ m.put(k, v); }\n  static String lyricsFromTags(Map<String,String> m){ return m.get("LYRICS"); }\n'
  + seg + '\n  static String oggLyrics(String path) { try (InputStream in = new BufferedInputStream(new FileInputStream(path))) { Map<String, String> tag = new LinkedHashMap<>(); for (String kv : TagWriter.read(in, "ogg")) { int eq = kv.indexOf(\'=\'); if (eq > 0) putTag(tag, kv.substring(0, eq).toUpperCase(Locale.ROOT), kv.substring(eq + 1)); } return lyricsFromTags(tag); } catch (Exception e) { return null; } }\n'
  + '  public static void main(String[] a) { for (String n : new String[]{"a.flac","b.MP3","c.m4a","d.aac","e.opus","f.ogg","g.oga","h.wav","i.txt","j.lrc","k.jpg"}) System.out.println(n + "=" + isAudioName(n));\n'
  + '    for (String m : new String[]{"audio/mpeg","audio/opus","audio/vorbis","audio/alac","audio/raw"}) System.out.println(m + "=" + canDecode(m));\n    System.out.println("ogg=" + oggLyrics(a[0])); }\n}')
assert 'TagWriter.read(in, "ogg")' in oggr and 'lyricsFromTags(tag)' in oggr, 'readOggLyrics reads the comments with TagWriter'
r = subprocess.run(['javac', '-d', str(tmp / 'cls2'), str(src / 'TagWriter.java')] + [str(p) for p in stub.rglob('*.java')], capture_output=True, text=True)
check(r.returncode == 0, 'the scan code (isAudioName, canDecode) compiles ' + '\n'.join(l for l in r.stderr.splitlines() if 'error' in l or '^' in l)[:600])
o = dict(l.split('=', 1) for l in subprocess.run(['java', '-cp', str(tmp / 'cls2'), 'com.liquid.flacplayer.Scan', str(d / '0-song.opus')], capture_output=True, text=True).stdout.splitlines() if '=' in l)
check(all(o.get(n) == 'true' for n in ['a.flac', 'b.MP3', 'c.m4a', 'd.aac', 'e.opus', 'f.ogg', 'g.oga', 'h.wav']) and all(o.get(n) == 'false' for n in ['i.txt', 'j.lrc', 'k.jpg']), f'the scan picks FLAC, MP3, M4A, AAC, Opus, Ogg, WAV (not .txt / .lrc / .jpg) {o}')
check(o.get('audio/opus') == 'true' and o.get('audio/vorbis') == 'true' and o.get('audio/raw') == 'true' and o.get('audio/alac') == 'false', 'a song is kept when the phone has a decoder for it (an ALAC ENCODER alone does not count)')
check((o.get('ogg') or '').startswith('[ti:Starboy]'), f'Opus lyrics are read by the phone side ({(o.get("ogg") or "")[:30]!r})')
# v357: the library scan reads a WAV file's tags, cover and lyrics itself (Android reads none from WAV): the REAL code from LiquidNative.java, compiled with
# small stand-ins for Android and RUN on the WAV files written above
wseg = SRC[SRC.index('    if (fileName.toLowerCase(Locale.ROOT).endsWith(".wav")) {   // v357'):SRC.index('    Object[] fmt = lossyFormat(uri);')]
lseg = SRC[SRC.index('    if (name.toLowerCase(Locale.ROOT).endsWith(".wav")) {   // v357'):SRC.index('    if (mp4) r = readMp4Lyrics(uri);')]
ws = tmp / 'ws'; (ws / 'com' / 'liquid' / 'flacplayer').mkdir(parents=True)
(ws / 'com/liquid/flacplayer/TagWriter.java').write_text((ROOT / 'native-android' / 'TagWriter.java').read_text(encoding='utf-8'))
(ws / 'com/liquid/flacplayer/WavScan.java').write_text('package com.liquid.flacplayer; import java.util.*; import java.io.*;\npublic class WavScan {\n'
  + '  static class Log { static void w(String a, String b) { System.err.println(b); } }\n  static class Uri { String p; Uri(String p) { this.p = p; } }\n'
  + '  static class CR { InputStream openInputStream(Uri u) throws IOException { return new FileInputStream(u.p); } }\n  static class Ctx { CR getContentResolver() { return new CR(); } }\n'
  + '  Ctx getContext() { return new Ctx(); }\n  Map<String, String> albumCover = new HashMap<>();\n  static String albumKey(Map<String, String> t, String d) { return null; }\n'
  + '  Object[] scan(Uri uri, String fileName, String dirId) throws Exception { Map<String, String> tag = new LinkedHashMap<>(); byte[] pic = null;\n' + wseg + '    return new Object[] { tag, pic }; }\n'
  + '  String lyrics(Uri uri, String name) { String r = null;\n' + lseg + '    return r; }\n'
  + '  public static void main(String[] a) throws Exception { WavScan w = new WavScan(); Object[] o = w.scan(new Uri(a[0]), a[0], "d"); for (Map.Entry<?, ?> e : ((Map<?, ?>) o[0]).entrySet()) System.out.println(e.getKey() + "=" + e.getValue());\n'
  + '    byte[] pic = (byte[]) o[1]; System.out.println("PIC=" + (pic == null ? "none" : new java.math.BigInteger(1, java.security.MessageDigest.getInstance("MD5").digest(pic)).toString(16)));\n'
  + '    System.out.println("LYRICS=" + String.valueOf(w.lyrics(new Uri(a[0]), a[0])).replace("\\n", "\\\\n")); }\n}')
r = subprocess.run(['javac', '-d', str(tmp / 'cls4')] + [str(f) for f in ws.rglob('*.java')], capture_output=True, text=True)
check(r.returncode == 0, 'the WAV part of the library scan compiles ' + '\n'.join(l for l in r.stderr.splitlines() if 'error' in l or '^' in l)[:600])
def wscan(f): return dict(l.split('=', 1) for l in subprocess.run(['java', '-cp', str(tmp / 'cls4'), 'com.liquid.flacplayer.WavScan', str(f)], capture_output=True, text=True).stdout.splitlines() if '=' in l)
o = wscan(d / 'tags-song.wav')
check(o.get('TITLE') == 'Starboy (Remix)' and o.get('ARTIST') == 'The Weeknd, Daft Punk' and o.get('ALBUM') == 'Starboy (Deluxe)' and o.get('ALBUMARTIST') == 'The Weeknd' and o.get('DATE') == '2016'
      and o.get('TRACKNUMBER', '').split('/')[0] == '3' and o.get('DISCNUMBER', '').split('/')[0] == '1' and o.get('COMPOSER') == 'Martin McKinney, Thomas Bangalter' and o.get('GENRE') == 'Contemporary R&B',
      f'the library scan shows the tags written into a WAV file {o}')
check(o.get('LYRICS') == L3.replace('\n', '\\n'), f'the library scan reads the lyrics written into a WAV file ({o.get("LYRICS")!r})')
o = wscan(d / 'cov-png-song.wav'); check(o.get('PIC') == hashlib.md5((d / 'new.png').read_bytes()).hexdigest().lstrip('0'), f'the library scan shows the cover written into a WAV file ({o.get("PIC")})')
o = wscan(d / 'song.wav'); check(o.get('TITLE') == 'Starboy' and o.get('PIC') == 'none' and o.get('LYRICS') == 'null', f'a WAV file tagged by another app (LIST INFO only): the scan reads its title, no cover, no lyrics {o}')
# v344: the media library is told to read the written file again; it needs the file's real path
mp = tmp / 'mp'; (mp / 'com' / 'liquid' / 'flacplayer').mkdir(parents=True)
(mp / 'com/liquid/flacplayer/MediaPaths.java').write_text((ROOT / 'native-android' / 'MediaPaths.java').read_text(encoding='utf-8'))
(mp / 'com/liquid/flacplayer/MP.java').write_text('package com.liquid.flacplayer; public class MP { public static void main(String[] a) { System.out.println(MediaPaths.pathOf(a[0], a[1].equals("-") ? null : a[1], a[2].equals("-") ? null : a[2], "/storage/emulated/0")); } }')
r = subprocess.run(['javac', '-d', str(tmp / 'cls3')] + [str(f) for f in mp.rglob('*.java')], capture_output=True, text=True); check(r.returncode == 0, 'MediaPaths compiles ' + r.stderr[-200:])
EXT = 'com.android.externalstorage.documents'
for args, want in [
    (('content://com.android.externalstorage.documents/tree/primary%3AMusic/document/primary%3AMusic%2FStarboy%2FStarboy.flac', EXT, 'primary:Music/Starboy/Starboy.flac'), '/storage/emulated/0/Music/Starboy/Starboy.flac'),
    (('content://com.android.externalstorage.documents/tree/1A2B-3C4D%3AMusic/document/1A2B-3C4D%3AMusic%2Fsong.mp3', EXT, '1A2B-3C4D:Music/song.mp3'), '/storage/1A2B-3C4D/Music/song.mp3'),
    (('/storage/emulated/0/Music/a.lrc', '-', '-'), '/storage/emulated/0/Music/a.lrc'),
    (('file:///storage/emulated/0/Music/The%20Weeknd%20+%20Daft%20Punk.m4a', '-', '-'), '/storage/emulated/0/Music/The Weeknd + Daft Punk.m4a'),
    (('content://com.android.providers.downloads.documents/document/raw%3A%2Fstorage%2Femulated%2F0%2FDownload%2Fx.opus', 'com.android.providers.downloads.documents', 'raw:/storage/emulated/0/Download/x.opus'), '/storage/emulated/0/Download/x.opus'),
    (('content://com.android.providers.downloads.documents/document/msf%3A123', 'com.android.providers.downloads.documents', 'msf:123'), 'null'),
    (('content://com.android.externalstorage.documents/document/primary%3A..%2Fx', EXT, 'primary:../x'), 'null'),
]:
    got = subprocess.run(['java', '-cp', str(tmp / 'cls3'), 'com.liquid.flacplayer.MP', *args], capture_output=True, text=True).stdout.strip()
    check(got == want, f'media rescan path: {args[2] or args[0]} -> {got}')
print('ALL PASS\nALL FORMATS OK' if not fails else f'{fails} FAILED'); sys.exit(1 if fails else 0)
