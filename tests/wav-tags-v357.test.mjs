// v357 (owner: "the cover and tag editor work for ALL music formats, right? make sure"): WAV joins FLAC, MP3, AAC / ALAC (.m4a), raw .aac, Opus and Ogg.
// The real files (ffmpeg-made WAVs, both kinds) are checked by tests/java-probe-allformats.py; these tests pin the wiring.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WF_NAMES, wfFile, wfRel } from './workflow-file.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const rd = p => fs.readFileSync(path.join(root, p), 'utf8');

test('TagWriter: WAV is sniffed, written (id3 chunk + LIST INFO), read, and its audio fingerprint is the fmt + data chunks', () => {
  const j = rd('native-android/TagWriter.java');
  assert.match(j, /h\[8\] == 'W' && h\[9\] == 'A' && h\[10\] == 'V' && h\[11\] == 'E'\) return "wav"/);
  assert.ok(j.includes('if ("wav".equals(kind)) return wav(new DataInputStream(in), out, tags, cover);'));
  for (const f of ['private static boolean wav(', 'static void fixRiffSize(java.io.File f)', 'static byte[][] wavTagChunks(', 'static String wavLyrics(', 'private static byte[] newInfo(']) assert.ok(j.includes(f), f);
  assert.ok(j.includes('chunk(out, "id3 ", t.toByteArray());'));                       // the new ID3 tag goes in a chunk at the end
  assert.ok(j.includes('mp3(new DataInputStream(new ByteArrayInputStream(oldId3 == null ? new byte[0] : oldId3)), t, tags, cover);'));   // made by the MP3 code
  assert.match(j, /boolean audio = id\.equals\("data"\) \|\| id\.equals\("fmt "\)/);
  assert.ok(j.includes('boolean id3 = "mp3".equals(kind) || "wav".equals(kind);'));
  // Android 5.1 rules: checked for the whole native code by the existing API guard test
});

test('LiquidNative: the WAV header size is set after writing; WAV tags, cover and lyrics are read by the scan', () => {
  const n = rd('native-android/LiquidNative.java');
  assert.ok(n.includes('if ("wav".equals(kind)) TagWriter.fixRiffSize(tmp);'));
  assert.ok(n.indexOf('TagWriter.fixRiffSize(tmp)') < n.indexOf('the new cover did not read back'));   // before every check that reads the new file
  assert.ok(n.includes('boolean id3k = "mp3".equals(kind) || "wav".equals(kind);'));
  assert.ok(n.includes('TagWriter.fields(TagWriter.read(in, "wav"), "wav")') && n.includes('TagWriter.readCover(in, "wav")') && n.includes('TagWriter.wavLyrics(in)'));
});

test('the app: every format it scans can hold tags, a cover and lyrics (canEmbed), WAV included', () => {
  const m = rd('src/main.js');
  const re = m.match(/const canEmbed = t => !!t && \/\\\.\(([a-z0-9|]+)\)\$\/i/);
  assert.ok(re, 'canEmbed regex');
  const embed = new Set(re[1].split('|'));
  const scan = rd('native-android/LiquidNative.java').match(/return l\.endsWith\("\.flac"\)[^;]+;/)[0].match(/\.endsWith\("\.([a-z0-9]+)"\)/g).map(x => x.slice(12, -2));   // '.endsWith(".flac")' -> 'flac'
  for (const e of scan) assert.ok(embed.has(e), 'scanned but not writable: ' + e);
  assert.ok(!/\(WAV\) can not hold a cover/.test(m));
});

test('the workflow file is found as andriod.yml (owner) or android.yml, so no workflow test is skipped on GitHub', () => {
  assert.deepEqual(WF_NAMES.slice(0, 2), ['andriod.yml', 'android.yml']);
  assert.match(wfFile(root), /\.github[\\/]workflows[\\/](andriod|android|Andriod|Android)\.yml$/);
  assert.match(wfRel(root), /^\.github\/workflows\/[A-Za-z]+\.yml$/);
  for (const f of ['workflow-test-job', 'key-guard', 'website-workflow', 'logo-notification-workflow', 'update-fileprovider', 'fixes-session4', 'cover-album-key-v356']) {
    const t = rd(`tests/${f}.test.mjs`);
    assert.ok(t.includes("from './workflow-file.mjs'"), f + ' uses the helper');
    assert.ok(!/(new URL\('\.\.\/\.github\/workflows\/android\.yml'|path\.join\(root, '\.github', 'workflows', 'android\.yml'\)|'\.github\/workflows\/android\.yml'\))/.test(t), f + ' has no fixed android.yml path left');
  }
});

test('docs say WAV can be tagged too', () => {
  const md = rd('README.md');
  assert.ok(md.includes('raw AAC, Ogg / Opus and WAV.') && md.includes('inside FLAC, MP3, M4A, Ogg / Opus and WAV files'));
  assert.ok(rd('docs/FEATURES.md').includes('| K44 | **Tags, covers and lyrics written into WAV too (v357)**'));
});
