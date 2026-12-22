"""v347 (owner): the cover INSIDE music files can be changed, but only after turning it on deep in Settings, and it always asks "Replace the cover?" before
anything is written (Undo for 24 h); Song info shows every detail below (none hidden) and every detail that can be changed is tappable (tags -> Edit tags at that
field, lyrics -> the lyrics editor, cover -> the cover inside the file), the ones that come from the music (quality, length, size ...) are not.
Run: python3 tests/cover-info-check.py"""
import http.server, threading, pathlib, sys, json
from playwright.sync_api import sync_playwright
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent)); import pw_helper
ROOT = pathlib.Path(__file__).resolve().parent.parent; OUT = pw_helper.out_dir() / 'crawl'; OUT.mkdir(parents=True, exist_ok=True)
MAP = {'/@capacitor/core': 'tests/stubs/capacitor-core.js', '/@capacitor/app': 'tests/stubs/capacitor-app.js'}
class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        path = self.path.split('?')[0]; dest = self.headers.get('Sec-Fetch-Dest', '')
        if path == '/':
            html = (ROOT / 'index.html').read_text().replace('<script type="module"', '<script type="importmap">{"imports":{"@capacitor/core":"/@capacitor/core","@capacitor/app":"/@capacitor/app"}}</script><link rel="stylesheet" href="/src/styles/tokens.css"><link rel="stylesheet" href="/src/styles/app.css">\n<script type="module"')
            return self._send(200, 'text/html', html.encode())
        if path in MAP: return self._send(200, 'text/javascript', (ROOT / MAP[path]).read_bytes())
        f = ROOT / path.lstrip('/')
        if not f.is_file(): return self._send(404, 'text/plain', b'nf')
        if f.suffix == '.css': return self._send(200, 'text/css', f.read_bytes()) if dest == 'style' else self._send(200, 'text/javascript', b'export default 1;')
        if f.suffix == '.json': return self._send(200, 'text/javascript', b'export default ' + f.read_bytes())
        return self._send(200, 'text/javascript' if f.suffix == '.js' else 'application/octet-stream', f.read_bytes())
    def _send(self, code, ctype, body):
        self.send_response(code); self.send_header('Content-Type', ctype); self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body)
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), H); URL = f'http://127.0.0.1:{srv.server_address[1]}/'
threading.Thread(target=srv.serve_forever, daemon=True).start()
fails = []
def check(c, m):
    print(('PASS ' if c else 'FAIL ') + m)
    if not c: fails.append(m)

import base64, io
OUT = pw_helper.out_dir() / 'coverinfo'; OUT.mkdir(parents=True, exist_ok=True)
exe = pw_helper.chromium_exe()
try:
    from PIL import Image
    buf = io.BytesIO(); Image.new('RGB', (600, 600), (40, 90, 220)).save(buf, 'PNG'); PNG = buf.getvalue()
except Exception:
    PNG = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==')
