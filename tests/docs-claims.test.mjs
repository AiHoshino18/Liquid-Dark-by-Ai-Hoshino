// Each documentation / config fix from the bug report is asserted here, so the claim is checked by npm test.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = p => readFileSync(join(root, p), "utf8");
const lines = p => read(p).split("\n");

// #19: the Android workflow (.github/workflows/android.yml) is kept in the GitHub repo by the owner, not in the project zip
// (a .github folder inside an uploaded zip is ignored by the unpack job), so nothing here requires it.

test("#57 EXTRA_DETAILS marks the Hi-res items as superseded", () => {
  assert.match(read("docs/EXTRA_DETAILS.md"), /SUPERSEDED/);
});

test("#58 HANDOFF says FLAC first and MP3 / AAC also play", () => {
  assert.match(read("docs/HANDOFF.md"), /FLAC first.*MP3 and AAC \/ M4A also play/);
});

test("#59 HANDOFF file counts match the project (checked in full by handoff-counts.test.mjs)", () => {
  assert.match(read("docs/HANDOFF.md"), /^Tests \(tests\/\): \d+ files \(\d+ \*\.test\.mjs\)/m);
});

test("#60 HANDOFF marks the stale ReplayGain / sleep-timer lines as stale", () => {
  assert.ok((read("docs/HANDOFF.md").match(/STALE/g) || []).length >= 3);
});

