"""v332 (owner): press and hold ANY album, song, playlist, artist or genre (Home and lists) = change its picture or GIF (with a real file picked); a short tap still opens it; Settings switch turns it off. Albums list song count (switch) and album page song numbers (track number / 1, 2, 3 / off). Run: python3 tests/hold-pics-check.py"""
import http.server, threading, pathlib, sys, json
from playwright.sync_api import sync_playwright
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent)); import pw_helper
ROOT = pathlib.Path(__file__).resolve().parent.parent; OUT = pw_helper.out_dir() / 'holdpics'; OUT.mkdir(parents=True, exist_ok=True)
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
PORT, LAND = {'width': 390, 'height': 844}, {'width': 844, 'height': 390}
STRONG = {'pillWobbleV': 600, 'pillWobbleH': 600, 'pillStretch': 600, 'pillSize': 450, 'magnify': 600, 'bounce': 600, 'speed': 100}
import base64
PNG = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEklEQVR4nGP4z8CAFWEXHbQSACj/P8Fu7N9hAAAAAElFTkSuQmCC')
PIC = OUT / 'red.png'; PIC.write_bytes(PNG)
exe = pw_helper.chromium_exe()
with sync_playwright() as pw:
    br = pw.chromium.launch(executable_path=str(exe) if exe else None, args=['--no-sandbox'])
    ctx = br.new_context(viewport=PORT, has_touch=True, is_mobile=True); p = ctx.new_page(); errs = []; p.on('pageerror', lambda e: errs.append(str(e)))
    p.goto(URL); p.wait_for_selector('.tabbar'); p.wait_for_timeout(800)
    for _ in range(3):
        b = p.locator('button:visible', has_text='OK')
        if b.count(): b.first.click(); p.wait_for_timeout(300)
        else: break
    p.evaluate("__lf.demoPlay()"); p.wait_for_timeout(400); p.evaluate("__lf.demoStop && __lf.demoStop()")
    def hold(sel, ms=800):
        el = p.locator(sel).first; el.scroll_into_view_if_needed(); bb = el.bounding_box(); x, y = bb['x'] + bb['width'] / 2, bb['y'] + bb['height'] / 2
        p.mouse.move(x, y); p.mouse.down(); p.wait_for_timeout(ms); p.mouse.up(); p.wait_for_timeout(350)
    def sheet(): return p.evaluate("(document.querySelector('#sheet .sheetbox b') || {}).textContent || ''")
    def close(): p.evaluate("document.querySelector('#sheet [data-act=sheet-close]') && document.querySelector('#sheet [data-act=sheet-close]').click()"); p.wait_for_timeout(300)
    home_kinds = p.evaluate("[...new Set([...document.querySelectorAll('#main [data-act]')].map(e => e.dataset.act))]")
    print('home acts', home_kinds)
    for sel, want, name in [('#main .card[data-act="play"]', 'Picture for', 'a song card'), ('#main [data-act="album"][data-id]', 'Picture for', 'an album card'), ('#main [data-act="playlist"][data-id]', 'Picture for', 'a playlist card'), ('#main [data-act="genre"][data-id]', 'Picture for', 'a genre card')]:
        if not p.locator(sel).count(): check(False, f'Home has {name} ({sel})'); continue
        hold(sel); s = sheet(); check(bool(s) and (want in s or not want), f'Home: press and hold {name} opens its picture sheet ({s!r})')
        if name == 'a song card' and s:
            tid = p.evaluate("(() => { const c = document.querySelector('#main .card[data-act=play]'); return c.dataset.list + '|' + c.dataset.i; })()")
            with p.expect_file_chooser() as fc: p.click('#sheet [data-act$="-pick"]')
            fc.value.set_files(str(PIC)); p.wait_for_timeout(900)
            check(p.evaluate("Object.keys(JSON.parse(localStorage.getItem('lf.songpics') || '{}')).length") >= 1, f'the song got the picked picture ({tid})')
        elif name == 'a playlist card' and s:
            pid = p.evaluate("document.querySelector('#main [data-act=playlist][data-id]').dataset.id")
            with p.expect_file_chooser() as fc: p.click('#sheet [data-act="pp-add"]')
            fc.value.set_files(str(PIC)); p.wait_for_timeout(900)
            check(p.evaluate(f"(JSON.parse(localStorage.getItem('lf.playlists') || '[]').find(x => x.id === '{pid}') || {{}}).pics?.length || __lf.playlistsPics?.('{pid}') || 0") or 'img' in p.evaluate(f"document.querySelector('#main [data-act=playlist][data-id=\"{pid}\"]').innerHTML"), 'the playlist (never opened) got the picked picture')
        elif name == 'an album card' and s:
            aid = p.evaluate("document.querySelector('#main [data-act=album][data-id]').dataset.id")
            with p.expect_file_chooser() as fc: p.click('#sheet [data-act$="-pick"]')
            fc.value.set_files(str(PIC)); p.wait_for_timeout(900)
            check(p.evaluate(f"!!JSON.parse(localStorage.getItem('lf.albpics') || '{{}}')['{aid}']"), 'the album got the picked picture')
        else: close()
        close()
    p.screenshot(path=str(OUT / 'home-after.png'))
    p.evaluate("__lf.push('artists')"); p.wait_for_timeout(600)
    if p.locator('#sub [data-act="artist"][data-id]').count():
        hold('#sub [data-act="artist"][data-id]'); s = sheet(); check(bool(s), f'Artists list: press and hold an artist opens its photo sheet ({s!r})'); close()
    else: check(False, 'Artists list has artists')
    p.evaluate("document.querySelector('#sub [data-act=back]') && document.querySelector('#sub [data-act=back]').click()"); p.wait_for_timeout(400)
    # a short tap still opens the album, not the sheet
    p.evaluate("document.querySelector('#main [data-act=album][data-id]').scrollIntoView({block:'center'})"); p.wait_for_timeout(200)
    p.tap('#main [data-act="album"][data-id]'); p.wait_for_timeout(600)
    check(sheet() == '' and p.evaluate("!!document.querySelector('#sub .detail-art')"), 'a short tap still opens the album')
    p.evaluate("document.querySelector('#sub [data-act=back]').click()"); p.wait_for_timeout(500)
    # the switch: off = nothing on a long press
    p.evaluate("__lf.push('settings')"); p.wait_for_selector('[data-k="holdPics"]'); p.click('[data-k="holdPics"]'); p.wait_for_timeout(200)
    check(p.evaluate("JSON.parse(localStorage.getItem('lf.settings')).holdPics") is False, 'Settings: press and hold switched off')
    p.evaluate("document.querySelector('#tabs > .tab').click()"); p.wait_for_timeout(600)
    hold('#main [data-act="album"][data-id]'); check(sheet() == '', 'switched off: a long press opens nothing')
    # Albums list: song count, and the switch
    p.evaluate("document.querySelector('#tabs > .tab[data-tab=albums]').click()"); p.wait_for_timeout(600)
    txt = p.inner_text('#main .alist'); check(' songs' in txt or ' song' in txt, 'Albums list shows the number of songs under each album')
    p.screenshot(path=str(OUT / 'albums-count.png'))
    # press and hold back on for the album row test
    p.evaluate("__lf.push('settings')"); p.wait_for_selector('[data-k="holdPics"]'); p.click('[data-k="holdPics"]'); p.wait_for_timeout(200)
    p.click('[data-k="albCount"]'); p.wait_for_timeout(200)
    p.evaluate("document.querySelector('#tabs > .tab[data-tab=albums]').click()"); p.wait_for_timeout(600)
    check(' song' not in p.inner_text('#main .alist'), 'Song count switched off: the Albums list shows only the artist')
    hold('#main .alist [data-act="album"]'); check('Picture for' in sheet(), 'Albums list: press and hold an album row opens its picture sheet'); close()
    # album page song numbers
    p.evaluate("__lf.push('album', document.querySelector('#main .alist [data-act=album]').dataset.id)"); p.wait_for_timeout(600)
    nums = lambda: p.evaluate("[...document.querySelectorAll('#sub .song .idx')].map(e => e.textContent)")
    check(len(nums()) > 0, f'album page shows song numbers by default ({nums()})')
    hold('#sub .song[data-act=play]'); check('Picture for' in sheet() or 'picture' in sheet().lower(), f'album page: press and hold a song opens its picture sheet ({sheet()!r})'); close()
    p.evaluate("__lf.push('settings')"); p.wait_for_selector('[data-act="albnum"]'); p.click('[data-act="albnum"][data-v="off"]'); p.wait_for_timeout(200)
    p.screenshot(path=str(OUT / 'settings-rows.png'))
    p.evaluate("document.querySelector('#tabs > .tab[data-tab=albums]').click()"); p.wait_for_timeout(500)
    p.evaluate("__lf.push('album', document.querySelector('#main .alist [data-act=album]').dataset.id)"); p.wait_for_timeout(600)
    check(len(nums()) == 0 and p.locator('#sub .song .thumb').count() > 0, 'Song numbers Off: covers instead of numbers')
    check(not errs, f'no page errors {errs}')
    br.close()
print('ALL PASS' if not fails else f'{len(fails)} FAILED'); sys.exit(1 if fails else 0)
