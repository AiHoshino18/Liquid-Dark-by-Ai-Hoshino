"""v397 browser check: double tap the cover on Now Playing -> the album page, with each animation (Fade & zoom, Cover glide, Slide down):
the page is there at once, the player is gone without sliding down, the cover glides to its place, everything is cleaned up, Now Playing opens and closes
normally afterwards. Writes a short recording of each to tests/out/v397/."""
import http.server, threading, pathlib, sys, json
from playwright.sync_api import sync_playwright
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent)); import pw_helper
ROOT = pathlib.Path(__file__).resolve().parent.parent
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


import base64, subprocess, shutil
OUT = ROOT / 'tests' / 'out' / 'v397'; OUT.mkdir(parents=True, exist_ok=True)
exe = pw_helper.chromium_exe()
def mp4(frames, name, crop=None):
    d = OUT / ('f-' + name); shutil.rmtree(d, ignore_errors=True); d.mkdir(); lines = []
    for n, (t, data) in enumerate(frames):
        f = d / f'{n:05d}.jpg'; f.write_bytes(base64.b64decode(data)); dur = (frames[n + 1][0] - t) if n + 1 < len(frames) else .4
        lines.append(f"file '{f}'\nduration {max(.001, dur):.4f}")
    (d / 'l.txt').write_text('\n'.join(lines))
    subprocess.run(['ffmpeg', '-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', str(d / 'l.txt'), '-vf', 'fps=60,scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', '-pix_fmt', 'yuv420p', str(OUT / name)], check=True)
    shutil.rmtree(d, ignore_errors=True)
