// v356 (owner): the cover inside the files for a whole album OR the songs you choose (and a single song, as before);
// the signing key is named "ai hoshino" (an older key store named "liquid dark" still builds: same key, same certificate).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { wfFile } from './workflow-file.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const rd = p => fs.readFileSync(path.join(root, p), 'utf8');
const wf = wfFile(root);   // v357: andriod.yml or android.yml
const NOWF = !fs.existsSync(wf) && 'no .github/workflows/android.yml in this copy (zips drop dot-folders); it runs on GitHub';

test('cover inside the files: an album asks Whole album / Choose songs, with a tick list, progress and a summary', () => {
  const m = rd('src/main.js');
  for (const f of ['function coverChoose(albumId)', 'function coverSongsSheet()', 'function coverSelDone()']) assert.ok(m.includes(f), f);
  for (const a of ["case 'alc-cover': if (coverOn()) coverChoose(d.id)", "case 'cov-all':", "case 'cov-some':", "case 'cov-tog':", "case 'cov-selall':", "case 'cov-selnone':", "case 'cov-next':"]) assert.ok(m.includes(a), a);
  assert.match(m, /data-act="cov-all"><span class="lbl"[^>]*>Whole album</);
  assert.match(m, /data-act="cov-some"><span class="lbl"[^>]*>Choose songs…</);
  assert.match(m, /data-act="cov-next"\$\{n \? '' : ' disabled'\}/);                       // Next is off with nothing ticked
  assert.match(m, /disabled aria-disabled="true"/);                                         // a song that can not hold a cover can not be ticked
  assert.match(m, /`Saving the cover: \$\{i \+ 1\} of \$\{n\}…`/);                          // progress, song by song
  assert.match(m, /Not changed: \$\{names\}/);                                               // the summary names the songs that failed
  assert.match(m, /`\$\{list\.length\} of \$\{ok\.length\} songs of \$\{label\}`/);
  // the album picture sheet (press and hold an album) offers it too, only when the setting is on and a song can hold a cover
  const alp = m.slice(m.indexOf('function alpEdit(id)'), m.indexOf('function alpDone('));
  assert.match(alp, /const cw = coverOn\(\) && albumTracks\(id\)\.some\(canEmbed\)/);   // v379: always offered (it asks first), no Settings switch assert.match(alp, /data-act="alc-cover"/);
  // a single song still goes straight to the picture
  assert.ok(m.includes("case 'tm-cover': if (coverOn() && menuTrack()) coverPick([menuTrack()]"));
  // one Undo for everything that changed is kept
  assert.ok(m.includes('() => coverUndo(done)'));
  const css = rd('src/styles/app.css');
  assert.ok(css.indexOf('#sheet .covsellist') > 0 && css.indexOf('#sheet .covsellist') < css.indexOf('/* ===== v222 (third pass)'));
});

test('signing: the build uses the key name "ai hoshino" unless the workflow passes another (LF_KEY_ALIAS)', () => {
  const sh = rd('scripts/install-native.sh');
  assert.ok(sh.includes('keyAlias (System.getenv("LF_KEY_ALIAS") ?: "ai hoshino")'));
  assert.ok(!/keyAlias "liquid dark"/.test(sh));
  const r = rd('signing/README.md');
  assert.ok(r.includes('-alias "ai hoshino"') && r.includes('`liquid dark` still works'));
  assert.match(r, /CN=AiHoshino, OU=AiHoshino, O=AiHoshino, L=AiHoshino, ST=AiHoshino, C=JP/);
});

test('install-native.sh really writes that signing block into build.gradle when the key file exists', () => {
  const sh = rd('scripts/install-native.sh');
  const a = sh.indexOf("python3 - <<'PY'\n"), b = sh.indexOf('\nPY\n', a);
  assert.ok(a > 0 && b > a);
  const py = sh.slice(a + "python3 - <<'PY'\n".length, b);
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'gradle-'));
  fs.mkdirSync(path.join(d, 'android/app/src/main'), { recursive: true }); fs.mkdirSync(path.join(d, 'signing'));
  fs.writeFileSync(path.join(d, 'android/app/build.gradle'), 'apply plugin: "com.android.application"\ndependencies {\n}\n');
  fs.writeFileSync(path.join(d, 'android/app/src/main/AndroidManifest.xml'), '<manifest xmlns:android="http://schemas.android.com/apk/res/android"><application android:theme="@style/AppTheme"></application></manifest>');
  fs.writeFileSync(path.join(d, 'signing/liquid-dark.keystore'), 'x');
  const run = spawnSync('python3', ['-c', py], { cwd: d, encoding: 'utf8' });
  const g = fs.readFileSync(path.join(d, 'android/app/build.gradle'), 'utf8');
  assert.ok(g.includes('keyAlias (System.getenv("LF_KEY_ALIAS") ?: "ai hoshino")'), run.stderr.slice(-400));
  assert.ok(g.includes('storePassword System.getenv("LF_STORE_PASSWORD")'));
  assert.ok(!/AiHoshino/.test(g), 'no password is ever written into build.gradle');
});

test('workflow: Restore signing key finds "ai hoshino" or the older "liquid dark" and hands it to the build', { skip: NOWF }, () => {
  const w = fs.readFileSync(wf, 'utf8');
  assert.ok(w.includes('for A in "ai hoshino" "liquid dark"; do'));
  assert.ok(w.includes('echo "LF_KEY_ALIAS=$ALIAS" >> "$GITHUB_ENV"'));
  assert.ok(w.includes("has no key named 'ai hoshino' (or the older 'liquid dark')"));
  assert.ok(!w.includes('-alias "liquid dark" >/dev/null'));
});
