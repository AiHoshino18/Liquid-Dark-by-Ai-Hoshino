// The app must open on an old Android System WebView (Android 12 came with version 91): newer browser functions need a stand-in in src/oldweb.js.
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
const dir = new URL('../src/', import.meta.url), old = fs.readFileSync(new URL('oldweb.js', dir), 'utf8');
test('oldweb.js is the first import of the page', () => assert.match(fs.readFileSync(new URL('main.js', dir), 'utf8').match(/^import .*$/m)[0], /'\.\/oldweb\.js'/));
test('no newer browser function without a stand-in', () => {
  for (const f of fs.readdirSync(dir).filter(n => n.endsWith('.js') && n !== 'oldweb.js')) for (const [, k] of fs.readFileSync(new URL(f, dir), 'utf8').matchAll(/(Object\.hasOwn|structuredClone|\.at|\.findLast(?:Index)?|\.toSorted|\.toReversed|\.toSpliced|Object\.groupBy|Promise\.withResolvers|AbortSignal\.(?:timeout|any))\(/g)) assert.ok(old.includes(k), f + ' uses ' + k);
});
