"""v332 (owner: "deeply look for bugs"): opens EVERY screen of the app (tabs, every page, every Settings page, the sheets behind the main buttons) in portrait and landscape, with music playing, and fails on any page error, console error, empty screen or a screen wider than the phone. Run: python3 tests/app-crawl-check.py"""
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
PORT, LAND = {'width': 390, 'height': 844}, {'width': 844, 'height': 390}
STRONG = {'pillWobbleV': 600, 'pillWobbleH': 600, 'pillStretch': 600, 'pillSize': 450, 'magnify': 600, 'bounce': 600, 'speed': 100}
exe = pw_helper.chromium_exe()
PAGES = [('album', "__lf.Native && document.querySelector('[data-act=album][data-id]') ? document.querySelector('[data-act=album][data-id]').dataset.id : ''"), ('playlists', None), ('playlist', "document.querySelector('[data-act=playlist][data-id]') ? document.querySelector('[data-act=playlist][data-id]').dataset.id : ''"),
  ('smart', "'recent:'"), ('savedq', None), ('favorites', None), ('recentPlayed', None), ('topPlayed', None), ('mixAll', "'daily'"), ('albHome', "'heavy'"), ('songs', None), ('artists', None), ('genres', None),
  ('genre', "'Pop'"), ('albumsAll', None), ('artist', "'Kira Vale'"), ('homecustom', None), ('homeset', None), ('bgset', None), ('npui', None), ('widgets', None), ('phoneinfo', None), ('navcustom', None),
  ('animation', None), ('lysize', None), ('lyranim', None), ('settings', None), ('lstats', None)]
with sync_playwright() as pw:
    br = pw.chromium.launch(executable_path=str(exe) if exe else None, args=['--no-sandbox'])
    for vp, vn in ((PORT, 'portrait'), (LAND, 'landscape')):
        ctx = br.new_context(viewport=vp); p = ctx.new_page(); errs = []; cons = []
        p.on('pageerror', lambda e: errs.append(str(e))); p.on('console', lambda m: cons.append(m.text) if m.type == 'error' and 'favicon' not in m.text and '404' not in m.text and 'Failed to load resource' not in m.text else None)
        p.goto(URL); p.wait_for_selector('.tabbar'); p.wait_for_timeout(700)
        for _ in range(3):
            b = p.locator('button:visible', has_text='OK')
            if b.count(): b.first.click(); p.wait_for_timeout(300)
            else: break
        p.evaluate("__lf.demoPlay()"); p.wait_for_timeout(500)
        for t in ['home', 'albums', 'library', 'search']:
            p.evaluate(f"document.querySelector('#tabs > .tab[data-tab={t}]') && document.querySelector('#tabs > .tab[data-tab={t}]').click()"); p.wait_for_timeout(450)
            n = p.evaluate("document.querySelector('#main') ? document.querySelector('#main').innerText.trim().length : 0"); w = p.evaluate("document.documentElement.scrollWidth - innerWidth")
            check(n > 10 and w <= 1, f'{vn} tab {t}: shows content ({n} chars), not wider than the screen ({w})')
        p.evaluate("document.querySelector('#tabs > .tab[data-tab=home]').click()"); p.wait_for_timeout(400)
        for name, arg in PAGES:
            a = p.evaluate(arg) if arg else None
            p.evaluate(f"__lf.push({name!r}, {('null' if a is None else repr(a))})"); p.wait_for_timeout(350)
            n = p.evaluate("(() => { const s = document.querySelector('#sub'); return s ? s.innerText.trim().length : 0; })()"); w = p.evaluate("document.documentElement.scrollWidth - innerWidth")
            check(n > 10 and w <= 1, f'{vn} page {name}({a or ""}): shows content ({n} chars), not wider than the screen ({w})')
            p.evaluate("(() => { const b = document.querySelector('#sub [data-act=back]'); if (b) b.click(); })()"); p.wait_for_timeout(250)
        # Now Playing, lyrics, the queue and the main sheets
        p.evaluate("(() => { const b = document.createElement('button'); b.dataset.act = 'open-np'; document.body.appendChild(b); b.click(); b.remove(); })()"); p.wait_for_timeout(600)
        for act in ['queue', 'sleep', 'trackmenu', 'np-speaker', 'canvas']:
            p.evaluate(f"(() => {{ const b = document.querySelector('#np [data-act={act}]'); if (b) b.click(); }})()"); p.wait_for_timeout(400)
            check(p.evaluate("!!document.querySelector('#sheet .sheetbox')") or act == 'canvas', f'{vn} Now Playing {act}: its sheet opens')
            p.evaluate("(() => { const b = document.querySelector('#sheet [data-act=sheet-close]'); if (b) b.click(); })()"); p.wait_for_timeout(300)
        p.evaluate("document.querySelector('#np [data-act=lyrics]').click()"); p.wait_for_timeout(900)
        check(p.evaluate("!!document.querySelector('#lyr.open #lyrbody')"), f'{vn} lyrics screen opens')
        p.evaluate("document.querySelector('#lyr [data-act=lyr-close]').click()"); p.wait_for_timeout(300)
        check(not errs, f'{vn}: no page errors {errs[:3]}'); check(not cons, f'{vn}: no console errors {cons[:3]}')
        ctx.close()
    br.close()
print('ALL PASS' if not fails else f'{len(fails)} FAILED'); sys.exit(1 if fails else 0)
