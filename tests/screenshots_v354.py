"""v354: full-resolution README gallery (3x, the size a modern phone shows), taken from the real app view with the built-in demo library, saved to docs/screenshots/hd/.
File names say what each screen is (they are also what Google Images reads). The focus is blurred before every screenshot. Run: python3 tests/screenshots_v354.py"""
import http.server, threading, pathlib, sys, json
from playwright.sync_api import sync_playwright
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent)); import pw_helper
ROOT = pathlib.Path(__file__).resolve().parent.parent; OUT = ROOT / 'docs' / 'screenshots' / 'hd'; OUT.mkdir(parents=True, exist_ok=True)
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
PORT = {'width': 390, 'height': 844}
LRC = "[ar:Kira Vale]\n[00:16.34]v1: <00:16.344>I'm <00:16.499>tryna <00:16.900>go\n[00:18.74]v1: <00:18.744>P1 <00:19.387>cleaner <00:19.756>than\n[00:21.35]v1: <00:21.352>Milli <00:21.695>point\n[00:24.10]Red tail lamps along the avenue\n[00:27.80]Engines humming in the blue"
ONLY = set(sys.argv[1:])   # optional: names to take (default: all)
exe = pw_helper.chromium_exe(); saved = []
with sync_playwright() as pw:
    br = pw.chromium.launch(executable_path=str(exe) if exe else None, args=['--no-sandbox'])
    ctx = br.new_context(viewport=PORT, has_touch=True, is_mobile=True, device_scale_factor=3)
    ctx.add_init_script("try{localStorage.setItem('lf.mylyrics', JSON.stringify({t10: %s}))}catch(e){}" % json.dumps(LRC))
    p = ctx.new_page(); errs = []; p.on('pageerror', lambda e: errs.append(str(e)))
    p.goto(URL); p.wait_for_selector('.tabbar'); p.wait_for_timeout(900)
    for _ in range(3):
        b = p.locator('button:visible', has_text='OK')
        if b.count(): b.first.click(); p.wait_for_timeout(300)
        else: break
    def shot(name, wait=600):
        if ONLY and name not in ONLY: return
        p.wait_for_timeout(wait); p.evaluate("document.activeElement && document.activeElement.blur()")
        f = OUT / (name + '.png'); p.screenshot(path=str(f)); saved.append(f); print('saved', f.name, f.stat().st_size)
    def tab(t): p.evaluate(f"document.querySelector('#tabs > .tab[data-tab={t}]').click()"); p.wait_for_timeout(700)
    tab('home'); shot('liquid-dark-home-apple-music-ui-android', 1200)
    tab('albums'); shot('liquid-dark-albums-grid-local-music-player', 900)
    p.evaluate("__lf.push('album', document.querySelector('#main [data-act=album][data-id]').dataset.id)"); shot('liquid-dark-album-page-flac-android', 900)
    p.evaluate("__lf.demoPlay()"); p.wait_for_timeout(700)
    p.evaluate("(() => { const b = document.createElement('button'); b.dataset.act = 'open-np'; document.body.appendChild(b); b.click(); b.remove(); })()"); shot('liquid-dark-now-playing-liquid-glass-ui', 1400)
    p.evaluate("document.querySelector('#np [data-act=close-np]') && document.querySelector('#np [data-act=close-np]').click()"); p.wait_for_timeout(600)
    tab('search'); shot('liquid-dark-search-local-music-android', 900)
    p.evaluate("__lf.push('artists')"); shot('liquid-dark-artists-apple-music-style', 900)
    br.close()
check(not errs, 'no page errors while taking the gallery ' + '; '.join(errs[:3]))
check(len(saved) >= (len(ONLY) if ONLY else 6), f'{len(saved)} full-resolution screenshots saved')
from PIL import Image
for f in saved:
    w, h = Image.open(f).size; check((w, h) == (1170, 2532), f'{f.name} is 1170x2532 (3x of 390x844): {w}x{h}')
print('ALL PASS' if not fails else f'{len(fails)} FAIL'); sys.exit(1 if fails else 0)