with sync_playwright() as pw:
    br = pw.chromium.launch(executable_path=str(exe) if exe else None, args=['--no-sandbox'])
    ctx = br.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2); p = ctx.new_page(); errs = []; p.on('pageerror', lambda e: errs.append(str(e)))
    p.add_init_script("setInterval(() => { const b = [...document.querySelectorAll('#sheet .pbody button, #sheet .popcard button')].find(x => /^OK$/.test(x.textContent.trim())); if (b) b.click(); }, 250)")
    p.goto(URL); p.wait_for_selector('.tabbar'); p.wait_for_timeout(900)
    cdp = ctx.new_cdp_session(p)
    # the setting: three choices, Fade & zoom first and chosen by default
    p.evaluate("__lf.push('settings')"); p.wait_for_timeout(500)
    chips = p.evaluate("[...document.querySelectorAll('#sub [data-act=npgo]')].map(b => [b.dataset.v, b.textContent.trim(), b.classList.contains('sel')])")
    check([c[0] for c in chips] == ['zoom', 'glide', 'slide'] and chips[0][2], f'Settings > Going to the album: Fade & zoom (chosen by default), Cover glide, Slide down {chips}')
    p.evaluate("__lf.go('home')"); p.wait_for_timeout(400)
    for mode in ['zoom', 'glide', 'slide']:
        p.evaluate("__lf.push('settings')"); p.wait_for_timeout(400)
        b = p.locator(f'#sub [data-act=npgo][data-v={mode}]').first; b.scroll_into_view_if_needed(); b.click(); p.wait_for_timeout(250)
        check(p.locator(f'#sub [data-act=npgo][data-v={mode}].sel').count() == 1, f'{mode}: chosen at once')
        p.evaluate("__lf.go('home')"); p.wait_for_timeout(300)
        p.evaluate("__lf.go('albums'); __lf.push('album','a2')"); p.wait_for_timeout(600); p.click('#sub [data-act="playall"]'); p.wait_for_timeout(500)
        p.evaluate("__lf.go('home')"); p.wait_for_timeout(400); p.evaluate("__lf.openNP()"); p.wait_for_timeout(1000)
        aid = p.evaluate("__lf.Native.current().albumId")
        frames = []; marks = []
        def on(ev):
            frames.append((ev['metadata']['timestamp'], ev['data']))
            try: cdp.send('Page.screencastFrameAck', {'sessionId': ev['sessionId']})
            except Exception: pass
        cdp.on('Page.screencastFrame', on); cdp.send('Page.startScreencast', {'format': 'jpeg', 'quality': 80, 'maxWidth': 780, 'maxHeight': 1688, 'everyNthFrame': 1})
        p.wait_for_timeout(700)
        bb = p.locator('#np .art .cover').bounding_box(); x, y = bb['x'] + bb['width'] / 2, bb['y'] + bb['height'] / 2
        p.mouse.click(x, y); p.wait_for_timeout(70); p.mouse.click(x, y)
        mid = []
        for k in range(8):
            p.wait_for_timeout(40)
            mid.append(p.evaluate("""(() => { const np = document.getElementById('np'), m = new DOMMatrix(getComputedStyle(np).transform); return { open: np.classList.contains('open'), ty: Math.round(m.m42), op: +(+getComputedStyle(np).opacity).toFixed(2), fly: document.querySelectorAll('.npgo-fly').length, page: (document.querySelector('#sub .screen') || {}).className || '' }; })()"""))
        p.wait_for_timeout(900)
        cdp.send('Page.stopScreencast'); cdp.remove_listener('Page.screencastFrame', on)
        st = p.evaluate("""(a) => ({ open: document.getElementById('np').classList.contains('open'), albumTop: (() => { const s = document.querySelectorAll('#sub .screen'); return s.length ? 1 : 0; })(), title: (document.querySelector('#sub .detail-t b, #sub .detail-t h1, #sub h1') || {}).textContent || '', left: [...document.querySelectorAll('.npgo-fly')].length, htmlCls: document.documentElement.classList.contains('npgo'), artOp: getComputedStyle(document.querySelector('#sub .detail-art .cover') || document.body).opacity, mini: !!document.querySelector('#mini .mini') })""", aid)
        check(not st['open'] and st['albumTop'] and st['title'] and st['mini'], f'{mode}: double tap the cover -> the album page "{st["title"][:30]}", the player closed, the mini player back')
        if mode != 'slide':
            slid = [m['ty'] for m in mid if m['open'] and m['ty'] > 4]
            check(not slid, f'{mode}: the player fades away in place, it never slides down {[m["ty"] for m in mid][:6]}')
            check('npgo-in' in mid[0]['page'] or mid[0]['op'] < 1, f'{mode}: the album page and the player change at the same moment (no screen switch)')
        if mode == 'glide': check(any(m['fly'] for m in mid), f'glide: the cover flies from the player to the album page {[m["fly"] for m in mid]}')
        check(not st['left'] and not st['htmlCls'] and st['artOp'] == '1', f'{mode}: cleaned up: no flying copy left, the album cover shown, the normal animations back ({st})')
        mp4(frames, f'going-to-album-{mode}.mp4')
        # Now Playing still opens and closes normally afterwards
        p.evaluate("__lf.openNP()"); p.wait_for_timeout(900)
        ok = p.evaluate("document.getElementById('np').classList.contains('open') && Math.abs(new DOMMatrix(getComputedStyle(document.getElementById('np')).transform).m42) < 2 && +getComputedStyle(document.getElementById('np')).opacity === 1")
        p.evaluate("document.querySelector('#np [data-act=close-np]').click()"); p.wait_for_timeout(120)
        sliding = p.evaluate("new DOMMatrix(getComputedStyle(document.getElementById('np')).transform).m42")
        p.wait_for_timeout(800)
        check(ok and sliding > 0, f'{mode}: afterwards Now Playing opens fully and closes with its usual slide ({ok}, {round(sliding)})')
        p.evaluate("__lf.go('home')"); p.wait_for_timeout(300)
    # Reduce Motion: a short plain fade, whatever is chosen
    p.evaluate("document.documentElement.dataset.motion = 'reduce'"); p.evaluate("__lf.openNP()"); p.wait_for_timeout(800)
    bb = p.locator('#np .art .cover').bounding_box(); x, y = bb['x'] + bb['width'] / 2, bb['y'] + bb['height'] / 2
    p.mouse.click(x, y); p.wait_for_timeout(70); p.mouse.click(x, y); p.wait_for_timeout(60)
    cls = p.evaluate("document.getElementById('np').className"); p.wait_for_timeout(500)
    check('npgo-fade' in cls or not p.evaluate("document.getElementById('np').classList.contains('open')"), f'Reduce Motion: a short plain fade ({cls})')
    check(not errs, f'no page errors {errs[:2]}')
    br.close()
print('ALL PASS' if not fails else f'{len(fails)} FAILED'); sys.exit(1 if fails else 0)