(OUT / 'new.png').write_bytes(PNG)
with sync_playwright() as pw:
    br = pw.chromium.launch(executable_path=str(exe) if exe else None, args=['--no-sandbox'])
    p = br.new_context(viewport={'width': 390, 'height': 844}, has_touch=True).new_page(); errs = []; p.on('pageerror', lambda e: errs.append(str(e)))
    p.goto(URL); p.wait_for_selector('.tabbar'); p.wait_for_timeout(700)
    for _ in range(3):
        b = p.locator('button:visible', has_text='OK')
        if b.count(): b.first.click(); p.wait_for_timeout(300)
        else: break
    raw = [{'uri': f'content://m/tree/p%3AM/document/p%3AM%2FStarboy%2F{n}', 'title': t, 'album': 'Starboy', 'artist': 'The Weeknd', 'dur': 230, 'fmt': 'FLAC', 'track': i + 1} for i, (n, t) in enumerate([('Stargirl.flac', 'Stargirl'), ('Party%20Monster.mp3', 'Party Monster'), ('False%20Alarm.m4a', 'False Alarm')])]
    p.evaluate("r => __lf.libRaw(r)", raw); p.wait_for_timeout(300)
    p.evaluate("""() => { window.__tw = [];
      __lf.Native.writeTags = o => { __tw.push(o); return Promise.resolve({ kind: 'flac', moved: true, inPlace: false, oldCover: o.cover ? '/data/files/cover-undo/c1.jpg' : '' }); };
      __lf.Native.readTags = o => Promise.resolve({ kind: 'flac', title: 'Stargirl', artist: 'Yuzuaihara', label: 'XO / Republic' });
      __lf.Native.getSongInfo = t => Promise.resolve({ tags: { TITLE: 'Stargirl', ALBUM: 'Starboy', ARTIST: 'Yuzuaihara, Meiaihara', DATE: '2016', YEAR: '2016', LABEL: 'XO / Republic', COMMENT: 'https://www.tidal.com/album/77706587' },
        tech: { format: 'FLAC', bits: 24, rate: 44100, channels: 2, samples: 44100 * 230, dur: 230, size: 41000000, minBlock: 4096, maxBlock: 4096 }, pics: [{ type: 3, mime: 'image/jpeg', width: 1000, height: 1000, size: 200000 }], lrc: null }); return 1; }""")
    def album():
        p.evaluate("document.querySelector('#tabs > .tab[data-tab=albums]').click()"); p.wait_for_timeout(400)
        p.evaluate("__lf.push('album', document.querySelector('#main [data-act=album][data-id]').dataset.id)"); p.wait_for_timeout(500)
    def menu(i=0):
        p.evaluate(f"[...document.querySelectorAll('#sub .songwrap')][{i}].querySelector('[data-act=trackmenu]').click()"); p.wait_for_selector('#sheet [data-act=tm-info]'); p.wait_for_timeout(250)
    def close(): p.evaluate("(() => { const b = document.querySelector('#sheet [data-act=sheet-close], #sheet [data-act=cov-back]'); if (b) b.click(); })()"); p.wait_for_timeout(300)
    # ---- off by default: no cover option anywhere
    album(); menu()
    check(not p.locator('#sheet [data-act=tm-cover]').count() and not p.locator('#sub [data-act=alc-cover]').count(), 'off by default: no "Cover inside the file" in the song menu or on the album page')
    close()
    p.evaluate("__lf.push('settings')"); p.wait_for_timeout(500)
    row = p.evaluate("(() => { const b = document.querySelector('[data-act=tg][data-k=coverWrite]'); if (!b) return null; const r = b.closest('.setrow'); let h = r; while (h && !(h.previousElementSibling && h.previousElementSibling.classList && h.previousElementSibling.classList.contains('sethead'))) h = h.parentElement; return { text: r.innerText, on: b.classList.contains('on'), section: h && h.previousElementSibling ? h.previousElementSibling.textContent : '' }; })()")
    check(row and 'Covers inside music files' in row['text'] and not row['on'] and 'Library' in row['section'] and 'asks before it saves' in row['text'], f'Settings > Library > "Covers inside music files": off, explained ({row and row["section"]})')
    p.evaluate("document.querySelector('[data-act=tg][data-k=coverWrite]').scrollIntoView({block: 'center'})"); p.wait_for_timeout(150); p.screenshot(path=str(OUT / 'setting.png'))
    p.evaluate("document.querySelector('[data-act=tg][data-k=coverWrite]').click()"); p.wait_for_timeout(300)
    check(p.evaluate("JSON.parse(localStorage.getItem('lf.settings')).coverWrite") is True, 'turned on: kept in the settings')
    p.evaluate("(() => { const b = document.querySelector('#sub [data-act=back]'); if (b) b.click(); })()"); p.wait_for_timeout(300)
    # ---- one song: pick -> preview -> Save -> "Replace the cover?" -> nothing written until Replace
    album(); menu()
    check(p.locator('#sheet [data-act=tm-cover]').count() == 1, 'on: the song menu has "Cover inside the file…"')
    with p.expect_file_chooser() as fc: p.tap('#sheet [data-act=tm-cover]')
    fc.value.set_files(str(OUT / 'new.png')); p.wait_for_selector('#sheet .covprev img'); p.wait_for_timeout(300)
    check('Stargirl.flac' in p.inner_text('#sheet') and p.locator('#sheet [data-act=cov-save]').count(), 'a preview of the new cover, naming the file it goes into')
    p.screenshot(path=str(OUT / 'preview.png'))
    p.tap('#sheet [data-act=cov-save]'); p.wait_for_timeout(300)
    check('Replace the cover?' in p.inner_text('#sheet') and len(p.evaluate("__tw")) == 0, 'Save asks "Replace the cover?" first; nothing is written yet')
    p.screenshot(path=str(OUT / 'confirm.png'))
    p.tap('#sheet [data-act=cov-back]'); p.wait_for_timeout(300)
    check(p.locator('#sheet .covprev').count() == 1 and len(p.evaluate("__tw")) == 0, 'Cancel goes back to the preview, still nothing written')
    p.tap('#sheet [data-act=cov-save]'); p.wait_for_timeout(200); p.tap('#sheet [data-act=cov-ok]'); p.wait_for_timeout(900)
    tw = p.evaluate("__tw")
    check(len(tw) == 1 and tw[0]['cover'].startswith('data:image/png;base64,') and tw[0]['uri'].endswith('Stargirl.flac') and tw[0].get('id'), 'Replace writes the picture into THAT file')
    check('Cover replaced in 1 song' in p.inner_text('#toast') and p.evaluate("!!document.querySelector('#toast.show.act .toastundo')"), 'the message has Undo')
    p.click('#toast .toastundo'); p.wait_for_timeout(700); tw = p.evaluate("__tw")
    check(len(tw) == 2 and tw[1].get('coverFile') == '/data/files/cover-undo/c1.jpg', 'Undo writes the OLD cover back into the file')
    # ---- a whole album
    album(); check(p.locator('#sub [data-act=alc-cover]').count() == 1, 'on: the album page has "Cover inside the files"')
    p.tap('#sub [data-act=alc-cover]'); p.wait_for_selector('#sheet [data-act=cov-all]')   # v356: an album first asks: the whole album or chosen songs
    check(p.locator('#sheet [data-act=cov-some]').count() == 1 and 'All 3 songs' in p.inner_text('#sheet'), 'an album asks first: Whole album (all 3 songs) or Choose songs')
    with p.expect_file_chooser() as fc: p.tap('#sheet [data-act=cov-all]')
    fc.value.set_files(str(OUT / 'new.png')); p.wait_for_selector('#sheet .covprev img'); p.tap('#sheet [data-act=cov-save]'); p.wait_for_timeout(300)
    check('all 3 songs' in p.inner_text('#sheet'), 'for an album it says how many songs will change')
    p.tap('#sheet [data-act=cov-ok]'); p.wait_for_timeout(1200)
    check(len(p.evaluate("__tw")) == 5, f'all 3 songs of the album get the cover ({len(p.evaluate("__tw")) - 2})')
    # ---- Song info: everything shown, editable details tappable
    album(); menu(); p.evaluate("document.querySelector('#sheet [data-act=tm-info]').click()"); p.wait_for_selector('#infobox .isec'); p.wait_for_timeout(300)
    txt = p.inner_text('#infobox')
    check('Extra details' not in txt and 'Not in this file' not in txt.title(), 'Song info: no Extra details button, nothing hidden')
    labels = p.evaluate("[...document.querySelectorAll('#infobox .itile .il')].map(e => e.firstChild.textContent.trim())")
    check(all(l in labels for l in ('Title', 'Artist', 'Album-Artist', 'Composer', 'Lyricist', 'Genre', 'Year', 'Label', 'Comment', 'Track number', 'Disc number', 'Cover art', 'Bitrate', 'File size', 'File path')), f'every detail is listed, set or not ({len(labels)} details)')
    ed = p.evaluate("[...document.querySelectorAll('#infobox button.itile[data-act=info-edit]')].map(b => b.dataset.k)")
    check(set(['title', 'artist', 'albumArtist', 'composer', 'lyricist', 'genre', 'year', 'label', 'comment', 'track', 'disc', 'cover']) <= set(ed), f'every detail that can change is tappable ({sorted(set(ed))})')
    ro = p.evaluate("[...document.querySelectorAll('#infobox div.itile .il')].map(e => e.textContent)")
    check(any('Bitrate' in r for r in ro) and any('File size' in r for r in ro) and any('Quality' in r for r in ro) and not p.locator('#infobox button.itile .il', has_text='Bitrate').count(), 'details from the music itself (quality, bitrate, size, path) are not editable')
    emp = p.evaluate("(() => { const b = [...document.querySelectorAll('#infobox .itile')].find(t => t.textContent.includes('Lyricist')); return b ? b.innerText : ''; })()")
    check('Not set' in emp and 'tap to add' in emp, f'an empty detail says "Not set" and "tap to add" ({emp!r})')
    p.screenshot(path=str(OUT / 'songinfo.png'))
    p.evaluate("document.querySelector('#infobox button.itile[data-k=year]').click()"); p.wait_for_timeout(400)
    check(p.evaluate("document.activeElement && document.activeElement.dataset.tag") == 'year', 'tapping Year opens Edit tags with the Year box ready to type')
    lab = p.input_value('#sheet [data-tag=label]') if p.locator('#sheet [data-tag=label]').count() else None
    check(lab == 'XO / Republic', f'Edit tags has Label, filled from the file ({lab!r})')
    check(not errs, f'no page errors {errs[:2]}')
    br.close()
print('ALL PASS' if not fails else f'{len(fails)} FAILED'); sys.exit(1 if fails else 0)
