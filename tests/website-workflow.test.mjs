// v354: the project website (docs/index.html) is published by the "website" job in .github/workflows/android.yml.
// Pages must use the "GitHub Actions" source: commits pushed with the Actions token (the unpack commit) never start a branch-source Pages build.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { wfFile } from './workflow-file.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const wf = wfFile(root);   // v357: andriod.yml or android.yml
const NOWF = !fs.existsSync(wf) && 'no .github/workflows/android.yml in this copy (zips drop dot-folders); it runs on GitHub';
const hasPy = spawnSync('python3', ['-c', 'import yaml'], { encoding: 'utf8' }).status === 0;

test('docs/index.html keeps every hook the website job fills in (real address, download link, absolute pictures)', () => {
  const h = fs.readFileSync(path.join(root, 'docs', 'index.html'), 'utf8');
  for (const hook of ['<meta name="theme-color"', 'content="social-preview.png"', '<meta name="twitter:card" content="summary_large_image">',
    '"image": "social-preview.png"', '"screenshots/home.png"', 'id="get" href="#install"', 'id="code" href="#install"']) {
    assert.ok(h.includes(hook), 'missing hook: ' + hook);
  }
  assert.ok(fs.existsSync(path.join(root, 'docs', 'social-preview.png')));
});

test('workflow: the website job deploys docs/ with GitHub Actions Pages, only from the default branch, and never blocks the APK', { skip: NOWF }, () => {
  const w = fs.readFileSync(wf, 'utf8');
  const job = w.slice(w.indexOf('\n  website:'), w.indexOf('\n  plan:'));
  assert.ok(job.length > 200, 'website job missing');
  assert.match(job, /needs: unpack/);
  assert.match(job, /github\.ref == format\('refs\/heads\/\{0\}', github\.event\.repository\.default_branch\)/);
  assert.match(job, /pages: write/); assert.match(job, /id-token: write/); assert.match(job, /contents: read/);
  assert.match(job, /actions\/configure-pages@v\d+/); assert.match(job, /actions\/upload-pages-artifact@v\d+/); assert.match(job, /actions\/deploy-pages@v\d+/);
  assert.match(job, /--jq '\.build_type'/);   // only deploys when Pages is set to GitHub Actions ("workflow"); otherwise a notice, not a failure
  // the apk job does not wait for the website, so a Pages problem can never stop an app update
  const apk = w.slice(w.indexOf('\n  apk:'));
  assert.doesNotMatch(apk.split('\n').find(l => l.includes('needs:')), /website/);
  // a zip upload keeps website-verify/ (Google Search Console files), like the picture folders
  assert.match(w, /':\(exclude\)website-verify' \| xargs -0 -r git rm/);
  assert.match(w, /rm -rf "\$SRC\/website-verify"/);
});

test('workflow: the website build step writes the real address, the repo links, a sitemap and copies verification files', { skip: NOWF || (!hasPy && 'no python yaml') }, () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'site-'));
  fs.cpSync(path.join(root, 'docs'), path.join(d, 'docs'), { recursive: true });
  fs.mkdirSync(path.join(d, 'website-verify'));
  fs.writeFileSync(path.join(d, 'website-verify', 'google0123abcd.html'), 'google-site-verification: google0123abcd.html');
  fs.writeFileSync(path.join(d, 'website-verify', 'photo.png'), 'not copied');
  const py = 'import yaml,sys\nw=yaml.safe_load(open(sys.argv[1]))\ns=[x for x in w["jobs"]["website"]["steps"] if x.get("name","").startswith("Build the site")][0]\nprint(s["run"])';
  const run = spawnSync('python3', ['-c', py, wf], { encoding: 'utf8' }).stdout;
  assert.ok(run.includes('PYSITE'));
  const r = spawnSync('bash', ['-c', run], { cwd: d, encoding: 'utf8', env: { ...process.env, BASE: 'https://ai.github.io/liquid', REPO: 'ai/liquid', GITHUB_STEP_SUMMARY: path.join(d, 'sum.md') } });
  assert.equal(r.status, 0, r.stderr);
  const h = fs.readFileSync(path.join(d, '_site', 'index.html'), 'utf8');
  assert.ok(h.includes('<link rel="canonical" href="https://ai.github.io/liquid/">'));
  assert.ok(h.includes('<meta property="og:image" content="https://ai.github.io/liquid/social-preview.png">'));
  assert.ok(h.includes('id="get" href="https://github.com/ai/liquid/releases/latest"'));
  assert.ok(h.includes('"https://ai.github.io/liquid/screenshots/home.png"'));
  for (const m of h.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) JSON.parse(m[1]);
  assert.match(fs.readFileSync(path.join(d, '_site', 'sitemap.xml'), 'utf8'), /<loc>https:\/\/ai\.github\.io\/liquid\/<\/loc>/);
  const files = fs.readdirSync(path.join(d, '_site'));
  assert.ok(files.includes('google0123abcd.html') && !files.includes('photo.png') && files.includes('social-preview.png') && files.includes('screenshots'));
  // only the public page goes online: no handoff notes, bug reports or recordings
  assert.ok(!files.some(f => /\.md$/i.test(f)) && !files.includes('recordings') && !files.includes('archive'));
});

// v360: deploy-pages run in the same job, half a second after upload-pages-artifact, often found "No artifacts named github-pages"
// (the artifact list lags behind the upload, actions/deploy-pages#451), and re-running that job uploaded the site twice ("Multiple artifacts").
test('workflow v360: the website job only uploads; website-deploy publishes in its own job with three tries, so a re-run never uploads twice', { skip: NOWF || (!hasPy && 'no python yaml') }, () => {
  const py = 'import yaml,sys,json\nw=yaml.safe_load(open(sys.argv[1]))\nprint(json.dumps(w["jobs"]))';
  const jobs = JSON.parse(spawnSync('python3', ['-c', py, wf], { encoding: 'utf8' }).stdout);
  const uses = j => j.steps.map(s => s.uses || '').filter(Boolean);
  assert.ok(uses(jobs.website).some(u => u.startsWith('actions/upload-pages-artifact@')), 'the website job uploads the site');
  assert.ok(!uses(jobs.website).some(u => u.startsWith('actions/deploy-pages@')), 'deploy in the same job as the upload races the artifact list');
  assert.equal(jobs.website.outputs.deploy, '${{ steps.site.outputs.ok }}');
  const d = jobs['website-deploy'];
  assert.ok(d, 'website-deploy job missing');
  assert.equal(d.needs, 'website');
  assert.match(d.if, /needs\.website\.outputs\.deploy == 'true'/);
  assert.equal(d.permissions.pages, 'write'); assert.equal(d.permissions['id-token'], 'write');
  assert.equal(d.environment.name, 'github-pages');
  const dep = d.steps.filter(s => (s.uses || '').startsWith('actions/deploy-pages@'));
  assert.equal(dep.length, 3, 'three tries');
  assert.equal(dep[0]['continue-on-error'], true); assert.equal(dep[1]['continue-on-error'], true);
  assert.ok(!dep[2]['continue-on-error'], 'the last try must fail the job, so a real problem still shows red');
  assert.match(dep[1].if, /steps\.deployment\.outcome == 'failure'/);
  assert.match(dep[2].if, /steps\.deployment2\.outcome == 'failure'/);
  assert.ok(d.steps.some(s => /sleep 30/.test(s.run || '')) && d.steps.some(s => /sleep 90/.test(s.run || '')));
  assert.ok(![].concat(jobs.apk.needs || []).some(n => /website/.test(n)), 'a website problem never stops an app update');
});
