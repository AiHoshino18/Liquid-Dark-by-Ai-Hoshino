"""v331 (owner: "when we turn these off the songs play normally; check each setting alone, in pairs and in all combinations"): the REAL Settings switches (crossfade, volume levelling, speed & pitch, skip silence) are clicked into all 16 combinations, in two different orders; every time, what the app sends to the phone's player is read: a switch that is off must send the neutral value (0 ms, off, 1x, no skip) even though its slider was moved. The phone side of the same 16 combinations is played in tests/java-probe-crossfade-sim.py. Run: python3 tests/sound-switches-check.py"""
import http.server, threading, pathlib, sys, json
from playwright.sync_api import sync_playwright
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent)); import pw_helper
ROOT = pathlib.Path(__file__).resolve().parent.parent; OUT = pw_helper.out_dir() / 'soundswitches'; OUT.mkdir(parents=True, exist_ok=True)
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
START = {'xfOn': False, 'xfSec': 8, 'rgMode': 'off', 'rgPre': 3, 'spdOn': False, 'speed': 1.5, 'pitch': 0.8, 'skipSil': False}
with sync_playwright() as pw:
    br = pw.chromium.launch(executable_path=str(exe) if exe else None, args=['--no-sandbox'])
    ctx = br.new_context(viewport=PORT); ctx.add_init_script("try{localStorage.setItem('lf.settings', JSON.stringify(%s))}catch(e){}" % json.dumps(START))
    p = ctx.new_page(); errs = []; p.on('pageerror', lambda e: errs.append(str(e)))
    p.goto(URL); p.wait_for_selector('.tabbar'); p.wait_for_timeout(600)
    for _ in range(3):
        b = p.locator('button:visible', has_text='OK')
        if b.count(): b.first.click(); p.wait_for_timeout(300)
        else: break
    p.evaluate("window.__fx = []; const N = __lf.Native, o = N.setAudioFx; N.setAudioFx = fx => { window.__fx.push(JSON.parse(JSON.stringify(fx))); return Promise.resolve(); }")
    p.evaluate("__lf.push('settings')"); p.wait_for_selector('[data-k="skipSil"]')
    def state(): return p.evaluate("JSON.parse(localStorage.getItem('lf.settings'))")
    def last(): return p.evaluate("window.__fx[window.__fx.length - 1] || null")
    def setto(k, on):
        s = state()
        if k == 'rg':
            if (s['rgMode'] != 'off') != on: p.click(f'[data-act="rgmode"][data-v="{"track" if on else "off"}"]'); p.wait_for_timeout(120)
        elif bool(s[k]) != on: p.click(f'[data-act="tg"][data-k="{k}"]'); p.wait_for_timeout(120)
    KEYS = ['xfOn', 'rg', 'spdOn', 'skipSil']
    setto('skipSil', True); setto('skipSil', False)   # the app sent its start values before the spy was in place: one on / off makes it send again
    def verify(m, tag):
        f = last(); want = {'crossfadeMs': 8000 if m & 1 else 0, 'rgMode': 'track' if m & 2 else 'off', 'speed': 1.5 if m & 4 else 1, 'pitch': 0.8 if m & 4 else 1, 'skipSilence': bool(m & 8)}
        got = {k: f[k] for k in want} if f else None
        name = ' + '.join(n + (' ON' if m & (1 << i) else ' off') for i, n in enumerate(['crossfade', 'levelling', 'speed', 'skip silence']))
        check(got == want, f'{tag} {name}: sent {got}')
    for order, tag in ((range(16), 'counting up:'), ([0, 15, 1, 14, 2, 13, 4, 11, 8, 7, 3, 12, 5, 10, 6, 9, 0], 'jumping around:')):
        for m in order:
            for i, k in enumerate(KEYS): setto(k, bool(m & (1 << i)))
            p.wait_for_timeout(80); verify(m, tag)
    # everything off again after everything was on: normal playback values, and they survive a restart of the app
    for k in KEYS: setto(k, True)
    for k in KEYS: setto(k, False)
    verify(0, 'all on, then all off:')
    p.reload(); p.wait_for_selector('.tabbar'); p.wait_for_timeout(600)
    s = state(); check(not s['xfOn'] and s['rgMode'] == 'off' and not s['spdOn'] and not s['skipSil'] and s['speed'] == 1.5 and s['xfSec'] == 8, 'after a restart the switches are still off (the sliders keep their places for next time)')
    check(not errs, f'no page errors {errs}')
    br.close()
print('ALL PASS' if not fails else f'{len(fails)} FAILED'); sys.exit(1 if fails else 0)
