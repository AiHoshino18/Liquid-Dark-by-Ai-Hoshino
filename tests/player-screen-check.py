"""v325: Settings > Now Playing > Player screen: hide / show / reorder the bottom-row buttons and the other parts; Now Playing follows; speed button sheet; backup rows. Run: python3 tests/player-screen-check.py"""
import http.server, threading, pathlib, sys, json
from playwright.sync_api import sync_playwright
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent)); import pw_helper
ROOT = pathlib.Path(__file__).resolve().parent.parent; OUT = pw_helper.out_dir() / 'playerscreen'; OUT.mkdir(parents=True, exist_ok=True)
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
with sync_playwright() as pw:
    br = pw.chromium.launch(executable_path=str(exe) if exe else None, args=['--no-sandbox'])
    ctx = br.new_context(viewport=PORT, device_scale_factor=1); p = ctx.new_page(); errs = []; p.on('pageerror', lambda e: errs.append(str(e)))
    p.goto(URL); p.wait_for_selector('.tabbar'); p.wait_for_timeout(600)
    for _ in range(3):
        b = p.locator('button:visible', has_text='OK')
        if b.count(): b.first.click(); p.wait_for_timeout(300)
        else: break
    p.evaluate("__lf.demoPlay()"); p.wait_for_timeout(500)
    row = lambda: p.evaluate("[...document.querySelectorAll('#np .bottom button')].map(b => b.dataset.act)")
    check(row() == ['lyrics', 'np-speaker', 'canvas', 'sleep', 'abloop', 'queue'], f'default bottom row ({row()})')
    p.evaluate("__lf.push('settings')"); p.wait_for_selector('[data-sub="npui"]')
    p.click('[data-sub="npui"]'); p.wait_for_selector('.npuiprev', state='attached'); p.wait_for_timeout(300)
    p.screenshot(path=str(OUT / 'player-screen.png'))
    p.click('[data-act="npui-tg"][data-k="speed"]'); p.wait_for_timeout(150)
    p.click('[data-act="npui-tg"][data-k="lyrics"]'); p.wait_for_timeout(150)
    check(p.locator('.npuiprev .pv-bot i').count() == 6 and p.evaluate("[...document.querySelectorAll('[data-act=npui-mv]')].every(b => b.getBoundingClientRect().width <= 1)"), 'preview shows the 6 buttons; no visible arrow buttons')
    p.evaluate("document.querySelector('[data-dkind=np][data-drow=\"4\"]').scrollIntoView({block:'center'})"); p.wait_for_timeout(300)
    g = p.locator('[data-dkind="np"][data-drow="5"] [data-drag]').bounding_box(); t = p.locator('[data-dkind="np"][data-drow="4"]').bounding_box()
    p.mouse.move(g['x'] + g['width'] / 2, g['y'] + g['height'] / 2); p.mouse.down()
    for s in range(1, 9): p.mouse.move(g['x'] + g['width'] / 2, g['y'] + g['height'] / 2 + (t['y'] + t['height'] / 2 - g['y'] - g['height'] / 2) * s / 8); p.wait_for_timeout(30)
    p.mouse.up(); p.wait_for_timeout(300)
    p.click('[data-act="npui-tg"][data-k="shuf"]'); p.wait_for_timeout(150)
    p.click('[data-act="npui-tg"][data-k="badge"]'); p.wait_for_timeout(150)
    p.click('[data-act="npui-tg"][data-k="fav"]'); p.wait_for_timeout(150)
    ui = p.evaluate("JSON.parse(localStorage.getItem('lf.settings')).npUi")
    check(ui['off'] == ['lyrics', 'eq'] and ui['order'][4] == 'queue' and ui['shuf'] is False and ui['badge'] is False and ui['fav'] is False, f'choices are saved ({ui})')
    pv = p.evaluate("document.querySelectorAll('.npuiprev .pv-bot i').length"); check(pv == 6 and p.evaluate("!document.querySelector('.npuiprev .badge')"), f'preview follows the choices ({pv} buttons, no badge)')
    p.evaluate("document.querySelector('.npuiprev').scrollIntoView({block:'start'})"); p.wait_for_timeout(300)
    p.screenshot(path=str(OUT / 'player-screen-edited.png'))
    check(row() == ['np-speaker', 'canvas', 'sleep', 'queue', 'abloop', 'np-speed'], f'Now Playing follows: lyrics hidden, queue moved up, speed shown ({row()})')
    st = p.evaluate("({shuf: getComputedStyle(document.querySelector('#np [data-act=shuf]')).visibility, badge: !!document.querySelector('#np .badge'), fav: !!document.querySelector('#np .titles [data-act=fav]'), more: !!document.querySelector('#np .titles [data-act=trackmenu]')})")
    check(st == {'shuf': 'hidden', 'badge': False, 'fav': False, 'more': True}, f'shuffle hidden (keeps its place), badge + heart gone, ⋯ stays ({st})')
    p.evaluate("document.querySelector('#np [data-act=np-speed]').click()"); p.wait_for_selector('[data-act="spd-set"][data-v="1.5"]')
    p.click('[data-act="spd-set"][data-v="1.5"]'); p.wait_for_timeout(300)
    s = p.evaluate("JSON.parse(localStorage.getItem('lf.settings'))")
    check(s['speed'] == 1.5 and s['spdOn'] is True and p.evaluate("document.querySelector('#np [data-act=np-speed]').textContent") == '1.5×', 'speed button: 1.5× saved, the button shows it')
    p.evaluate("__lf.push('settings')"); p.wait_for_selector('[data-sub="npui"]'); p.click('[data-sub="npui"]'); p.wait_for_selector('[data-act="npui-reset"]')
    p.click('[data-act="npui-reset"]'); p.wait_for_timeout(300)
    check(row() == ['lyrics', 'np-speaker', 'canvas', 'sleep', 'abloop', 'queue'], f'reset brings the first row back ({row()})')
    p.evaluate("__lf.push('settings')"); p.wait_for_selector('[data-act="mdexport"]')
    p.evaluate("document.querySelector('[data-act=mdexport]').scrollIntoView({block:'center'})"); p.wait_for_timeout(300)
    p.screenshot(path=str(OUT / 'backup-rows.png'))
    check(p.locator('[data-act="mdimport"]').count() == 1, 'Backup & transfer has Export / Import pictures & videos')
    check(not errs, f'no page errors {errs}')
    br.close()
print('ALL PASS' if not fails else f'{len(fails)} FAILED'); sys.exit(1 if fails else 0)