test("#61 EXTRA_DETAILS tile counts: 16 tags, 3 cover tiles", () => {
  const t = read("docs/EXTRA_DETAILS.md");
  assert.match(t, /"Tags" \(16 tiles/);
  assert.match(t, /3 Cover tiles/);
  assert.doesNotMatch(t, /4 Cover tiles/);
});

test("#62 SETTINGS_EXPORT_REPORT: the profile photo is not exported", () => {
  assert.match(read("docs/SETTINGS_EXPORT_REPORT.md"), /not exported/);
});

test("#63 README: 'More widgets' sits under Listening Stats, not under the pictures list", () => {
  const l = lines("README.md");
  const more = l.findIndex(x => x.includes("**More widgets.**"));
  const pics = l.findIndex(x => x.startsWith("### Pictures you can send live"));
  const stats = l.findIndex(x => x.includes("**Listening Stats**"));
  assert.ok(more > -1 && pics > -1 && stats > -1);
  assert.ok(stats < more && more < pics, "bullet is between Listening Stats and the pictures heading");
});

test("#66 package-lock engines.node matches package.json", () => {
  const pkg = JSON.parse(read("package.json"));
  const lock = JSON.parse(read("package-lock.json"));
  assert.equal(lock.packages[""].engines.node, pkg.engines.node);
});

test("#68 UPDATES.md has no duplicate version headings and no stray top-level '# Updates'", () => {
  const heads = lines("UPDATES.md").filter(l => l.startsWith("## "));
  const seen = new Set(), dup = [];
  for (const h of heads) { if (seen.has(h)) dup.push(h); seen.add(h); }
  assert.deepEqual(dup, []);
  assert.ok(!lines("UPDATES.md").some(l => l === "# Updates"));
  assert.ok(!heads.some(h => h.includes("(this version)")), "no heading carries the (this version) marker");
});

test("#69 UPDATES.md and HANDOFF point out the files that are not in the ZIP", () => {
  assert.match(read("UPDATES.md"), /HISTORICAL FILE REFERENCES/);
  assert.match(lines("HANDOFF_STATUS.md")[0], /BUGS\.txt/);
});

test("#70 the sleep timer text matches src/sleep.js", () => {
  const sleep = read("src/sleep.js");
  assert.match(sleep, /SLEEP_MINUTES = \[5, 10, 15, 30, 45, 60\]/);
  assert.match(read("UPDATES.md"), /5 \/ 10 \/ 15 \/ 30 \/ 45 \/ 60/);
});

test("v351 README: plain one-line answer first, FAQ question headings, keyword alt text, Ai section kept", () => {
  const md = read("README.md");
  const first = md.split("\n").slice(0, 4).join(" ");
  for (const k of ["local music player", "Android", "Apple Music UI", "Liquid Glass UI", "FLAC", "MP3", "AAC", "ALAC", "Opus", "Ogg"]) assert.ok(first.includes(k), k);
  assert.match(md, /^## Questions people search for$/m);
  for (const q of ["### Is there a local music player for Android with an Apple Music UI?", "### Is there a Liquid Glass music player for Android?",
    "### Which audio formats does it play?", "### Does it work offline, without an account?", "### Is it made by Apple?"]) assert.ok(md.includes(q), q);
  // answers are plain text, never hidden in a collapsed <details> block (AI search may skip hidden text)
  const faq = md.slice(md.indexOf("## Questions people search for"), md.indexOf("## Hi, I'm Ai"));
  assert.ok(faq.length > 500 && !/<details/i.test(faq));
  assert.match(md, /alt="Liquid Dark Home screen: Apple Music UI style local music player for Android with Liquid Glass UI"/);
  assert.ok(md.indexOf("## Questions people search for") < md.indexOf("## Hi, I'm Ai ☆"));
  assert.match(md, /Ai Hoshino\. Yes, the one with the stars in her eyes\. Hello! ☆/);
});

test("v352 README: at-a-glance table + Apple Music alternative / iPhone style / install questions", () => {
  const md = read("README.md");
  assert.match(md, /^## Liquid Dark at a glance$/m);
  for (const row of ["| **Audio formats** |", "| **Android version** | Android 5.1 (API 22) and newer |", "| **Price** | Free. Open source under the MIT license.", "| **Download** |"]) assert.ok(md.includes(row), row);
  // v353: one table, one answer per question (an earlier merge left two of each)
  assert.equal(md.split("## Liquid Dark at a glance").length, 2);
  for (const h of md.split("\n").filter(l => l.startsWith("### "))) assert.equal(md.split("\n" + h + "\n").length, 2, "twice: " + h);
  for (const q of ["### Is there an Apple Music alternative for local music files on Android?",     "### Is there an iOS or iPhone style music player for Android?", "### How do I install it?", "### How is it different from the Apple Music app on Android?"]) assert.ok(md.includes(q), q);
  assert.ok(md.indexOf("## Liquid Dark at a glance") < md.indexOf("## Questions people search for"));
  assert.match(md.split("\n").slice(0, 4).join(" "), /No subscription/);
});

test("v352 docs/index.html: GitHub Pages landing page for search engines (title, meta, JSON-LD, FAQ, pictures)", () => {
  const html = read("docs/index.html");
  assert.ok(existsSync(join(root, "docs/.nojekyll")));
  const title = html.match(/<title>([^<]+)<\/title>/)[1];
  assert.ok(title.length <= 60 && /Apple Music/.test(title) && /Android/.test(title), title);
  const desc = html.match(/<meta name="description" content="([^"]+)">/)[1];
  assert.ok(desc.length <= 160 && /Liquid Glass UI/.test(desc) && /local music player/.test(desc), desc.length);
  const ld = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m => JSON.parse(m[1]));
  assert.deepEqual(ld.map(x => x["@type"]), ["SoftwareApplication", "FAQPage"]);
  assert.equal(ld[0].operatingSystem, "Android 5.1 or newer");
  assert.equal(ld[0].offers.price, "0");
  assert.ok(ld[1].mainEntity.length >= 5);
  // every FAQ question in the structured data is also on the visible page (Google requires the text to be visible)
  for (const q of ld[1].mainEntity) {
    const words = q.name.replace(/Liquid Dark/g, "it").replace(/\?$/, "").split(" ").slice(-4).join(" ");
    assert.ok(html.includes(words), q.name);
  }
  for (const src of [...html.matchAll(/(?:src|content)="(screenshots\/[^"]+)"/g)].map(m => m[1])) assert.ok(existsSync(join(root, "docs", src)), src);
  assert.ok([...html.matchAll(/<img [^>]*alt="([^"]+)"/g)].every(m => /Liquid Dark|Apple Music/.test(m[1])));
  // v354: outside links only to the official sources the page cites
  assert.ok(!/<details/i.test(html) && !/https?:\/\/(?!schema\.org|opensource\.org|github\.com|www\.apple\.com\/newsroom|xiph\.org|opus-codec\.org)/.test(html.replace(/'https:\/\/github\.com\/'/, "")));
});

test("v353 README shows the website picture (docs/screenshots/website-phone.png) with keyword alt text, and keeps the More keywords line", () => {
  const md = read("README.md");
  assert.ok(existsSync(join(root, "docs/screenshots/website-phone.png")));
  assert.match(md, /^## The Liquid Dark website$/m);
  assert.match(md, /<img src="docs\/screenshots\/website-phone.png" width="30%" alt="Liquid Dark website on a phone: an Apple Music style local music player for Android with a Liquid Glass UI[^"]*">/);
  assert.ok(md.indexOf("## The Liquid Dark website") < md.indexOf("## Hi, I'm Ai ☆"));
  assert.match(md, /More keywords, so you can find it: Apple Music style player, Apple Music alternative/);
  assert.equal(md.split("More keywords, so you can find it").length, 2);
});

test("v354 README + website: numbers match the code, official sources cited, short quote, social preview 1280x640 under 1 MB", () => {
  const md = read("README.md"), html = read("docs/index.html");
  // the numbers come from the code, so they cannot drift silently
  const ly = read("src/lysize.js");
  assert.match(ly, /LY_MIN = 14, LY_MAX = 48/);
  assert.ok(md.includes("lyrics text from **14 to 48 px**") && html.includes("lyrics from <strong>14 to 48 px</strong>"));
  assert.match(read("src/main.js"), /data-fxk="xfSec" min="1" max="12"/);
  assert.ok(md.includes("**1–12 seconds** of crossfade"));
  const checks = readdirSync(join(root, "tests")).filter(f => f.endsWith("-check.py")).length;
  assert.ok(md.includes(`**${checks} browser checks**`) && html.includes(`<strong>${checks} browser checks</strong>`), "browser checks: " + checks);
  assert.ok(md.includes("- **7 audio formats:** FLAC, MP3, AAC, ALAC, Opus, Ogg Vorbis and WAV"));
  assert.match(read("package.json"), /"version": "0\.210\.0"/);
  // sources (GEO study: citing sources and statistics raise visibility in AI answers)
  for (const u of ["https://www.apple.com/newsroom/2025/06/apple-introduces-a-delightful-and-elegant-new-software-design/", "https://xiph.org/flac/", "https://github.com/macosforge/alac", "https://opus-codec.org/"]) {
    assert.ok(md.includes(u) && html.includes(u), u);
  }
  const q = md.match(/"combines the optical qualities of glass with a fluidity"/);
  assert.ok(q && q[0].split(" ").length < 15);
  assert.ok(md.indexOf("## Liquid Dark in numbers") < md.indexOf("## Questions people search for"));
  assert.ok(md.indexOf("## What \"Apple Music UI\" and \"Liquid Glass UI\" mean here") < md.indexOf("## Hi, I'm Ai ☆"));
  // social preview: GitHub recommends 1280x640, under 1 MB
  const png = readFileSync(join(root, "docs/social-preview.png"));
  assert.equal(png.readUInt32BE(16), 1280); assert.equal(png.readUInt32BE(20), 640);
  assert.ok(png.length < 1024 * 1024, String(png.length));
  assert.match(md, /<img src="docs\/social-preview.png" width="100%" alt="Liquid Dark: Apple Music UI and Liquid Glass UI local music player for Android[^"]*">/);
  assert.match(html, /<meta property="og:image" content="social-preview.png">/);
  assert.ok(md.indexOf("docs/social-preview.png") < md.indexOf("## Hi, I'm Ai ☆"));
});

test("v355 README full-resolution gallery: 6 real 1170x2532 screenshots with keyword file names and alt text; the share picture is 1280x640", () => {
  const md = read("README.md");
  const dir = join(root, "docs/screenshots/hd");
  const files = readdirSync(dir).filter(f => f.endsWith(".png")).sort();
  assert.equal(files.length, 6, files.join(", "));
  for (const f of files) {
    assert.match(f, /^liquid-dark-[a-z0-9-]+\.png$/);
    const png = readFileSync(join(dir, f));
    assert.equal(png.readUInt32BE(16), 1170, f); assert.equal(png.readUInt32BE(20), 2532, f);
    assert.ok(new RegExp(`<a href="docs/screenshots/hd/${f}"><img src="docs/screenshots/hd/${f}" width="30%" alt="Liquid Dark [^"]+ in full resolution: [^"]+"></a>`).test(md), f);
  }
  assert.ok(md.indexOf("## Full-resolution screenshots") > md.indexOf("## More screenshots") && md.indexOf("## Full-resolution screenshots") < md.indexOf("## Screen recordings"));
  assert.ok(existsSync(join(root, "tests/screenshots_v354.py")));
  const sp = readFileSync(join(root, "docs/social-preview.png"));
  assert.equal(sp.readUInt32BE(16), 1280); assert.equal(sp.readUInt32BE(20), 640);
  assert.match(md, /published to GitHub Pages by the build workflow/);
});
