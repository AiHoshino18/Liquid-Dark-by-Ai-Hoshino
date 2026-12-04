"""v336 (owner): tapping the Search box (or any other typing box: playlist name, add songs) shows NO red lines: no outer ring, no inner box. Run: python3 tests/search-focus-check.py"""
import http.server, threading, pathlib, sys, json
from playwright.sync_api import sync_playwright
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent)); import pw_helper
ROOT = pathlib.Path(__file__).resolve().parent.parent; OUT = pw_helper.out_dir() / 'searchfocus'; OUT.mkdir(parents=True, exist_ok=True)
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
RING = """(() => { const i = document.activeElement, p = i && i.closest('.searchpill'); if (!p) return 'no box focused';
  const ps = getComputedStyle(p), is = getComputedStyle(i), red = s => /255, 45, 70|accent|rgb\\(2[0-9]{2}, [0-9]{1,2}, [0-9]{1,2}\\)/.test(s);
  return { pillOutline: ps.outlineStyle === 'none' || ps.outlineWidth === '0px' ? 'none' : ps.outlineStyle + ' ' + ps.outlineColor, pillShadowRing: /0px 0px 0px 2px/.test(ps.boxShadow), inputOutline: is.outlineStyle === 'none' || is.outlineWidth === '0px' ? 'none' : is.outlineStyle + ' ' + is.outlineColor }; })()"""
with sync_playwright() as pw:
    br = pw.chromium.launch(executable_path=str(exe) if exe else None, args=['--no-sandbox'])
    for touch in (True, False):
        p = br.new_context(viewport=PORT, has_touch=touch, is_mobile=touch).new_page(); errs = []; p.on('pageerror', lambda e: errs.append(str(e)))
        p.goto(URL); p.wait_for_selector('.tabbar'); p.wait_for_timeout(700)
        for _ in range(3):
            b = p.locator('button:visible', has_text='OK')
            if b.count(): b.first.click(); p.wait_for_timeout(300)
            else: break
        how = 'tap' if touch else 'click + keyboard'
        p.evaluate("document.querySelector('#tabs > .tab[data-tab=search]').click()"); p.wait_for_selector('#q')
        (p.tap if touch else p.click)('#q'); p.wait_for_timeout(300)
        if not touch: p.keyboard.type('a'); p.keyboard.press('Backspace')   # keyboard use = :focus-visible
        r = p.evaluate(RING); check(r != 'no box focused' and r['pillOutline'] == 'none' and not r['pillShadowRing'] and r['inputOutline'] == 'none', f'{how}: Search box focused, no red lines ({r})')
        if touch: p.screenshot(path=str(OUT / 'search-focused.png'))
        p.keyboard.type('star'); p.wait_for_timeout(300); r = p.evaluate(RING); check(r['pillOutline'] == 'none' and r['inputOutline'] == 'none' and not r['pillShadowRing'], f'{how}: still none while typing')
        p.evaluate("__lf.push('playlists')"); p.wait_for_timeout(400)
        p.evaluate("(() => { const b = document.querySelector('#sub [data-act=newpl], #sub [data-act=plnew]'); if (b) b.click(); })()"); p.wait_for_timeout(400)
        if p.locator('#nm').count():
            (p.tap if touch else p.click)('#nm'); p.wait_for_timeout(200); r = p.evaluate(RING); check(r['pillOutline'] == 'none' and r['inputOutline'] == 'none' and not r['pillShadowRing'], f'{how}: playlist name box, no red lines ({r})')
        check(not errs, f'{how}: no page errors {errs[:2]}')
        p.context.close()
    br.close()
print('ALL PASS' if not fails else f'{len(fails)} FAILED'); sys.exit(1 if fails else 0)
