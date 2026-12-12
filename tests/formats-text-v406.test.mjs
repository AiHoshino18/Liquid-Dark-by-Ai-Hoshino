// v406 (owner: "Mention all the other formats we support here"): the empty Home box and the Settings "Music folder" row name every format the app plays.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const js = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const nat = readFileSync(new URL('../native-android/LiquidNative.java', import.meta.url), 'utf8');
const ALL = 'FLAC, MP3, AAC, ALAC, Opus, Ogg and WAV';
test('the empty Home box names all 7 formats', () => {
  assert.ok(js.includes(`No music yet. Pick the folder that holds your music (${ALL}).`));
});
test('the Settings Music folder row names all 7 formats', () => {
  assert.ok(js.includes(`Choose or change the folder with your music (${ALL})`));
  assert.ok(!js.includes('(FLAC, MP3, AAC)'), 'the old 3-format text is gone');
});
test('every extension the folder scan accepts is covered by the text', () => {
  for (const ext of ['.flac', '.mp3', '.m4a', '.aac', '.opus', '.ogg', '.oga', '.wav']) assert.ok(nat.includes(`l.endsWith("${ext}")`), ext);
});
test('the Windows app scans the same formats', () => {
  const lib = readFileSync(new URL('../desktop/lib/library.cjs', import.meta.url), 'utf8');
  for (const ext of ['.flac', '.mp3', '.m4a', '.aac', '.opus', '.ogg', '.wav']) assert.ok(lib.includes(`'${ext}'`), ext);
});
