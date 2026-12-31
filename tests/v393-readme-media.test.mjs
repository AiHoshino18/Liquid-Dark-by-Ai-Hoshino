// v393 (owner): README / website screenshots and recordings retaken from the current UI (all six glass-bar icons; Settings from its own icon), and the
// picture sheet rows that squeezed their label to one letter a line.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, statSync } from 'node:fs';
const R = p => new URL('../' + p, import.meta.url);
test('v393 picture sheets: a row\'s description goes under its label (it squeezed "Cover inside the files…" to one letter a line)', () => {
  const C = readFileSync(R('src/styles/app.css'), 'utf8');
  assert.match(C, /#sheet \.sheetbox \.row:not\(\.covsel\)\{flex-wrap:wrap;row-gap:3px\}/);
  assert.match(C, /#sheet \.sheetbox \.row:not\(\.covsel\)>\.s\{flex:1 1 100%;/);
  assert.match(C, /#sheet \.row\.covsel \.s\{flex:none;max-width:40%/, 'the song picker keeps its one-line text beside the title');
});
test('v393 README media: every picture and recording the README links exists; the scripts that take them are in the project', () => {
  const md = readFileSync(R('README.md'), 'utf8'), files = [...new Set(md.match(/docs\/(screenshots|recordings)\/[A-Za-z0-9/_.-]+\.(png|mp4)/g))];
  assert.ok(files.length >= 40, files.length);
  for (const f of files) assert.ok(existsSync(R(f)) && statSync(R(f)).size > 5000, f);
  for (const s of ['tests/readme_common_v393.py', 'tests/readme_shots_v393.py', 'tests/readme_record_v393.py', 'tests/lyrics_formats_shots_v393.py']) assert.ok(existsSync(R(s)), s);
  const c = readFileSync(R('tests/readme_common_v393.py'), 'utf8');
  assert.match(c, /s\.tabs = \{ home: true, albums: true, library: true, search: true, stats: true, settings: true \}/, 'all six icons in the glass bar');
  assert.match(c, /'gearHide': 6/, 'the top-right Settings button has faded: Settings opens from the glass bar');
  assert.doesNotMatch(readFileSync(R('tests/lyrics_formats_shots_v393.py'), 'utf8'), /check\([^)]*Save in app only/, 'no "Save in app only" any more');
});
