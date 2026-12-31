// Search inside Settings (src/setsearch.js) and the step-by-step Google Drive guide.
import test from 'node:test'; import assert from 'node:assert/strict'; import { readFileSync } from 'node:fs';
import { findSettings, sNorm, ALIAS } from '../src/setsearch.js'; import { KINDS } from '../src/online.js';
const M = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8'), R = (title, text = '', section = '', page = '', pageName = '') => ({ title, text, section, page, pageName });
const rows = [R('Crossfade', 'The end of a song blends into the next one.', 'Playback'), R('Volume levelling', 'ReplayGain loudness', 'Playback'), R('Text size', 'Text size: Large', 'Lyrics'), R('Equalizer', 'Opens your phone\'s equalizer', 'Playback'), R('Online library', 'Connect Jellyfin, Navidrome', 'Library'), R('Greeting', 'Say hello', 'Greeting and shortcuts', 'homeset', 'Home screen'), R('Music folder', 'Crossfade is not here', 'Library')];
const t = q => findSettings(rows, q).map(r => r.title);
test('a setting is found by its name, its text, its section and other words for it', () => {
  assert.deepEqual(t('crossf'), ['Crossfade', 'Music folder'], 'the name counts more than the text'); assert.deepEqual(t('jellyfin'), ['Online library']); assert.deepEqual(t('EQ'), ['Equalizer']); assert.equal(t('font')[0], 'Text size'); assert.deepEqual(t('normalize'), ['Volume levelling']); assert.deepEqual(t('home greeting'), ['Greeting']);
  assert.deepEqual(t(''), []); assert.deepEqual(t('   '), []); assert.deepEqual(t('zzz'), []); assert.deepEqual(t('constructor'), []); assert.equal(sNorm('Ünïcödé & x'), 'unicode x'); assert.ok(Object.values(ALIAS).every(Boolean));
});
test('every settings sub-page is searched', () => { const l = M.match(/const SET_PAGES = \{([^\n]*)\}/)[1]; for (const p of ['animation', 'homeset', 'bgset', 'npui', 'navcustom', 'lysize', 'lyranim', 'online', 'widgets', 'phoneinfo']) { assert.ok(l.includes(p + ':'), p); assert.match(M, new RegExp('^  ' + p + ': \\(', 'm')); } });
test('the Google Drive guide has the steps people got stuck on', () => {
  const g = KINDS.gdrive.steps.join('\n'), k = KINDS.gdrivelink.steps.join('\n'); for (const x of [/Enable/, /Test users/, /Add users/, /Desktop app/, /Client secret/, /<b>Continue<\/b>, not Back to safety/, /7 days/, /Publish app/]) assert.match(g, x); for (const x of [/Anyone with the link/, /Enable/, /API key/, /Select API restrictions/, /None/]) assert.match(k, x);
});
