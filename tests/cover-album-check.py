"""v356 (owner: "change the original cover for an entire album too and a single song too"): with Settings > Library > Covers inside music files on,
an album asks first: Whole album, or Choose songs (a tick list with All / None; Next is off with nothing ticked; a song whose file can not hold a cover is listed but can not be ticked; v357: WAV songs CAN and are written).
Only the chosen songs are written, with progress ("2 of 3"), a summary naming a song that failed, and ONE Undo that puts every old cover back.
Press and hold an album: its picture sheet also has "Cover inside the files". A single song still goes straight to the picture. Run: python3 tests/cover-album-check.py"""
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
OUT = pw_helper.out_dir() / 'coveralbum'; OUT.mkdir(parents=True, exist_ok=True)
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
    p.add_init_script("try{if(!localStorage.getItem('lf.settings'))localStorage.setItem('lf.settings', JSON.stringify({coverWrite: true}))}catch(e){}")   # first load only, so the "turned off" part below sticks
    p.goto(URL); p.wait_for_selector('.tabbar'); p.wait_for_timeout(700)
    for _ in range(3):
        b = p.locator('button:visible', has_text='OK')
        if b.count(): b.first.click(); p.wait_for_timeout(300)
        else: break
    songs = [('Afterglow.flac', 'Afterglow'), ('Atlas%20Drift.mp3', 'Atlas Drift'), ('Glass%20Hours.m4a', 'Glass Hours'), ('Low%20Tide.opus', 'Low Tide'), ('Quiet%20Room.wav', 'Quiet Room'), ('Old%20Tape.wma', 'Old Tape')]
    raw = [{'uri': f'content://m/tree/p%3AM/document/p%3AM%2FAtlas%2F{n}', 'title': t, 'album': 'Afterglow Atlas', 'artist': 'Orin Hale', 'dur': 200, 'fmt': 'FLAC', 'track': i + 1} for i, (n, t) in enumerate(songs)]
    p.evaluate("r => __lf.libRaw(r)", raw); p.wait_for_timeout(300)
    p.evaluate("""() => { window.__tw = []; window.__toasts = [];
      new MutationObserver(() => { const t = document.querySelector('#toast'); if (t) __toasts.push(t.textContent); }).observe(document.querySelector('#toast'), { childList: true, characterData: true, subtree: true });
      __lf.Native.writeTags = o => { __tw.push(o); if (o.cover && /Glass%20Hours/.test(o.uri)) return new Promise((_, rej) => setTimeout(() => rej(new Error('busy-file')), 30));
        return new Promise(res => setTimeout(() => res({ kind: 'flac', moved: false, oldCover: o.cover ? '/data/files/cover-undo/' + o.id + '.jpg' : '' }), 40)); }; return 1; }""")
    def album():
        p.evaluate("document.querySelector('#tabs > .tab[data-tab=albums]').click()"); p.wait_for_timeout(400)
        p.evaluate("__lf.push('album', document.querySelector('#main [data-act=album][data-id]').dataset.id)"); p.wait_for_timeout(500)
    def close(): p.evaluate("(() => { const b = document.querySelector('#sheet [data-act=sheet-close]'); if (b) b.click(); })()"); p.wait_for_timeout(300)
    # ---- the album asks first
    album(); p.tap('#sub [data-act=alc-cover]'); p.wait_for_selector('#sheet [data-act=cov-all]'); t = p.inner_text('#sheet')
    check('Whole album' in t and 'All 5 songs' in t and '1 song is skipped' in t and 'can not hold a cover' in t, 'the album asks: Whole album (5 songs, WAV included; the .wma file is skipped and why)')
    check(p.locator('#sheet [data-act=cov-some]').count() == 1, '... or "Choose songs…"')
    p.screenshot(path=str(OUT / 'chooser.png'))
    p.tap('#sheet [data-act=cov-some]'); p.wait_for_selector('#sheet .covsellist')
    rows = p.evaluate("[...document.querySelectorAll('#sheet .row.covsel')].map(r => ({ t: r.querySelector('.lbl').textContent, on: r.classList.contains('on'), dis: r.disabled }))")
    check(len(rows) == 6 and sum(r['on'] for r in rows) == 5 and [r for r in rows if r['dis']][0]['t'] == 'Old Tape' and not [r for r in rows if r['t'] == 'Quiet Room'][0]['dis'], f'tick list: 5 songs ticked (the WAV one too), the .wma one listed but can not be ticked ({rows})')
    check('5 of 5 chosen' in p.inner_text('#sheet'), 'the count says 5 of 5 chosen')
    p.tap('#sheet [data-act=cov-selnone]'); p.wait_for_timeout(200)
    check(p.evaluate("document.querySelector('#sheet [data-act=cov-next]').disabled") and '0 of 5 chosen' in p.inner_text('#sheet'), 'None: nothing ticked, Next is off')
    p.tap('#sheet [data-act=cov-selall]'); p.wait_for_timeout(200)
    check(p.evaluate("[...document.querySelectorAll('#sheet .row.covsel.on')].length") == 5, 'All: every song that can hold a cover is ticked again')
    for name in ('Atlas Drift', 'Low Tide', 'Quiet Room'):   # untick three
        p.evaluate(f"[...document.querySelectorAll('#sheet .row.covsel')].find(r => r.textContent.includes({name!r})).click()"); p.wait_for_timeout(150)
    check('2 of 5 chosen' in p.inner_text('#sheet') and p.evaluate("[...document.querySelectorAll('#sheet .row.covsel.on .lbl')].map(e => e.textContent)") == ['Afterglow', 'Glass Hours'], 'unticked three: Afterglow and Glass Hours are left')
    p.screenshot(path=str(OUT / 'choose-songs.png'))
    p.tap('#sheet .row.covsel[disabled]', force=True); p.wait_for_timeout(150)
    check('2 of 5 chosen' in p.inner_text('#sheet'), 'tapping the .wma song changes nothing')
    p.tap('#sheet [data-act=cov-next]'); p.wait_for_selector('#sheet [data-act=cov-choose]'); p.wait_for_timeout(200)
    check('Choose a picture' in p.inner_text('#sheet') and 'GIF' in p.inner_text('#sheet'), 'v380: a clear "Choose a picture" step that says a GIF / video can not be a cover inside a music file')
    with p.expect_file_chooser() as fc: p.tap('#sheet [data-act=cov-choose]')
    fc.value.set_files(str(OUT / 'new.png')); p.wait_for_selector('#sheet .covprev img'); p.wait_for_timeout(200)
    check('2 of 5 songs of Afterglow Atlas' in p.inner_text('#sheet') and 'all 2 songs' in p.inner_text('#sheet'), 'the preview names the choice: 2 of 4 songs of the album')
    check(not p.evaluate("__tw.length"), 'the preview writes nothing yet')
    p.tap('#sheet [data-act=cov-save]'); p.wait_for_timeout(300); p.tap('#sheet [data-act=cov-ok]'); p.wait_for_timeout(1500)   # v380: asks first
    tw = p.evaluate("__tw")
    check([o['uri'].rsplit('%2F', 1)[1] for o in tw] == ['Afterglow.flac', 'Glass%20Hours.m4a'] and all(o['cover'].startswith('data:image/png') for o in tw), f'only the 2 chosen songs are written ({[o["uri"][-18:] for o in tw]})')
    toasts = p.evaluate("__toasts")
    check(any('1 of 2' in x for x in toasts) and any('2 of 2' in x for x in toasts), 'progress, song by song ("1 of 2", "2 of 2")')
    fin = p.inner_text('#toast')
    check('Cover replaced in 1 of 2 songs' in fin and 'Not changed: Glass Hours.m4a' in fin and 'busy-file' in fin and p.locator('#toast .toastundo').count() == 1, f'the summary names the song that failed, with Undo ({fin!r})')
    p.click('#toast .toastundo'); p.wait_for_timeout(900); tw = p.evaluate("__tw")
    check(len(tw) == 3 and tw[2].get('coverFile', '').endswith('.jpg') and tw[2]['uri'].endswith('Afterglow.flac'), 'one Undo puts the old cover back in the song that changed')
    # ---- the whole album
    album(); p.tap('#sub [data-act=alc-cover]'); p.wait_for_selector('#sheet [data-act=cov-all]')
    p.tap('#sheet [data-act=cov-all]'); p.wait_for_selector('#sheet [data-act=cov-choose]'); p.wait_for_timeout(200)
    check('Choose a picture' in p.inner_text('#sheet') and 'GIF' in p.inner_text('#sheet'), 'v380: a clear "Choose a picture" step that says a GIF / video can not be a cover inside a music file')
    with p.expect_file_chooser() as fc: p.tap('#sheet [data-act=cov-choose]')
    fc.value.set_files(str(OUT / 'new.png')); p.wait_for_selector('#sheet .covprev img'); p.tap('#sheet [data-act=cov-save]'); p.wait_for_timeout(300); p.tap('#sheet [data-act=cov-ok]'); p.wait_for_timeout(1500)
    tw = p.evaluate("__tw")[3:]
    check(len(tw) == 5 and any(o['uri'].endswith('.wav') for o in tw) and not any(o['uri'].endswith('.wma') for o in tw), f'Whole album: all 5 songs are written, the WAV one included; the .wma is skipped ({len(tw)})')
    # ---- press and hold an album: its picture sheet has the row too
    p.evaluate("document.querySelector('#tabs > .tab[data-tab=albums]').click()"); p.wait_for_timeout(500)
    el = p.locator('#main [data-act="album"][data-id]').first; bb = el.bounding_box()
    p.mouse.move(bb['x'] + bb['width'] / 2, bb['y'] + bb['height'] / 2); p.mouse.down(); p.wait_for_timeout(800); p.mouse.up(); p.wait_for_timeout(400)
    check(p.locator('#sheet [data-act=alc-cover]').count() == 1 and 'Cover inside the files' in p.inner_text('#sheet'), 'press and hold an album: "Cover inside the files…" is in its picture sheet')
    p.tap('#sheet [data-act=alc-cover]'); p.wait_for_timeout(300)
    check(p.locator('#sheet [data-act=cov-some]').count() == 1, '... and opens the same Whole album / Choose songs question')
    close()
    # ---- a single song still goes straight to the picture
    album(); p.evaluate("[...document.querySelectorAll('#sub .songwrap')][0].querySelector('[data-act=trackmenu]').click()"); p.wait_for_selector('#sheet [data-act=tm-cover]')
    p.tap('#sheet [data-act=tm-cover]'); p.wait_for_selector('#sheet [data-act=cov-choose]'); p.wait_for_timeout(200)
    check('Choose a picture' in p.inner_text('#sheet') and 'GIF' in p.inner_text('#sheet'), 'v380: a clear "Choose a picture" step that says a GIF / video can not be a cover inside a music file')
    with p.expect_file_chooser() as fc: p.tap('#sheet [data-act=cov-choose]')
    fc.value.set_files(str(OUT / 'new.png')); p.wait_for_selector('#sheet .covprev img')
    check('Afterglow.flac' in p.inner_text('#sheet'), 'one song: straight to the preview, naming its file')
    close()
    # ---- v379: the old switch is gone: an old saved "off" does not hide it
    p.evaluate("(() => { const s = JSON.parse(localStorage.getItem('lf.settings') || '{}'); s.coverWrite = false; localStorage.setItem('lf.settings', JSON.stringify(s)); })()")
    p.reload(); p.wait_for_selector('.tabbar'); p.wait_for_timeout(600)
    for _ in range(3):
        b = p.locator('button:visible', has_text='OK')
        if b.count(): b.first.click(); p.wait_for_timeout(300)
        else: break
    p.evaluate("r => __lf.libRaw(r)", raw); p.wait_for_timeout(300); album()
    check(p.locator('#sub [data-act=alc-cover]').count() == 1, 'v379: an old "off" setting no longer hides it: the album page still has the cover option (it asks first)')
    check(not errs, f'no page errors {errs[:2]}')
    br.close()
print('ALL PASS' if not fails else f'{len(fails)} FAILED'); sys.exit(1 if fails else 0)
