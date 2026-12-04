"""v346 (owner): the mini player has ⏮ (previous song) again, next to play / pause and ⏭, and it never opens Now Playing; Song info shows EVERY
detail on one screen (Tags with composer, lyricist, comment, label, lyrics, cover; Lyrics file; Audio; File) instead of hiding them behind
"Extra details"; what the file does not have is listed once at the end. Portrait + landscape. Run: python3 tests/mini-info-check.py"""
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

OUT = pw_helper.out_dir() / 'miniinfo'; OUT.mkdir(parents=True, exist_ok=True)
exe = pw_helper.chromium_exe()
with sync_playwright() as pw:
    br = pw.chromium.launch(executable_path=str(exe) if exe else None, args=['--no-sandbox'])
    for vp, vn in (({'width': 390, 'height': 844}, 'portrait'), ({'width': 844, 'height': 390}, 'landscape')):
        p = br.new_context(viewport=vp, has_touch=True).new_page(); errs = []; p.on('pageerror', lambda e: errs.append(str(e)))
        p.goto(URL); p.wait_for_selector('.tabbar'); p.wait_for_timeout(700)
        for _ in range(3):
            b = p.locator('button:visible', has_text='OK')
            if b.count(): b.first.click(); p.wait_for_timeout(300)
            else: break
        raw = [{'uri': f'content://m/tree/p%3AM/document/p%3AM%2FStarboy%2F{n}.flac', 'title': t, 'album': 'Starboy', 'artist': 'The Weeknd', 'dur': 200, 'fmt': 'FLAC', 'track': i + 1} for i, (n, t) in enumerate([('a', 'Starboy'), ('b', 'Party Monster'), ('c', 'False Alarm')])]
        p.evaluate("r => __lf.libRaw(r)", raw); p.wait_for_timeout(300)
        p.evaluate("document.querySelector('#tabs > .tab[data-tab=albums]').click()"); p.wait_for_timeout(400)
        p.evaluate("__lf.push('album', document.querySelector('#main [data-act=album][data-id]').dataset.id)"); p.wait_for_timeout(500)
        p.evaluate("[...document.querySelectorAll('#sub .songwrap')][1].querySelector('[data-act=play]').click()"); p.wait_for_timeout(700)
        p.evaluate("(() => { const b = document.querySelector('#sub [data-act=back]'); if (b) b.click(); })()"); p.wait_for_timeout(500)
        acts = p.evaluate("[...document.querySelectorAll('#mini .mini .mb')].map(b => b.dataset.act)")
        check(acts == ['prev', 'pp', 'next'], f'{vn}: the mini player has ⏮ previous, play / pause and ⏭ next ({acts})')
        vis = p.evaluate("[...document.querySelectorAll('#mini .mini .mb')].every(b => { const r = b.getBoundingClientRect(); return r.width >= 36 && r.right <= innerWidth && r.left >= 0; })")
        check(vis, f'{vn}: all three buttons are on the screen and big enough to tap')
        p.screenshot(path=str(OUT / f'{vn}-mini.png'))
        i0 = p.evaluate("__lf.Native.state.index"); t0 = p.evaluate("__lf.Native.current().title")
        p.tap('#mini .mini [data-act=prev]'); p.wait_for_timeout(700)
        i1 = p.evaluate("__lf.Native.state.index"); t1 = p.evaluate("__lf.Native.current().title")
        check(i1 == i0 - 1 and t1 != t0 and not p.evaluate("!!document.querySelector('#np.open')"), f'{vn}: ⏮ plays the song before ({t0} -> {t1}) and does not open Now Playing')
        # Song info: everything on one screen
        p.evaluate("""() => { __lf.Native.getSongInfo = t => Promise.resolve({ tags: { TITLE: 'Stargirl', ALBUM: 'Starboy', ARTIST: 'Yuzuaihara, Meiaihara', ALBUMARTIST: 'The Weeknd', COMPOSER: 'Martin McKinney, Thomas Bangalter', GENRE: 'Contemporary R&B', DATE: '2016', YEAR: '2016', COMMENT: 'https://www.tidal.com/album/77706587', TRACKNUMBER: '36', DISCNUMBER: '1' },
            tech: { format: 'FLAC', bits: 24, rate: 44100, channels: 2, samples: 44100 * 230, dur: 230, size: 41000000, minBlock: 4096, maxBlock: 4096 }, pics: [], lrc: null }); return 1; }""")
        p.evaluate("document.querySelector('#tabs > .tab[data-tab=albums]').click()"); p.wait_for_timeout(400)
        p.evaluate("__lf.push('album', document.querySelector('#main [data-act=album][data-id]').dataset.id)"); p.wait_for_timeout(500)
        p.evaluate("[...document.querySelectorAll('#sub .songwrap')][0].querySelector('[data-act=trackmenu]').click()"); p.wait_for_selector('[data-act=tm-info]')
        p.evaluate("document.querySelector('[data-act=tm-info]').click()"); p.wait_for_selector('#infobox .isec'); p.wait_for_timeout(400)
        txt = p.inner_text('#infobox'); secs = p.evaluate("[...document.querySelectorAll('#infobox .isec')].map(s => s.textContent)")
        check(not p.locator('#infobox [data-act=info-extra]').count() and 'Extra details' not in txt, f'{vn}: no "Extra details" button any more')
        check(all(s.lower() in [z.lower() for z in secs] for s in ('Tags', 'Audio', 'File')), f'{vn}: Song info has the sections Tags, Audio, File ({secs})')
        check(all(w in txt for w in ('Composer', 'Martin McKinney', 'Comment', 'tidal.com', 'Bitrate', 'File size', 'Quality', '24-bit', 'Year', '2016')), f'{vn}: composer, comment, bitrate, file size, quality, year: all shown at once')
        check('Lyricist' in txt and 'Not set' in txt, f'{vn}: what the file does not have (lyricist ...) is shown in its place as "Not set" (v347: nothing hidden)')
        p.screenshot(path=str(OUT / f'{vn}-songinfo.png'), full_page=False)
        p.evaluate("(() => { for (const s of document.querySelectorAll('#sheet *')) if (s.scrollHeight > s.clientHeight + 20 && /auto|scroll/.test(getComputedStyle(s).overflowY)) s.scrollTop = 99999; })()"); p.wait_for_timeout(200); p.screenshot(path=str(OUT / f'{vn}-songinfo-end.png'))
        check(not errs, f'{vn}: no page errors {errs[:2]}')
        p.close()
    br.close()
print('ALL PASS' if not fails else f'{len(fails)} FAILED'); sys.exit(1 if fails else 0)
