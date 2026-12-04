"""v333: README screenshots of the v324-v332 features, taken from the real app view (demo library), saved to docs/screenshots/. The focus is blurred before every screenshot. Run: python3 tests/screenshots_v333.py"""
import http.server, threading, pathlib, sys, json
from playwright.sync_api import sync_playwright
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent)); import pw_helper
ROOT = pathlib.Path(__file__).resolve().parent.parent; OUT = ROOT / 'docs' / 'screenshots'; OUT.mkdir(parents=True, exist_ok=True)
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
LRC = "[ar:Kira Vale]\n[00:16.34]v1: <00:16.344>I'm <00:16.499>tryna <00:16.900>go\n[00:18.74]v1: <00:18.744>P1 <00:19.387>cleaner <00:19.756>than\n[00:21.35]v1: <00:21.352>Milli <00:21.695>point\n[00:24.10]Red tail lamps along the avenue\n[00:27.80]Engines humming in the blue"
def small(f):   # 256-colour PNG: looks the same on a phone screen, about half the bytes (keeps the project zip small)
    from PIL import Image
    im = Image.open(f).convert('RGB'); im.quantize(colors=256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.FLOYDSTEINBERG).save(f, optimize=True)
exe = pw_helper.chromium_exe()
with sync_playwright() as pw:
    br = pw.chromium.launch(executable_path=str(exe) if exe else None, args=['--no-sandbox'])
    ctx = br.new_context(viewport=PORT, has_touch=True, is_mobile=True, device_scale_factor=1)
    ctx.add_init_script("try{localStorage.setItem('lf.mylyrics', JSON.stringify({t10: %s})); localStorage.setItem('lf.settings', JSON.stringify({xfOn: true, xfSec: 6, rgMode: 'track', spdOn: true, speed: 1.25, pitch: 1}))}catch(e){}" % json.dumps(LRC))
    p = ctx.new_page(); p.goto(URL); p.wait_for_selector('.tabbar'); p.wait_for_timeout(900)
    for _ in range(3):
        b = p.locator('button:visible', has_text='OK')
        if b.count(): b.first.click(); p.wait_for_timeout(300)
        else: break
    def shot(name, wait=500):
        p.wait_for_timeout(wait); p.evaluate("document.activeElement && document.activeElement.blur()"); p.screenshot(path=str(OUT / (name + '.png'))); small(OUT / (name + '.png')); print('saved', name)
    def close(): p.evaluate("(() => { const b = document.querySelector('#sheet [data-act=sheet-close]'); if (b) b.click(); })()"); p.wait_for_timeout(300)
    p.evaluate("__lf.demoPlay()"); p.wait_for_timeout(600)
    # lyrics editor, Synced + a line sheet + Simple
    p.evaluate("document.querySelector('#np [data-act=lyrics]').click()"); p.wait_for_selector('#lyr [data-act=lyh-more]'); shot('lyrics-edit-button', 1200); p.tap('#lyr [data-act=lyh-more]'); p.wait_for_selector('#sheet [data-act=tm-lytime]'); p.tap('#sheet [data-act=tm-lytime]'); p.wait_for_selector('.lyedrow')
    shot('lyrics-editor-synced', 800)
    p.tap('.lyedrow[data-i="2"] .lyedtxt'); p.wait_for_selector('#lytshtime'); shot('lyrics-editor-line', 600); close()
    p.tap('[data-act=lyt-mode][data-m=simple]'); p.wait_for_selector('#lyedtext'); shot('lyrics-editor-simple', 600)
    p.tap('[data-act=lyt-save]'); p.wait_for_selector('[data-act=lyt-save-app]'); shot('lyrics-editor-save', 800); close()
    p.tap('[data-act=lyt-close]'); p.wait_for_timeout(800)
    p.evaluate("document.querySelector('#lyr.open [data-act=lyr-close]') && document.querySelector('#lyr.open [data-act=lyr-close]').click()"); p.wait_for_timeout(400)
    # Now Playing with the speaker button + the speaker sheet
    p.evaluate("(() => { const b = document.createElement('button'); b.dataset.act = 'open-np'; document.body.appendChild(b); b.click(); b.remove(); })()"); p.wait_for_timeout(900)
    p.evaluate("document.querySelector('#np [data-act=close-np]').click()"); p.wait_for_timeout(500); p.evaluate("__lf.push('npui')"); p.wait_for_selector('[data-act=npui-tg][data-k=speed]'); p.click('[data-act=npui-tg][data-k=speed]'); p.click('[data-act=npui-tg][data-k=canvas]'); p.wait_for_timeout(300)
    p.evaluate("(() => { const b = document.createElement('button'); b.dataset.act = 'open-np'; document.body.appendChild(b); b.click(); b.remove(); })()"); shot('now-playing-buttons', 1200)
    p.evaluate("document.querySelector('#np [data-act=np-speed]') && document.querySelector('#np [data-act=np-speed]').click()"); shot('speed-button', 800); close()
    p.evaluate("document.querySelector('#np [data-act=np-speaker]').click()"); shot('speakers', 700); close()
    p.evaluate("document.querySelector('#np [data-act=close-np]').click()"); p.wait_for_timeout(700)
    # Settings pages: Player screen, Playback card, backup rows
    p.evaluate("__lf.push('npui')"); shot('player-screen', 800)
    p.evaluate("__lf.push('settings')"); p.wait_for_timeout(500); p.evaluate("[...document.querySelectorAll('.sethead')].find(h => h.textContent.trim() === 'Playback').scrollIntoView({block:'start'})"); shot('settings-playback', 600)
    p.evaluate("[...document.querySelectorAll('.sethead')].find(h => /Backup/.test(h.textContent)).scrollIntoView({block:'start'})"); shot('settings-backup', 600)
    p.evaluate("[...document.querySelectorAll('.sethead')].find(h => h.textContent.trim() === 'Library').scrollIntoView({block:'start'}); document.querySelector('#sub, #main') && 0"); p.evaluate("document.querySelector('[data-act=albnum]').scrollIntoView({block:'center'})"); shot('settings-library', 600)
    # Playlists page with smart playlists and a saved queue
    p.evaluate("__lf.push('playlists')"); p.wait_for_timeout(600); p.evaluate("(() => { const h = [...document.querySelectorAll('#sub .sec, #sub h2')].find(x => /Smart/.test(x.textContent)); if (h) h.scrollIntoView({block:'start'}); })()"); shot('smart-playlists', 600)
    # press and hold on Home: the picture sheet
    p.evaluate("document.querySelector('#tabs > .tab[data-tab=home]').click()"); p.wait_for_timeout(700)
    el = p.locator('#main [data-act="album"][data-id]').first; el.scroll_into_view_if_needed(); bb = el.bounding_box()
    p.mouse.move(bb['x'] + bb['width'] / 2, bb['y'] + bb['height'] / 2); p.mouse.down(); p.wait_for_timeout(800); p.mouse.up(); shot('hold-picture', 700); close()
    # Albums list with song counts, an album page with track numbers
    p.evaluate("document.querySelector('#tabs > .tab[data-tab=albums]').click()"); shot('albums-counts', 800)
    p.evaluate("__lf.push('album', document.querySelector('#main .alist [data-act=album]').dataset.id)"); shot('album-numbers', 800)
    br.close()
